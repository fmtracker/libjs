import { errorFrom } from "./errors.ts";
import type { Time } from "./types.ts";

/** Options every call takes. */
export interface RequestOptions {
  /** Cancels the request. */
  signal?: AbortSignal | undefined;
}

/** A query or form: values left undefined, null or empty are not sent. */
export type Params = Record<string, string | number | boolean | Date | undefined | null>;

export interface Request {
  method?: string;
  query?: Params;
  /** Sent as JSON. */
  json?: unknown;
  /** Sent as application/x-www-form-urlencoded, without the token or API key. */
  form?: Params;
  body?: BodyInit;
  contentType?: string;
  /** Authorization scheme: Bearer for /v1, Token for ListenBrainz. */
  scheme?: string;
  /** Leaves the body to be read after the timeout, for streams. */
  stream?: boolean;
  signal?: AbortSignal | undefined;
}

export interface Settings {
  baseUrl: string;
  token: string | undefined;
  apiKey: string | undefined;
  userAgent: string | undefined;
  timeout: number;
  fetch: typeof globalThis.fetch;
}

// A failed response may come from a proxy, so only its start is read.
const maxErrorBody = 64 << 10;

/** Makes requests to one server. */
export class Transport {
  readonly settings: Settings;

  constructor(settings: Settings) {
    this.settings = settings;
  }

  /** Joins a path, already escaped, and a query to the base URL. */
  url(path: string, query?: Params): string {
    const search = query ? encode(query) : "";
    return this.settings.baseUrl + path + (search ? `?${search}` : "");
  }

  /** Sends a request and returns the headers and body of a success, or throws a `FmtrackerError`. */
  async read(path: string, request?: Request): Promise<Body> {
    return this.open(path, request, async (response) => ({
      headers: response.headers,
      data: new Uint8Array(await response.arrayBuffer()),
    }));
  }

  /** Sends a request and returns a successful response whose body is left to the caller. */
  async stream(path: string, request?: Request): Promise<Response> {
    return this.open(path, { ...request, stream: true }, async (response) => response);
  }

  async json<T>(path: string, request?: Request): Promise<T> {
    const { data } = await this.read(path, request);
    const text = new TextDecoder().decode(data);
    try {
      return JSON.parse(text) as T;
    } catch (cause) {
      throw new SyntaxError(`fmtracker: the response is not JSON: ${text.slice(0, 100)}`, { cause });
    }
  }

  async exec(path: string, request?: Request): Promise<void> {
    await this.read(path, request);
  }

  /** Sends a request and hands a successful response to take while the timeout still applies. */
  private async open<T>(path: string, request: Request = {}, take: (response: Response) => Promise<T>): Promise<T> {
    const { token, apiKey, userAgent, timeout } = this.settings;
    const headers = new Headers();
    let body = request.body;
    if (request.form) {
      body = encode(request.form);
      headers.set("Content-Type", "application/x-www-form-urlencoded");
    } else {
      if (request.json !== undefined) {
        body = JSON.stringify(request.json);
        headers.set("Content-Type", "application/json");
      }
      if (token) headers.set("Authorization", `${request.scheme ?? "Bearer"} ${token}`);
      if (apiKey) headers.set("X-Api-Key", apiKey);
    }
    if (request.contentType) headers.set("Content-Type", request.contentType);
    // Browsers make a header the server's CORS rules do not name fail, so none is sent by default.
    if (userAgent) headers.set("User-Agent", userAgent);

    const limit = deadline(request.signal, timeout);
    try {
      const response = await this.settings.fetch(this.url(path, request.query), {
        method: request.method ?? "GET",
        headers,
        body: body ?? null,
        // Following a redirect can turn a write into a read that succeeds.
        redirect: "manual",
        signal: limit.signal,
      });
      if (!response.ok) throw errorFrom(response, await readStart(response, maxErrorBody));
      if (request.stream) limit.keepSignal();
      return await take(response);
    } finally {
      limit.release();
    }
  }
}

export interface Body {
  headers: Headers;
  data: Uint8Array;
}

/** Encodes a query or form, leaving out what is not set. */
export function encode(params: Params): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(name, value instanceof Date ? String(unix(value)) : String(value));
  }
  return search.toString();
}

/** Unix seconds of a time. */
export function unix(time: Time): number {
  return time instanceof Date ? Math.floor(time.getTime() / 1000) : time;
}

/** Escapes one segment of a path. */
export function segment(value: string | number): string {
  return encodeURIComponent(String(value));
}

/**
 * Joins the caller's signal and a timeout. The timeout covers the response's headers and, unless
 * the caller keeps the signal for a stream, its body.
 */
function deadline(signal: AbortSignal | undefined, timeout: number) {
  const controller = new AbortController();
  const forward = () => controller.abort(signal?.reason);
  if (signal?.aborted) forward();
  else signal?.addEventListener("abort", forward, { once: true });
  const timer =
    timeout > 0
      ? setTimeout(() => controller.abort(new DOMException("The request timed out", "TimeoutError")), timeout)
      : undefined;
  let kept = false;
  return {
    signal: controller.signal,
    keepSignal() {
      kept = true;
      clearTimeout(timer);
    },
    release() {
      clearTimeout(timer);
      // A stream still needs the caller's signal; it ends with the stream or the caller.
      if (!kept) signal?.removeEventListener("abort", forward);
    },
  };
}

/** Reads up to max bytes of the body as text, and drops the rest. Whatever arrives only adds detail. */
async function readStart(response: Response, max: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    while (size < max) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      text += decoder.decode(value, { stream: true });
    }
    await reader.cancel();
  } catch {
    // Part of the body is as good as none.
  }
  return text + decoder.decode();
}
