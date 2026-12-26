// Checks the client against femme's OpenAPI document. openapi.yaml is a copy of femme's
// openapi/openapi.yaml at the commit FEMME_COMMIT names in .github/workflows/ci.yml.
//
// Every operation of the document must be called below, unless `uncovered` says why not. Each
// request must match its operation: method, path, query, body and their types. Every parameter
// and body property the document has must be sent by some call, unless `unsent` says why not.
// Answers are made from the document's success responses, so the client must also cope with them.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { parse } from "yaml";
import { Client, newAuthCodeFlow } from "../src/index.ts";

type Schema = Record<string, any>;

const spec: Schema = parse(readFileSync(new URL("./openapi.yaml", import.meta.url), "utf8"));
const base = "https://fm.example.com/base";

/** Operations the client leaves out, with the reason. */
const uncovered: Record<string, string> = {
  lastfmRead: "lastfmCall has the same methods and keeps session keys out of URLs",
  submitListensShort: "the same as submitListens, for players that take a whole address",
};

/** Parameters and body properties the client never sends, with the reason. */
const unsent: Record<string, string> = {
  "lastfmCall .api_sig": "the server does not verify signatures",
};

const when = new Date("2026-12-24T00:00:00Z");
const within = { from: when, to: new Date(when.getTime() + 3_600_000), tz: "Europe/Madrid" };
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const flow = newAuthCodeFlow("https://app.example.com/callback", "scrobble", "read:private");
const track = { artist: "a", track: "t", album: "l", albumArtist: "b", duration: 60 };

type Call = (c: Client) => Promise<unknown> | string;

/** Operations that the browser makes, whose calls return the URL to send it to. */
const browserOperations = new Set(["authorize", "lastfmApprovalPage"]);

