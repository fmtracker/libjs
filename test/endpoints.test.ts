import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { FmtrackerError, newAuthCodeFlow, type Scrobble } from "../src/index.ts";
import { fake, form, json } from "./fake.ts";

const started = new Date("2026-12-24T00:00:00.900Z");
const startedUnix = 1798070400;

describe("scrobbles", () => {
  it("sends times as seconds and covers as base64", async () => {
    const server = fake({ accepted: 1, duplicates: 0, ignored: 0, results: ["accepted"], covers_refused: 0 });
    const result = await server.client.submitScrobbles([
      { artist: "Portishead", title: "Roads", listened_at: started, cover: new Uint8Array([0xff, 0xd8, 0xff]) },
      { artist: "Portishead", title: "Glory Box", listened_at: startedUnix, cover: "AAAA" },
    ]);
    assert.deepEqual(result.results, ["accepted"]);
    assert.equal(server.last.method, "POST");
    assert.equal(server.last.headers.get("Content-Type"), "application/json");
    assert.deepEqual(JSON.parse(server.last.text), {
      scrobbles: [
        { artist: "Portishead", title: "Roads", listened_at: startedUnix, cover: "/9j/" },
        { artist: "Portishead", title: "Glory Box", listened_at: startedUnix, cover: "AAAA" },
      ],
    });
  });

  it("deletes plays by filter", async () => {
    const server = fake({ deleted: 3 });
    assert.equal(await server.client.deleteScrobbles({ ids: [1, 2, 3], from: started, source: "import" }), 3);
    assert.equal(server.last.method, "DELETE");
    assert.equal(server.last.url.search, `?ids=1%2C2%2C3&from=${startedUnix}&source=import`);
  });

  it("goes through every page of history", async () => {
    const play = (id: number) => ({ id }) as Scrobble;
    const pages: Record<string, unknown> = {
      "": { scrobbles: [play(3), play(2)], next: "2_2" },
      "2_2": { scrobbles: [play(1)], next: null },
    };
    const server = fake((request) => json(pages[request.url.searchParams.get("before") ?? ""]));
    const ids = [];
    for await (const scrobble of server.client.scrobbles("alice", { to: started })) ids.push(scrobble.id);
    assert.deepEqual(ids, [3, 2, 1]);
    assert.deepEqual(
      server.sent.map((sent) => sent.url.search),
      [`?limit=200&to=${startedUnix}`, `?limit=200&before=2_2&to=${startedUnix}`],
    );
  });

  it("stops going through history at the first error", async () => {
    const server = fake(() => json({ error: { code: "not_found", message: "no" } }, 404));
    await assert.rejects(async () => {
      for await (const _ of server.client.scrobbles("alice")) assert.fail("a play came");
    }, FmtrackerError);
  });
});

describe("images", () => {
  it("uploads with the type of the image", async () => {
    const server = fake();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
    for (const [image, type] of [
      [new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"],
      [png, "image/png"],
      [webp.buffer, "image/webp"],
      [new Uint8Array([1, 2, 3]), "application/octet-stream"],
      [new Blob([png], { type: "image/png" }), "image/png"],
    ] as const) {
      await server.client.setAvatar(image);
      assert.equal(server.last.method, "PUT");
      assert.equal(server.last.headers.get("Content-Type"), type);
      assert.ok(server.last.body.byteLength > 0);
    }
    await server.client.setCover(12, png);
    assert.equal(server.last.url.pathname, "/v1/me/covers/12");
  });

  it("downloads art and tells placeholders apart", async () => {
    const server = fake(
      (request) =>
        new Response("<svg/>", {
          headers: { "Content-Type": request.url.pathname.includes("albums") ? "image/svg+xml; charset=utf-8" : "image/jpeg" },
        }),
    );
    const placeholder = await server.client.albumArt(5, "small");
    assert.equal(server.last.url.search, "?size=small");
    assert.deepEqual(
      { contentType: placeholder.contentType, isPlaceholder: placeholder.isPlaceholder },
      { contentType: "image/svg+xml", isPlaceholder: true },
    );
    assert.equal(new TextDecoder().decode(placeholder.data), "<svg/>");
    assert.equal((await server.client.image("/v1/art/profiles/k")).isPlaceholder, false);
    await assert.rejects(server.client.image("https://elsewhere.example.com/x"), TypeError);
    await assert.rejects(server.client.image("//elsewhere.example.com/x"), TypeError);
  });

  it("imports a file as it is", async () => {
    const server = fake({ id: 1 });
    await server.client.startImport('{"artist":"a"}\n');
    assert.equal(server.last.headers.get("Content-Type"), "application/octet-stream");
    assert.equal(server.last.text, '{"artist":"a"}\n');
  });
});

describe("OAuth", () => {
  it("builds the authorization URL with a PKCE challenge", async () => {
    const { client } = fake();
    const flow = newAuthCodeFlow("https://app.example.com/callback", "scrobble", "read:private");
    assert.equal(flow.verifier.length, 43);
    assert.notEqual(flow.state, flow.verifier);
    const url = new URL(await client.oauth("app").authCodeUrl(flow));
    assert.equal(url.pathname, "/oauth/authorize");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      response_type: "code",
      client_id: "app",
      redirect_uri: "https://app.example.com/callback",
      code_challenge: createHash("sha256").update(flow.verifier).digest("base64url"),
      code_challenge_method: "S256",
      state: flow.state,
      scope: "scrobble read:private",
    });
  });

  it("exchanges the code of the callback, without the client's token", async () => {
    const server = fake({ access_token: "t", token_type: "Bearer", scope: "scrobble" }, { token: "session" });
    const flow = newAuthCodeFlow("https://app.example.com/callback");
    const token = await server.client
      .oauth("app")
      .exchange(flow, `https://app.example.com/callback?code=c&state=${flow.state}`);
    assert.equal(token.access_token, "t");
    assert.equal(server.last.headers.get("Authorization"), null);
    assert.deepEqual(form(server.last), {
      grant_type: "authorization_code",
      code: "c",
      redirect_uri: "https://app.example.com/callback",
      code_verifier: flow.verifier,
      client_id: "app",
    });
  });

  it("refuses callbacks of other sign-ins and reports refusals", async () => {
    const server = fake();
    const oauth = server.client.oauth("app");
    const flow = newAuthCodeFlow("https://app.example.com/callback");
    await assert.rejects(oauth.exchange(flow, "code=c&state=other"), /not from this sign-in/);
    const refused = await oauth
      .exchange(flow, new URLSearchParams({ state: flow.state, error: "access_denied" }))
      .catch((error: unknown) => error);
    assert.ok(refused instanceof FmtrackerError && refused.is("access_denied"));
    assert.equal(server.sent.length, 0);
  });

  it("polls the device flow until the user answers", async () => {
    const answers = [
      json({ error: "authorization_pending" }, 400),
      json({ error: "authorization_pending" }, 400),
      json({ access_token: "t", token_type: "Bearer", scope: "" }),
    ];
    const server = fake(() => answers.shift() ?? json({ error: "invalid_grant" }, 400));
    const device = {
      device_code: "d",
      user_code: "U",
      verification_uri: "",
      verification_uri_complete: "",
      expires_in: 600,
      interval: 0.001,
    };
    const token = await server.client.oauth("app").waitDevice(device);
    assert.equal(token.access_token, "t");
    assert.equal(server.sent.length, 3);
    assert.deepEqual(form(server.last), {
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: "d",
      client_id: "app",
    });

    const denied = fake(() => json({ error: "access_denied" }, 400));
    const error = await denied.client.oauth("app").waitDevice(device).catch((error: unknown) => error);
    assert.ok(error instanceof FmtrackerError && error.is("access_denied"));

    await assert.rejects(
      server.client.oauth("app").waitDevice({ ...device, interval: 60 }, { signal: AbortSignal.timeout(5) }),
      { name: "TimeoutError" },
    );
  });
});

