import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Client, FmtrackerError } from "../src/index.ts";
import { chunked, fake, json } from "./fake.ts";

describe("Client", () => {
  it("refuses base URLs it cannot use", () => {
    for (const baseUrl of [
      "",
      "fm.example.com",
      "/v1",
      "ftp://fm.example.com",
      "https://",
      "http://[::1",
      "https://fm.example.com?a=b",
      "https://fm.example.com#a",
      "https://fm.example.com?",
    ]) {
      assert.throws(() => new Client(baseUrl), TypeError, baseUrl);
    }
  });

  it("takes a base URL with a path", async () => {
    for (const [baseUrl, want] of [
      ["https://fm.example.com", "https://fm.example.com/healthz"],
      ["https://fm.example.com/", "https://fm.example.com/healthz"],
      ["https://example.com/fm", "https://example.com/fm/healthz"],
      ["https://example.com/fm/", "https://example.com/fm/healthz"],
      ["http://[::1]:5882/with%20gap", "http://[::1]:5882/with%20gap/healthz"],
    ] as const) {
      const server = fake("", {}, baseUrl);
      await server.client.health();
      assert.equal(server.last.url.href, want);
    }
  });

  it("sends the token, the API key and a User-Agent when given", async () => {
    const server = fake('{"status":"ok"}', { token: "secret", apiKey: "key", userAgent: "test/1" });
    await server.client.health();
    const { headers, method, url } = server.last;
    assert.equal(method, "GET");
    assert.equal(url.pathname, "/healthz");
    assert.equal(headers.get("Authorization"), "Bearer secret");
    assert.equal(headers.get("X-Api-Key"), "key");
    assert.equal(headers.get("User-Agent"), "test/1");
    assert.equal(headers.get("Content-Type"), null);
  });

  it("sends nothing it was not given", async () => {
    const server = fake();
    await server.client.health();
    for (const name of ["Authorization", "X-Api-Key", "User-Agent"]) {
      assert.equal(server.last.headers.get(name), null, name);
    }
  });

  it("makes copies for other tokens and leaves the original alone", async () => {
    const server = fake("", { token: "alice", apiKey: "key" });
    const bob = server.client.withToken("bob");
    for (const [client, want] of [
      [bob, "Bearer bob"],
      [server.client, "Bearer alice"],
      [server.client.withToken(""), null],
    ] as const) {
      await client.health();
      assert.equal(server.last.headers.get("Authorization"), want);
      assert.equal(server.last.headers.get("X-Api-Key"), "key");
    }
  });

  it("returns the OpenAPI document", async () => {
    const server = fake(() => new Response("openapi: 3.1.0\n"));
    assert.equal(await server.client.openapi(), "openapi: 3.1.0\n");
    assert.equal(server.last.url.pathname, "/openapi.yaml");
  });

  it("resolves paths the server gives", () => {
    const { client } = fake("", {}, "https://example.com/fm/");
    assert.equal(client.url("/v1/art/profiles/abc"), "https://example.com/fm/v1/art/profiles/abc");
    assert.equal(client.albumArtUrl(7, "large"), "https://example.com/fm/v1/art/albums/7?size=large");
    assert.equal(client.artistArtUrl(7), "https://example.com/fm/v1/art/artists/7");
  });
});