const operations: Record<string, Call | Call[]> = {
  register: (c) => c.register("alice", "hunter22"),
  login: (c) => c.login("alice", "hunter22"),
  logout: (c) => c.logout(),
  getMe: (c) => c.me(),
  updateMe: (c) => c.updateMe({ is_private: false, username: "alice", display_name: "Alice", about: "hi" }),
  deleteMe: (c) => c.deleteMe("hunter22"),
  setAvatar: (c) => c.setAvatar(png),
  removeAvatar: (c) => c.removeAvatar(),
  setBanner: (c) => c.setBanner(new Blob([png], { type: "image/png" })),
  removeBanner: (c) => c.removeBanner(),
  changePassword: (c) => c.changePassword("hunter22", "hunter23"),
  listTokens: (c) => c.tokens(),
  createToken: (c) => c.createToken("mpd"),
  deleteToken: (c) => c.deleteToken(1),
  approveLastfm: (c) => c.approveLastfm("token"),
  authorizeLastfmCallback: (c) => c.approveLastfmApp("https://app.example.com/cb", "key"),
  neighbours: (c) => c.neighbours(),
  recommendations: (c) => c.recommendations("tracks", { limit: 10 }),

  submitScrobbles: (c) =>
    c.submitScrobbles([
      {
        artist: "a",
        title: "t",
        album: "l",
        album_artist: "b",
        recording_mbid: "m",
        listened_at: when,
        duration_ms: 300_000,
        played_ms: 200_000,
        client: "c",
        cover: png,
      },
      { artist: "a", title: "t", listened_at: 1798070400 },
    ]),
  deleteScrobbles: (c) =>
    c.deleteScrobbles({ ids: [1, 2], artist: 1, album: 2, track: 3, from: within.from, to: within.to, source: "import" }),
  editScrobble: (c) => c.editScrobble(1, { artist: "a", title: "t", album: "", album_artist: "b" }),
  deleteScrobble: (c) => c.deleteScrobble(1),
  setNowPlaying: (c) =>
    c.setNowPlaying({
      artist: "a",
      title: "t",
      album: "l",
      album_artist: "b",
      recording_mbid: "m",
      duration_ms: 300_000,
      client: "c",
      cover: "AAAA",
    }),
  clearNowPlaying: (c) => c.clearNowPlaying(),
  history: (c) => c.history("alice", { limit: 200, before: "1_2", ...within }),
  streamNowPlaying: async (c) => {
    const seen = [];
    for await (const now of c.watchNowPlaying("alice")) seen.push(now);
    assert.deepEqual(seen, [null]);
  },

  searchUsers: (c) => c.searchUsers("al", { limit: 5 }),
  getProfile: (c) => c.profile("alice"),
  summary: (c) => c.summary("alice", within),
  activity: (c) => c.activity("alice", "weekday", within),
  top: (c) => c.top("alice", "countries", { ...within, limit: 10, offset: 10 }),
  similarity: (c) => c.similarity("alice"),
  chart: (c) => c.chart("albums", { days: 30, limit: 10, offset: 10 }),
  listShouts: (c) => c.shouts("alice", { limit: 10, before: 5 }),
  shout: (c) => c.shout("alice", "hello"),
  deleteShout: (c) => c.deleteShout(1),
  love: (c) => c.love("albums", 1),
  unlove: (c) => c.unlove("artists", 1),
  listLoves: (c) => c.loves("alice", "tracks", { limit: 10, before: "1_2" }),

  addCorrection: (c) =>
    c.addCorrection({ kind: "tracks", from: { artist: "a", title: "t" }, to: { artist: "b", title: "u" } }),
  listCorrections: (c) => c.corrections(),
  deleteCorrection: (c) => c.deleteCorrection(1),
  exportAll: async (c) => new Response(await c.exportData()).text(),
  startImport: (c) => c.startImport('{"artist":"a","title":"t","listened_at":1}\n'),
  listImports: (c) => c.imports(),
  getImport: (c) => c.importStatus(1),
  stopImport: (c) => c.stopImport(1),

  search: (c) => c.search("roads", { kind: "tracks", artist: "portishead", limit: 5 }),
  findArtist: (c) => c.findArtist({ name: "Portishead", mbid: "m" }),
  findAlbum: (c) => c.findAlbum({ artist: "Portishead", title: "Dummy", mbid: "m" }),
  findTrack: (c) => c.findTrack({ artist: "Portishead", title: "Roads", mbid: "m" }),
  getArtist: (c) => c.artist(1),
  getAlbum: (c) => c.album(1),
  getTrack: (c) => c.track(1),
  artistTop: (c) => c.artistTop(1, "albums", { limit: 10, offset: 10 }),
  albumTracks: (c) => c.albumTracks(1),
  artistListeners: (c) => c.artistListeners(1, { limit: 5 }),
  albumListeners: (c) => c.albumListeners(1, { limit: 5 }),
  trackListeners: (c) => c.trackListeners(1, { limit: 5 }),
  listGenres: (c) => c.genres({ query: "rock", limit: 10, offset: 10 }),
  getGenre: (c) => c.genre(1),
  albumArt: (c) => c.albumArt(1, "large"),
  artistArt: (c) => c.artistArt(1, "small"),
  coverArt: (c) => c.image("/v1/art/covers/abc"),
  setCover: (c) => c.setCover(1, png),
  removeCover: (c) => c.removeCover(1),

  submitListens: (c) =>
    c.listenbrainz().submitListens("import", [
      {
        listened_at: when,
        track_metadata: {
          artist_name: "a",
          track_name: "t",
          release_name: "l",
          additional_info: { duration_ms: 1000, submission_client: "c" },
        },
      },
    ]),
  validateToken: (c) => c.listenbrainz().validateToken(),
  deletePlayingNow: (c) => c.listenbrainz().deletePlayingNow(),
  lastfmCall: [
    (c) => c.lastfm("key").token(),
    (c) => c.lastfm("key").session("token"),
    (c) => c.lastfm("key").mobileSession("alice", "hunter22"),
    (c) => c.lastfm("key").updateNowPlaying("sk", track),
    (c) => c.lastfm("key").removeNowPlaying("sk"),
    (c) => c.lastfm("key").scrobble("sk", [{ ...track, timestamp: when }]),
    (c) => c.lastfm("key").scrobble("sk", [{ ...track, timestamp: when }, { artist: "a", track: "t", timestamp: when }]),
    (c) => c.lastfm("key").love("sk", "a", "t"),
    (c) => c.lastfm("key").unlove("sk", "a", "t"),
    (c) => c.lastfm("key").call("user.getRecentTracks", { user: "alice", limit: 10, page: 2, from: when, extended: 1 }),
  ],
  lastfmApprovalPage: [(c) => c.lastfm("key").approvalUrl("token"), (c) => c.lastfm("key").webAuthUrl("https://app.example.com/cb")],

  healthz: (c) => c.health(),
  getOpenAPISpec: (c) => c.openapi(),
  listApps: (c) => c.apps(),
  createApp: (c) => c.createApp("app", ["https://app.example.com/callback"]),
  deleteApp: (c) => c.deleteApp(1),
  aboutApp: (c) => c.app("client"),
  authorize: (c) => c.oauth("client").authCodeUrl(flow),
  decideAuthorization: (c) =>
    c.decideAuthorization(
      { client_id: "client", redirect_uri: "https://app.example.com/callback", scope: "scrobble", state: "s", code_challenge: "c" },
      true,
    ),
  startDevice: (c) => c.oauth("client").startDevice(["scrobble"]),
  showDevice: (c) => c.deviceRequest("ABCD-EFGH"),
  decideDevice: (c) => c.decideDevice("ABCD-EFGH", false),
  issueToken: [
    (c) => c.oauth("client").exchange(flow, `?code=code&state=${flow.state}`),
    (c) =>
      c.oauth("client").waitDevice({
        device_code: "d",
        user_code: "u",
        verification_uri: "",
        verification_uri_complete: "",
        expires_in: 1,
        interval: 0.001,
      }),
  ],
  revokeToken: (c) => c.oauth("client").revoke("token"),
  listAuthorizations: (c) => c.authorizations(),
  deleteAuthorization: (c) => c.deleteAuthorization("client"),
};

