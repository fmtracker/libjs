import { Client, type ClientOptions } from "../src/index.ts";

export interface Sent {
  method: string;
  url: URL;
  headers: Headers;
  body: Uint8Array;
  text: string;
  signal: AbortSignal;
}

export type Answer = (request: Sent) => Response | Promise<Response>;

/**
 * A client whose requests go to answer instead of a network, and the requests it made. An answer
 * other than a function is the JSON body of every response; an empty one is a 204.
 */
export function fake(answer: Answer | object | string = "", options: ClientOptions = {}, baseUrl = "https://fm.example.com") {
  const sent: Sent[] = [];
  const respond: Answer = typeof answer === "function" ? (answer as Answer) : () => json(answer);
  const client = new Client(baseUrl, {
    ...options,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const body = new Uint8Array(await request.arrayBuffer());
      const record: Sent = {
        method: request.method,
        url: new URL(request.url),
        headers: request.headers,
        body,
        text: new TextDecoder().decode(body),
        signal: init?.signal ?? request.signal,
      };
      sent.push(record);
      return respond(record);
    },
  });
  return {
    client,
    sent,
    get last(): Sent {
      const last = sent.at(-1);
      if (!last) throw new Error("no request was made");
      return last;
    },
  };
}

/** A JSON response; an empty body is a 204. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  if (body === "") return new Response(null, { status: status === 200 ? 204 : status, headers });
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, { status, headers: { "Content-Type": "application/json", ...headers } });
}

/** A body that arrives in the given pieces. */
export function chunked(pieces: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const piece of pieces) controller.enqueue(encoder.encode(piece));
      controller.close();
    },
  });
}

/** The form a request sent. */
export function form(sent: Sent): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(sent.text));
}