describe("ListenBrainz", () => {
  it("uses the Token scheme and seconds", async () => {
    const server = fake({ status: "ok" }, { token: "player" });
    const lb = server.client.listenbrainz();
    await lb.submitListens("single", [{ listened_at: started, track_metadata: { artist_name: "a", track_name: "t" } }]);
    assert.equal(server.last.headers.get("Authorization"), "Token player");
    assert.deepEqual(JSON.parse(server.last.text), {
      listen_type: "single",
      payload: [{ listened_at: startedUnix, track_metadata: { artist_name: "a", track_name: "t" } }],
    });
    await lb.submitListens("playing_now", [{ track_metadata: { artist_name: "a", track_name: "t" } }]);
    assert.deepEqual(JSON.parse(server.last.text).payload, [{ track_metadata: { artist_name: "a", track_name: "t" } }]);
  });
});

describe("Last.fm", () => {
  it("numbers the fields of several plays", async () => {
    const server = fake(
      {
        scrobbles: {
          "@attr": { accepted: "1", ignored: "1" },
          scrobble: [{ ignoredMessage: { code: "0" } }, { ignoredMessage: { code: "3" } }],
        },
      },
      { token: "unused" },
    );
    const result = await server.client.lastfm("key").scrobble("sk", [
      { artist: "a", track: "t", timestamp: started, duration: 61.4 },
      { artist: "b", track: "u", album: "l", albumArtist: "c", timestamp: startedUnix },
    ]);
    assert.deepEqual(result, { accepted: 1, ignored: 1, reasons: [0, 3] });
    assert.equal(server.last.url.pathname, "/2.0/");
    assert.equal(server.last.headers.get("Authorization"), null);
    assert.deepEqual(form(server.last), {
      sk: "sk",
      "artist[0]": "a",
      "track[0]": "t",
      "duration[0]": "61",
      "timestamp[0]": String(startedUnix),
      "artist[1]": "b",
      "track[1]": "u",
      "album[1]": "l",
      "albumArtist[1]": "c",
      "timestamp[1]": String(startedUnix),
      method: "track.scrobble",
      api_key: "key",
      format: "json",
    });
  });

  it("takes one play as an object", async () => {
    const server = fake({ scrobbles: { "@attr": { accepted: 1, ignored: 0 }, scrobble: { ignoredMessage: { code: "0" } } } });
    const result = await server.client.lastfm("key").scrobble("sk", [{ artist: "a", track: "t", timestamp: 1 }]);
    assert.deepEqual(result, { accepted: 1, ignored: 0, reasons: [0] });
    assert.equal(form(server.last).artist, "a");
  });

  it("reports its errors by number", async () => {
    const server = fake(() => json({ error: 29, message: "slow down" }, 429));
    const error = await server.client.lastfm("key").token().catch((error: unknown) => error);
    assert.ok(error instanceof FmtrackerError);
    assert.equal(error.code, "lastfm_29");
    assert.ok(error.is("rate_limited"));
  });

  it("builds the approval URLs", () => {
    const lastfm = fake().client.lastfm("key");
    assert.equal(lastfm.approvalUrl("tok"), "https://fm.example.com/api/auth/?api_key=key&token=tok");
    assert.equal(
      lastfm.webAuthUrl("https://app.example.com/cb"),
      "https://fm.example.com/api/auth/?api_key=key&cb=https%3A%2F%2Fapp.example.com%2Fcb",
    );
  });
});