interface Operation {
  id: string;
  method: string;
  path: string;
  pattern: RegExp;
  params: Schema[];
  body: Record<string, Schema> | undefined;
  success: [number, Schema];
}

const allOperations: Operation[] = Object.entries(spec.paths as Record<string, Schema>).flatMap(([path, item]) =>
  ["get", "post", "put", "patch", "delete"]
    .filter((method) => item[method])
    .map((method): Operation => {
      const op = item[method];
      const [status, response] = Object.entries(op.responses as Record<string, Schema>).find(([code]) => /^[23]/.test(code))!;
      return {
        id: op.operationId,
        method: method.toUpperCase(),
        path,
        pattern: new RegExp(`^${path.replace(/[.]/g, "\\.").replace(/\{[^}]+\}/g, "([^/]+)")}$`),
        params: [...(item.parameters ?? []), ...(op.parameters ?? [])].map(resolve),
        body: op.requestBody && resolve(op.requestBody).content,
        success: [Number(status), resolve(response)],
      };
    }),
);

function resolve(schema: Schema): Schema {
  while (schema?.$ref) {
    schema = (schema.$ref as string)
      .slice(2)
      .split("/")
      .reduce((node: Schema, key) => node[key], spec);
  }
  return schema;
}

/** A value of the schema, with every property it may have. */
function example(schema: Schema): unknown {
  schema = resolve(schema);
  if (schema.oneOf) return example(schema.oneOf[0]);
  if (schema.allOf) return Object.assign({}, ...schema.allOf.map(example));
  if (schema.enum) return schema.enum[0];
  const type = [schema.type].flat().find((t) => t !== "null");
  switch (type) {
    case "object":
      return Object.fromEntries(Object.entries(schema.properties ?? {}).map(([name, s]) => [name, example(s as Schema)]));
    case "array":
      return [example(schema.items)];
    case "string":
      return "x";
    case "integer":
      return 1;
    case "number":
      return 1.5;
    case "boolean":
      return true;
    default:
      return {};
  }
}

/** The answer of a Last.fm method, whose shapes the document leaves out. */
function lastfmAnswer(method: string): unknown {
  switch (method) {
    case "auth.getToken":
      return { token: "t" };
    case "auth.getSession":
    case "auth.getMobileSession":
      return { session: { name: "alice", key: "k" } };
    case "track.updateNowPlaying":
      return { nowplaying: { ignoredMessage: { code: "0" } } };
    case "track.scrobble":
      return { scrobbles: { "@attr": { accepted: "1", ignored: "0" }, scrobble: { ignoredMessage: { code: "0" } } } };
    default:
      return {};
  }
}

