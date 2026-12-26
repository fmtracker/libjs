/** Codes of the /v1 API. */
export type ApiErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "username_taken"
  | "conflict"
  | "too_large"
  | "rate_limited"
  | "internal";

/** Codes of the OAuth endpoints, besides `invalid_request`. */
export type OAuthErrorCode =
  | "access_denied" // the user refused
  | "authorization_pending"
  | "expired_token" // the user took too long
  | "invalid_client"
  | "invalid_grant" // a wrong, used or expired code
  | "invalid_scope"
  | "server_error"
  | "slow_down"
  | "temporarily_unavailable"; // too many sign-ins from one address

/**
 * Codes of the Last.fm protocol: 3 unknown method, 4 bad credentials, 6 missing parameter, 9 bad
 * session, 10 bad API key, 14 not approved yet, 15 expired, 16 try again, 29 rate limited.
 */
export type LastfmErrorCode = `lastfm_${number}`;

/** Why a request failed. A code the server adds later is a string too. */
export type ErrorCode = ApiErrorCode | OAuthErrorCode | LastfmErrorCode | (string & {});

// Codes of other protocols that mean the same as a /v1 one.
const aliases: Record<string, ApiErrorCode> = {
  temporarily_unavailable: "rate_limited",
  lastfm_29: "rate_limited",
  server_error: "internal",
  lastfm_16: "internal",
};

const statusTexts: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  413: "Content Too Large",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout",
};

/** A response other than a success. Network failures and aborts are the runtime's own errors. */
export class FmtrackerError extends Error {
  override name = "FmtrackerError";
  /** The HTTP status, or 0 for a redirect a browser hides. */
  readonly status: number;
  /**
   * The server's reason. When the body has none, as from a proxy, it follows from the status, and
   * is undefined for a status without a code of its own.
   */
  readonly code: ErrorCode | undefined;
  /** The server's explanation for a developer, possibly empty. */
  readonly detail: string;
  /** Seconds the server asks to wait, or 0 when it does not say. */
  readonly retryAfter: number;

  constructor(status: number, code: ErrorCode | undefined, detail = "", retryAfter = 0) {
    const text = detail || statusTexts[status] || (status ? "" : "redirected");
    super(`fmtracker: ${status}${code ? ` ${code}` : ""}: ${text}`);
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.retryAfter = retryAfter;
  }

  /**
   * Reports whether the error has the code, or one of another protocol that means the same: their
   * rate limits are `rate_limited`, and their server failures `internal`.
   */
  is(code: ErrorCode): boolean {
    return this.code !== undefined && (this.code === code || aliases[this.code] === code);
  }
}

/** Builds the error of a failed response from its status, headers and the start of its body. */
export function errorFrom(response: Response, body: string): FmtrackerError {
  const status = response.type === "opaqueredirect" ? 0 : response.status;
  let { code, detail } = parseError(body);
  code ??= statusCode(status);
  const location = response.headers.get("Location");
  if (status >= 300 && status < 400 && location) detail = `redirected to ${location}`;
  return new FmtrackerError(status, code, detail, retryAfter(response.headers.get("Retry-After")));
}

/**
 * Reads the error shape of any of the server's protocols. A body in another shape is not the
 * server's, and leaves the status to speak for itself.
 */
function parseError(body: string): { code?: ErrorCode | undefined; detail: string } {
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return { detail: "" };
  }
  if (typeof payload !== "object" || payload === null) return { detail: "" };
  const { error, error_description, message, code } = payload as Record<string, unknown>;
  // /v1: {"error": {"code": "not_found", "message": "..."}}
  if (typeof error === "object" && error !== null) {
    const native = error as Record<string, unknown>;
    return { code: text(native.code) || undefined, detail: text(native.message) };
  }
  // Last.fm: {"error": 9, "message": "..."}
  if (typeof error === "number") return { code: `lastfm_${error}`, detail: text(message) };
  if (typeof error !== "string") return { detail: "" };
  // ListenBrainz: {"code": 401, "error": "..."}, where the code is the status.
  if (typeof code === "number" && code !== 0) return { detail: error };
  // OAuth: {"error": "invalid_grant", "error_description": "..."}
  return { code: error, detail: text(error_description) };
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function statusCode(status: number): ApiErrorCode | undefined {
  switch (status) {
    case 400:
      return "invalid_request";
    case 401:
      return "unauthorized";
    case 403:
      return "forbidden";
    case 404:
      return "not_found";
    case 413:
      return "too_large";
    case 429:
      return "rate_limited";
    default:
      return status >= 500 ? "internal" : undefined;
  }
}

/** Reads a Retry-After header, which holds seconds or a date, as seconds. */
function retryAfter(value: string | null): number {
  if (!value) return 0;
  if (/^-?\d+$/.test(value.trim())) return Math.max(0, Number(value));
  const at = Date.parse(value);
  return Number.isNaN(at) ? 0 : Math.max(0, Math.round((at - Date.now()) / 1000));
}