describe("errors", () => {
  const cases: [string, number, string, Partial<FmtrackerError>, string][] = [
    [
      "from the server",
      404,
      '{"error":{"code":"not_found","message":"no such user"}}',
      { status: 404, code: "not_found", detail: "no such user" },
      "fmtracker: 404 not_found: no such user",
    ],
    [
      "a code this package does not know",
      409,
      '{"error":{"code":"brand_new","message":"hm"}}',
      { status: 409, code: "brand_new", detail: "hm" },
      "fmtracker: 409 brand_new: hm",
    ],
    [
      "from a proxy",
      502,
      "<h1>Bad Gateway</h1>",
      { status: 502, code: "internal", detail: "" },
      "fmtracker: 502 internal: Bad Gateway",
    ],
    ["a status without a code", 418, "", { status: 418, code: undefined }, "fmtracker: 418: "],
    [
      "the database is down",
      503,
      '{"status":"unavailable"}',
      { status: 503, code: "internal" },
      "fmtracker: 503 internal: Service Unavailable",
    ],
    [
      "OAuth",
      400,
      '{"error":"invalid_grant","error_description":"used"}',
      { status: 400, code: "invalid_grant", detail: "used" },
      "fmtracker: 400 invalid_grant: used",
    ],
    [
      "ListenBrainz",
      401,
      '{"code":401,"error":"bad token"}',
      { status: 401, code: "unauthorized", detail: "bad token" },
      "fmtracker: 401 unauthorized: bad token",
    ],
    [
      "Last.fm",
      403,
      '{"error":9,"message":"Invalid session key"}',
      { status: 403, code: "lastfm_9", detail: "Invalid session key" },
      "fmtracker: 403 lastfm_9: Invalid session key",
    ],
  ];
  for (const [name, status, body, want, message] of cases) {
    it(name, async () => {
      const { client } = fake(() => new Response(body, { status }));
      const error = await client.health().then(
        () => assert.fail("no error"),
        (error: unknown) => error,
      );
      assert.ok(error instanceof FmtrackerError);
      for (const [key, value] of Object.entries(want)) {
        assert.equal(error[key as keyof FmtrackerError], value, key);
      }
      assert.equal(error.message, message);
      assert.equal(error.is("username_taken"), false);
    });
  }

  it("matches codes of other protocols that mean the same", () => {
    assert.ok(new FmtrackerError(429, "lastfm_29").is("rate_limited"));
    assert.ok(new FmtrackerError(429, "temporarily_unavailable").is("rate_limited"));
    assert.ok(new FmtrackerError(503, "lastfm_16").is("internal"));
    assert.ok(new FmtrackerError(500, "server_error").is("internal"));
    assert.ok(new FmtrackerError(500, "server_error").is("server_error"));
    assert.ok(!new FmtrackerError(429, "rate_limited").is("lastfm_29"));
    assert.ok(!new FmtrackerError(418, undefined).is("internal"));
  });

  it("reads Retry-After", async () => {
    const inAMinute = new Date(Date.now() + 60_000).toUTCString();
    for (const [header, want] of [
      ["", 0],
      ["60", 60],
      ["-1", 0],
      ["soon", 0],
      [inAMinute, 60],
      ["Wed, 21 Oct 2015 07:28:00 GMT", 0],
    ] as const) {
      const { client } = fake(() => new Response(null, { status: 429, headers: { "Retry-After": header } }));
      const error = (await client.health().catch((error: unknown) => error)) as FmtrackerError;
      assert.ok(error.is("rate_limited"));
      // A date has whole seconds, and time passes meanwhile.
      assert.ok(error.retryAfter <= want && error.retryAfter >= want - 10, `${header}: ${error.retryAfter}`);
    }
  });

  it("treats redirects as errors", async () => {
    const server = fake(() => new Response(null, { status: 301, headers: { Location: "/elsewhere" } }));
    await assert.rejects(server.client.health(), { message: "fmtracker: 301: redirected to /elsewhere" });
    assert.equal(server.sent.length, 1);
  });

  it("refuses a success that is not JSON", async () => {
    const { client } = fake(() => new Response("<html>"));
    await assert.rejects(client.me(), SyntaxError);
  });
});

describe("cancellation", () => {
  // Answers once the request is aborted, the way fetch does.
  const hang = (request: { signal: AbortSignal }) =>
    new Promise<Response>((_, reject) => {
      if (request.signal.aborted) reject(request.signal.reason);
      request.signal.addEventListener("abort", () => reject(request.signal.reason));
    });

  it("stops at the timeout", async () => {
    const { client } = fake(hang, { timeout: 10 });
    await assert.rejects(client.health(), { name: "TimeoutError" });
  });

  it("stops when the caller aborts", async () => {
    const { client } = fake(hang);
    const controller = new AbortController();
    const done = client.health({ signal: controller.signal });
    controller.abort(new Error("enough"));
    await assert.rejects(done, { message: "enough" });
  });

  it("does not start when the caller has aborted already", async () => {
    const { client } = fake(hang);
    await assert.rejects(client.health({ signal: AbortSignal.abort() }), { name: "AbortError" });
  });

  it("lets a stream outlive the timeout", async () => {
    let push = (_: string) => {};
    let end = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        push = (text) => controller.enqueue(new TextEncoder().encode(text));
        end = () => controller.close();
      },
    });
    const { client } = fake(() => new Response(body), { timeout: 5 });
    const events = client.watchNowPlaying("alice");
    const first = events.next();
    await new Promise((resolve) => setTimeout(resolve, 20));
    push("event: now_playing\ndata: null\n\n");
    assert.deepEqual(await first, { done: false, value: null });
    end();
    assert.deepEqual(await events.next(), { done: true, value: undefined });
  });
});

describe("streams", () => {
  it("reads now playing events however they are split", async () => {
    const playing = { artist: { id: 1, name: "Portishead" }, track: { id: 2, title: "Roads" } };
    const text = `: hello\r\n\r\nevent: now_playing\r\ndata: ${JSON.stringify(playing)}\r\n\r\n:\n\nevent: other\ndata: 1\n\nevent: now_playing\ndata: null\n\n`;
    for (const size of [1, 2, 7, text.length]) {
      const pieces = text.match(new RegExp(`[^]{1,${size}}`, "g")) ?? [];
      const server = fake(() => new Response(chunked(pieces)));
      const seen = [];
      for await (const now of server.client.watchNowPlaying("al ice")) seen.push(now);
      assert.deepEqual(seen, [playing, null], `pieces of ${size}`);
      assert.equal(server.last.url.pathname, "/v1/users/al%20ice/now-playing");
    }
  });

  it("cancels the stream when the loop stops", async () => {
    let cancelled = false;
    const body = new ReadableStream({
      pull(controller) {
        controller.enqueue(new TextEncoder().encode("event: now_playing\ndata: null\n\n"));
      },
      cancel() {
        cancelled = true;
      },
    });
    const { client } = fake(() => new Response(body));
    for await (const _ of client.watchNowPlaying("alice")) break;
    assert.ok(cancelled);
  });

  it("hands over the export as it comes", async () => {
    const { client } = fake(() => new Response(chunked(['{"type":"user"}\n', '{"type":"scrobble"}\n'])));
    const text = await new Response(await client.exportData()).text();
    assert.equal(text, '{"type":"user"}\n{"type":"scrobble"}\n');
  });
});