function answer(op: Operation, form: URLSearchParams): Response {
  const [status, response] = op.success;
  const content: Record<string, Schema> = response.content ?? {};
  const type = Object.keys(content)[0];
  if (status === 204 || !type) return new Response(null, { status });
  if (op.id === "lastfmCall") return Response.json(lastfmAnswer(form.get("method") ?? ""));
  if (type === "application/json") return Response.json(example(content[type]!.schema ?? {}), { status });
  const body = type === "text/event-stream" ? ": hi\n\nevent: now_playing\ndata: null\n\n" : type.startsWith("image/") ? png : "{}\n";
  return new Response(body, { status, headers: { "Content-Type": type } });
}

/** The problems of value against schema. Forms hold every value as text. */
function validate(value: unknown, schema: Schema, where: string, asText = false): string[] {
  schema = resolve(schema);
  if (schema.oneOf) {
    return schema.oneOf.some((s: Schema) => validate(value, s, where, asText).length === 0)
      ? []
      : [`${where}: ${JSON.stringify(value)} fits none of oneOf`];
  }
  const problems: string[] = [];
  const types: string[] = [schema.type ?? []].flat();
  if (types.length > 0 && !types.some((type) => fits(value, type, asText))) {
    return [`${where}: ${JSON.stringify(value)} is not ${types.join(" or ")}`];
  }
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${where}: ${JSON.stringify(value)} is not in the enum`);
  if (schema.pattern && typeof value === "string" && !new RegExp(schema.pattern).test(value)) {
    problems.push(`${where}: ${value} does not match ${schema.pattern}`);
  }
  if (isObject(value) && schema.properties) {
    for (const name of schema.required ?? []) {
      if (!(name in value)) problems.push(`${where}: ${name} is missing`);
    }
    for (const [name, item] of Object.entries(value)) {
      const property = schema.properties[name];
      if (!property) problems.push(`${where}: ${name} is not in the document`);
      else problems.push(...validate(item, property, `${where}.${name}`, asText));
    }
  }
  if (Array.isArray(value) && schema.items) {
    value.forEach((item, i) => problems.push(...validate(item, schema.items, `${where}[${i}]`, asText)));
  }
  return problems;
}

function fits(value: unknown, type: string, asText: boolean): boolean {
  if (asText && typeof value === "string") {
    if (type === "integer") return /^-?\d+$/.test(value);
    if (type === "boolean") return value === "true" || value === "false";
    if (type === "number") return value !== "" && !Number.isNaN(Number(value));
  }
  switch (type) {
    case "null":
      return value === null;
    case "integer":
      return Number.isInteger(value);
    case "number":
      return typeof value === "number";
    case "object":
      return isObject(value);
    case "array":
      return Array.isArray(value);
    default:
      return typeof value === type;
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The names of every property a schema may have, such as ".scrobbles[].artist". */
function declaredNames(schema: Schema, prefix = ""): string[] {
  schema = resolve(schema);
  if (schema.items) return declaredNames(schema.items, `${prefix}[]`);
  return Object.entries(schema.properties ?? {}).flatMap(([name, s]) => [
    `${prefix}.${name}`,
    ...declaredNames(s as Schema, `${prefix}.${name}`),
  ]);
}

function sentNames(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => sentNames(item, `${prefix}[]`));
  if (!isObject(value)) return [];
  return Object.entries(value).flatMap(([name, item]) => [`${prefix}.${name}`, ...sentNames(item, `${prefix}.${name}`)]);
}

/** Checks one request against the document, and returns its operation and the names it sent. */
function check(method: string, url: URL, headers: Headers, text: string): { op: Operation; sent: string[]; problems: string[] } {
  assert.ok(url.href.startsWith(`${base}/`), `${url} is not under the base URL`);
  const path = url.pathname.slice(new URL(base).pathname.length);
  const op = allOperations.find((op) => op.method === method && op.pattern.test(path));
  assert.ok(op, `${method} ${path} is not in the document`);
  const problems: string[] = [];
  const sent: string[] = [];

  // The path
  const names = [...op.path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
  const values = op.pattern.exec(path)!.slice(1);
  names.forEach((name, i) => {
    const param = op.params.find((p) => p.in === "path" && p.name === name);
    if (!param) return problems.push(`path parameter ${name} is not in the document`);
    problems.push(...validate(decodeURIComponent(values[i]!), param.schema, `path ${name}`, true));
  });

  // The query
  const query = op.params.filter((p) => p.in === "query");
  for (const [name, value] of url.searchParams) {
    const param = query.find((p) => p.name === name);
    if (!param) problems.push(`query parameter ${name} is not in the document`);
    else problems.push(...validate(value, param.schema, `query ${name}`, true));
    sent.push(`query ${name}`);
  }
  for (const param of query) {
    if (param.required && !url.searchParams.has(param.name)) problems.push(`query parameter ${param.name} is missing`);
  }

  // The body
  const type = headers.get("Content-Type")?.split(";")[0];
  if (!op.body) {
    if (text) problems.push("there is a body, which the document does not have");
  } else if (!type || !(type in op.body)) {
    problems.push(`the body is ${type}, not ${Object.keys(op.body).join(" or ")}`);
  } else if (type === "application/json") {
    const value = JSON.parse(text);
    problems.push(...validate(value, op.body[type]!.schema, "body"));
    sent.push(...sentNames(value));
  } else if (type === "application/x-www-form-urlencoded") {
    const schema = resolve(op.body[type]!.schema);
    // Last.fm numbers the fields of several plays, and its reads take the parameters of GET.
    const reads = allOperations.find((op) => op.id === "lastfmRead")!.params;
    const fields: Record<string, string> = {};
    for (const [name, value] of new URLSearchParams(text)) {
      const plain = op.id === "lastfmCall" ? name.replace(/\[\d+\]$/, "") : name;
      if (op.id === "lastfmCall" && !schema.properties[plain] && reads.some((p) => p.name === plain)) continue;
      fields[plain] = value;
    }
    problems.push(...validate(fields, schema, "form", true));
    sent.push(...sentNames(fields));
  }
  return { op, sent, problems };
}

describe("the OpenAPI document", () => {
  const covered = new Set<string>();
  const sentByOp = new Map<string, Set<string>>();

  it("has no operation twice", () => {
    const ids = allOperations.map((op) => op.id);
    assert.deepEqual(ids, [...new Set(ids)]);
  });

  for (const [id, calls] of Object.entries(operations)) {
    it(id, async () => {
      for (const call of [calls].flat()) {
        const requests: ReturnType<typeof check>[] = [];
        const client = new Client(base, {
          token: "token",
          apiKey: "key",
          fetch: async (input, init) => {
            const request = new Request(input, init);
            const text = await request.text();
            const result = check(request.method, new URL(request.url), request.headers, text);
            requests.push(result);
            return answer(result.op, new URLSearchParams(text));
          },
        });
        const result = await call(client);
        if (browserOperations.has(id)) requests.push(check("GET", new URL(result as string), new Headers(), ""));
        assert.ok(requests.length > 0, "no request was made");
        for (const { op, sent, problems } of requests) {
          assert.equal(op.id, id, `the call made ${op.method} ${op.path}`);
          assert.deepEqual(problems, []);
          const seen = sentByOp.get(id) ?? new Set();
          sent.forEach((name) => seen.add(name));
          sentByOp.set(id, seen);
        }
      }
      covered.add(id);
    });
  }

  it("is covered by the client", () => {
    const missing = allOperations.map((op) => op.id).filter((id) => !(id in operations) && !(id in uncovered));
    assert.deepEqual(missing, [], "operations the client lacks");
    const gone = [...Object.keys(operations), ...Object.keys(uncovered)].filter((id) => !allOperations.some((op) => op.id === id));
    assert.deepEqual(gone, [], "operations no longer in the document");
  });

  it("has every parameter and property sent by some call", () => {
    const missing: string[] = [];
    for (const op of allOperations) {
      if (!covered.has(op.id)) continue;
      const seen = sentByOp.get(op.id) ?? new Set();
      const declared = op.params.filter((p) => p.in === "query").map((p) => `query ${p.name}`);
      for (const content of Object.values(op.body ?? {})) {
        if (content.schema) declared.push(...declaredNames(content.schema));
      }
      for (const name of declared) {
        const key = `${op.id} ${name}`;
        if (!seen.has(name) && !(key in unsent)) missing.push(key);
      }
    }
    assert.deepEqual(missing, []);
  });
});
