import { segment, Transport, unix, type Params, type RequestOptions } from "./http.ts";
import { Lastfm } from "./lastfm.ts";
import { ListenBrainz } from "./listenbrainz.ts";
import { OAuth } from "./oauth.ts";
import { readEvents } from "./sse.ts";
import type * as T from "./types.ts";

export interface ClientOptions {
  /**
   * A session, player or app token. The server treats one it does not know, such as a revoked one,
   * as none: public reads still work, and the user's own private profile is `not_found`. Use
   * `Client.me` to find out whether a token is still good.
   */
  token?: string | undefined;
  /**
   * An app's client ID, which raises the rate limit of reads made without a token. The server
   * refuses such reads when it does not know the key.
   */
  apiKey?: string | undefined;
  /** Replaces the global fetch, for tests or a runtime without one. */
  fetch?: typeof globalThis.fetch | undefined;
  /**
   * Sets the User-Agent header. Leave it out in browsers: the server's CORS rules do not allow it.
   */
  userAgent?: string | undefined;
  /**
   * Milliseconds a request may take, 30 seconds unless set; 0 is no limit. For streams it covers
   * only the wait for the response to start.
   */
  timeout?: number | undefined;
}

export interface Page {
  /** How many, within the limits of the endpoint. */
  limit?: number;
  /** How many to skip. */
  offset?: number;
}

export interface HistoryOptions extends RequestOptions {
  /** Plays per page, 1 to 200; 50 unless set. */
  limit?: number;
  /** `next` of the previous page. */
  before?: string;
  /** Inclusive. */
  from?: T.Time;
  /** Exclusive. */
  to?: T.Time;
}

type Rest = RequestOptions;

const maxHistoryLimit = 200;

/**
 * Calls the API of one femme server. Most reads work without a token; everything else needs one.
 * It never retries, and treats redirects as errors.
 */
export class Client {
  private readonly http: Transport;

  /**
   * Makes a client for the server at baseUrl, such as "https://fm.example.com". The URL may have a
   * path when the server is mounted under one.
   */
  constructor(baseUrl: string | URL, options: ClientOptions = {}) {
    const fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.http = new Transport({
      baseUrl: checkBaseUrl(baseUrl),
      token: options.token || undefined,
      apiKey: options.apiKey || undefined,
      userAgent: options.userAgent || undefined,
      timeout: options.timeout ?? 30_000,
      fetch,
    });
  }

  /**
   * Returns a client that authenticates with another token, or with none when it is empty. Making
   * one per call is cheap.
   */
  withToken(token: string | undefined): Client {
    const { baseUrl, apiKey, userAgent, timeout, fetch } = this.http.settings;
    return new Client(baseUrl, { ...(token && { token }), ...(apiKey && { apiKey }), ...(userAgent && { userAgent }), timeout, fetch });
  }

  /** The OAuth endpoints for the app with clientId. They do not use the client's token. */
  oauth(clientId: string): OAuth {
    return new OAuth(this.http, clientId);
  }

  /** The ListenBrainz endpoints, which use the client's token. */
  listenbrainz(): ListenBrainz {
    return new ListenBrainz(this.http);
  }

  /**
   * The Last.fm 2.0 endpoints. The server takes any API key but an empty one, and does not check
   * signatures. They do not use the client's token.
   */
  lastfm(apiKey: string): Lastfm {
    return new Lastfm(this.http, apiKey);
  }

  /**
   * The absolute URL of a path on the server, such as a user's avatar or a play's cover, for an
   * `<img>` or `Client.image`.
   */
  url(path: string, query?: Params): string {
    return this.http.url(path, query);
  }

  /** The URL of an album's cover, for an `<img>`. */
  albumArtUrl(albumId: number, size?: T.ArtSize): string {
    return this.http.url(`/v1/art/albums/${segment(albumId)}`, { size });
  }

  /** The URL of an artist's image, for an `<img>`. */
  artistArtUrl(artistId: number, size?: T.ArtSize): string {
    return this.http.url(`/v1/art/artists/${segment(artistId)}`, { size });
  }

  /** Resolves when the server and its database answer. */
  async health(options?: Rest): Promise<void> {
    await this.http.exec("/healthz", options);
  }

  /** The server's OpenAPI document, in YAML. */
  async openapi(options?: Rest): Promise<string> {
    const { data } = await this.http.read("/openapi.yaml", options);
    return new TextDecoder().decode(data);
  }

  // Accounts

  /**
   * Creates an account and signs in. Usernames are 2 to 32 letters, digits, _ or -, and passwords
   * 8 to 128 bytes. The error is `username_taken` when the name is in use.
   */
  register(username: string, password: string, options?: Rest): Promise<T.Session> {
    return this.http.json("/v1/auth/register", { ...options, method: "POST", json: { username, password } });
  }

  /** Signs in. The error is `unauthorized` when the username or password is wrong. */
  login(username: string, password: string, options?: Rest): Promise<T.Session> {
    return this.http.json("/v1/auth/login", { ...options, method: "POST", json: { username, password } });
  }

  /** Ends the session of the client's token. */
  logout(options?: Rest): Promise<void> {
    return this.http.exec("/v1/auth/logout", { ...options, method: "POST" });
  }

  /** The account the client's token belongs to. Every kind of token may ask. */
  me(options?: Rest): Promise<T.User> {
    return this.http.json("/v1/me", options);
  }

  /**
   * Changes privacy, the username, the display name or the text of the profile. Only what is set
   * changes. Needs a session token; the error is `username_taken` when the name is in use.
   */
  updateMe(changes: T.UserChanges, options?: Rest): Promise<T.User> {
    return this.http.json("/v1/me", { ...options, method: "PATCH", json: changes });
  }

  /** Deletes the account and all its data. Needs a session token; a wrong password is `forbidden`. */
  deleteMe(password: string, options?: Rest): Promise<void> {
    return this.http.exec("/v1/me", { ...options, method: "DELETE", json: { password } });
  }

  /**
   * Changes the password. Every other token of the user stops working. Needs a session token; a
   * wrong current password is `forbidden`.
   */
  changePassword(current: string, replacement: string, options?: Rest): Promise<void> {
    return this.http.exec("/v1/me/password", {
      ...options,
      method: "POST",
      json: { current_password: current, new_password: replacement },
    });
  }

  /** Sets the avatar to a JPEG, PNG or WebP image of at most 1 MB. Needs a session token. */
  setAvatar(image: T.ImageData, options?: Rest): Promise<void> {
    return this.http.exec("/v1/me/avatar", { ...options, method: "PUT", ...imageBody(image) });
  }

  /** Removes the avatar. Needs a session token. */
  removeAvatar(options?: Rest): Promise<void> {
    return this.http.exec("/v1/me/avatar", { ...options, method: "DELETE" });
  }

  /** Sets the banner to a JPEG, PNG or WebP image of at most 1 MB. Needs a session token. */
  setBanner(image: T.ImageData, options?: Rest): Promise<void> {
    return this.http.exec("/v1/me/banner", { ...options, method: "PUT", ...imageBody(image) });
  }

  /** Removes the banner. Needs a session token. */
  removeBanner(options?: Rest): Promise<void> {
    return this.http.exec("/v1/me/banner", { ...options, method: "DELETE" });
  }

  /** The user's player tokens. Needs a session token. */
  async tokens(options?: Rest): Promise<T.Token[]> {
    return (await this.http.json<{ tokens: T.Token[] }>("/v1/me/tokens", options)).tokens;
  }

  /** Makes a token for a player that the user knows by name. Needs a session token. */
  createToken(name: string, options?: Rest): Promise<T.CreatedToken> {
    return this.http.json("/v1/me/tokens", { ...options, method: "POST", json: { name } });
  }

  /** Revokes a player token. Needs a session token. */
  deleteToken(id: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/tokens/${segment(id)}`, { ...options, method: "DELETE" });
  }

  /**
   * Lets the desktop player that holds a Last.fm request token sign in as the user. Needs a session
   * token.
   */
  approveLastfm(requestToken: string, options?: Rest): Promise<void> {
    return this.http.exec("/v1/me/lastfm/approve", { ...options, method: "POST", json: { token: requestToken } });
  }

  /**
   * Lets a Last.fm web app sign in as the user, and returns where to send the browser. callback and
   * apiKey are the cb and api_key that /api/auth/ passed to the website. Anyone can ask for any
   * callback, so show its host to the user first. Needs a session token.
   */
  async approveLastfmApp(callback: string, apiKey: string, options?: Rest): Promise<string> {
    const answer = await this.http.json<{ redirect_to: string }>("/v1/me/lastfm/authorize", {
      ...options,
      method: "POST",
      json: { callback, api_key: apiKey },
    });
    return answer.redirect_to;
  }

  // Scrobbles

  /**
   * Records 1 to 1000 plays. Any token may. The server ignores plays it cannot take without failing
   * the others, so look at the result too. Submitting a play again is harmless.
   */
  submitScrobbles(plays: T.Submission[], options?: Rest): Promise<T.BatchResult> {
    const scrobbles = plays.map((play) => ({ ...play, listened_at: unix(play.listened_at), cover: base64(play.cover) }));
    return this.http.json("/v1/scrobbles", { ...options, method: "POST", json: { scrobbles } });
  }

  /**
   * Deletes, for good, the user's plays that match every filter, and returns how many. At least one
   * filter is needed. Needs a session token.
   */
  async deleteScrobbles(filter: T.ScrobbleFilter, options?: Rest): Promise<number> {
    const query = { ...filter, ids: filter.ids?.join(","), from: time(filter.from), to: time(filter.to) };
    const answer = await this.http.json<{ deleted: number }>("/v1/scrobbles", { ...options, method: "DELETE", query });
    return answer.deleted;
  }

  /**
   * Gives one play other names. A player that sends it again stores it under the old ones; use a
   * correction for those. Needs a session token.
   */
  editScrobble(id: number, changes: T.PlayChanges, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/scrobbles/${segment(id)}`, { ...options, method: "PATCH", json: changes });
  }

  /** Deletes one of the user's plays. Needs a session token. */
  deleteScrobble(id: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/scrobbles/${segment(id)}`, { ...options, method: "DELETE" });
  }

  /** Shows a track as playing. Any token may. */
  setNowPlaying(track: T.NowPlayingSubmission, options?: Rest): Promise<void> {
    return this.http.exec("/v1/now-playing", { ...options, method: "PUT", json: { ...track, cover: base64(track.cover) } });
  }

  /** Shows nothing as playing. Any token may. */
  clearNowPlaying(options?: Rest): Promise<void> {
    return this.http.exec("/v1/now-playing", { ...options, method: "DELETE" });
  }

  /** One page of a user's plays, newest first. See `scrobbles` to go through all of them. */
  history(username: string, options: HistoryOptions = {}): Promise<T.History> {
    const { limit, before, from, to, ...rest } = options;
    return this.http.json(`${userPath(username)}/scrobbles`, {
      ...rest,
      query: { limit, before, from: time(from), to: time(to) },
    });
  }

  /**
   * Goes through a user's plays from newest to oldest, starting at the page options select and
   * fetching the next one when it is needed. Without a limit it asks for the most a page can have.
   * To go on later from where an error stopped it, use `history` and keep `next`.
   */
  async *scrobbles(username: string, options: HistoryOptions = {}): AsyncGenerator<T.Scrobble, void, undefined> {
    let page: HistoryOptions = { ...options, limit: options.limit ?? maxHistoryLimit };
    for (;;) {
      const { scrobbles, next } = await this.history(username, page);
      yield* scrobbles;
      if (!next) return;
      page = { ...page, before: next };
    }
  }

  /**
   * What a user is listening to, live: first what plays now, then each change within about a second,
   * with null when nothing plays. It ends when the server closes the stream, such as when the profile
   * turns private, and does not reconnect. Stop it with the signal or by leaving a `for await` loop.
   */
  async *watchNowPlaying(username: string, options?: Rest): AsyncGenerator<T.NowPlaying | null, void, undefined> {
    const response = await this.http.stream(`${userPath(username)}/now-playing`, options);
    if (!response.body) return;
    for await (const event of readEvents(response.body)) {
      if (event.event === "now_playing") yield JSON.parse(event.data) as T.NowPlaying | null;
    }
  }

  // Users and statistics

  /** Public users whose names start with query. */
  async searchUsers(query: string, options: { limit?: number } & Rest = {}): Promise<T.FoundUser[]> {
    const { limit, ...rest } = options;
    return (await this.http.json<{ users: T.FoundUser[] }>("/v1/users", { ...rest, query: { q: query, limit } })).users;
  }

  /**
   * A user's totals, texts and what plays. A private profile is `not_found`, here and in every other
   * call that takes a username, unless the token is its owner's; an app token needs read:private.
   */
  profile(username: string, options?: Rest): Promise<T.Profile> {
    return this.http.json(userPath(username), options);
  }

  /** A user's counts, listening time and streaks. */
  summary(username: string, options: T.TimeRange & Rest = {}): Promise<T.Summary> {
    const { from, to, tz, ...rest } = options;
    return this.http.json(`${userPath(username)}/stats/summary`, { ...rest, query: { from: time(from), to: time(to), tz } });
  }

  /** A user's plays over time, in order and without empty buckets. */
  activity(username: string, bucket: T.BucketKind, options: T.TimeRange & Rest = {}): Promise<T.Bucket[]> {
    const { from, to, tz, ...rest } = options;
    return this.http.json(`${userPath(username)}/stats/activity`, {
      ...rest,
      query: { from: time(from), to: time(to), tz, bucket },
    });
  }

  /** What a user played most; limit is 1 to 200, 50 unless set. */
  async top(username: string, kind: T.TopKind, options: T.TimeRange & Page & Rest = {}): Promise<T.TopItem[]> {
    const { from, to, tz, limit, offset, ...rest } = options;
    const answer = await this.http.json<{ items: T.TopItem[] }>(`${userPath(username)}/top/${segment(kind)}`, {
      ...rest,
      query: { from: time(from), to: time(to), tz, limit, offset },
    });
    return answer.items;
  }

  /** Compares a user's taste with the token's owner. Either being private is `not_found`. */
  similarity(username: string, options?: Rest): Promise<T.Similarity> {
    return this.http.json(`${userPath(username)}/similarity`, options);
  }

  /** What everyone played in the last 1 to 30 days, 7 unless set; limit is 1 to 100. */
  async chart(kind: T.ChartKind, options: { days?: number } & Page & Rest = {}): Promise<T.ChartItem[]> {
    const { days, limit, offset, ...rest } = options;
    const answer = await this.http.json<{ items: T.ChartItem[] }>(`/v1/charts/${segment(kind)}`, {
      ...rest,
      query: { days, limit, offset },
    });
    return answer.items;
  }

  // Shouts

  /** Shouts on a profile, newest first; limit is 1 to 100, 20 unless set. */
  shouts(username: string, options: { limit?: number; before?: number } & Rest = {}): Promise<T.ShoutPage> {
    const { limit, before, ...rest } = options;
    return this.http.json(`${userPath(username)}/shouts`, { ...rest, query: { limit, before } });
  }

  /** Leaves 1 to 1000 characters of plain text on a profile. Needs a session token. */
  shout(username: string, body: string, options?: Rest): Promise<T.Shout> {
    return this.http.json(`${userPath(username)}/shouts`, { ...options, method: "POST", json: { body } });
  }

  /** Deletes a shout the user wrote, or one on their profile. Needs a session token. */
  deleteShout(id: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/shouts/${segment(id)}`, { ...options, method: "DELETE" });
  }

  // Loves

  /** Loves an artist, album or track. Needs a token that may scrobble. */
  love(kind: T.LoveKind, id: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/loves/${segment(kind)}/${segment(id)}`, { ...options, method: "PUT" });
  }

  /** Stops loving an artist, album or track. Needs a token that may scrobble. */
  unlove(kind: T.LoveKind, id: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/loves/${segment(kind)}/${segment(id)}`, { ...options, method: "DELETE" });
  }

  /** What a user loves, latest first; limit is 1 to 200, 50 unless set. */
  loves(username: string, kind: T.LoveKind, options: { limit?: number; before?: string } & Rest = {}): Promise<T.LovePage> {
    const { limit, before, ...rest } = options;
    return this.http.json(`${userPath(username)}/loves`, { ...rest, query: { kind, limit, before } });
  }

  // Corrections, exports and imports

  /**
   * Always replaces a name, in the user's past plays and in every new one. Returns the correction as
   * stored. Needs a session token.
   */
  addCorrection(correction: T.CorrectionRequest, options?: Rest): Promise<T.Correction> {
    return this.http.json("/v1/me/corrections", { ...options, method: "POST", json: correction });
  }

  /** The user's corrections. Needs a session token. */
  async corrections(options?: Rest): Promise<T.Correction[]> {
    return (await this.http.json<{ corrections: T.Correction[] }>("/v1/me/corrections", options)).corrections;
  }

  /** Stops replacing a name. Plays corrected so far keep it. Needs a session token. */
  deleteCorrection(id: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/corrections/${segment(id)}`, { ...options, method: "DELETE" });
  }

  /**
   * Everything the user has, as a stream of JSON lines: the user, then plays, loves, corrections and
   * covers. A file that broke off makes the stream fail. Needs a session token, or an app token with
   * read:private.
   */
  async exportData(options?: Rest): Promise<ReadableStream<Uint8Array>> {
    const response = await this.http.stream("/v1/me/export", options);
    return response.body ?? new ReadableStream({ start: (controller) => controller.close() });
  }

  /**
   * Imports history from a file of at most 32 MB: a femme export, ListenBrainz's listens, Spotify's
   * extended streaming history, a CSV or JSON file of a Last.fm export tool, or JSON lines with
   * artist, title and listened_at. The server stores it in the background. Needs a session token.
   */
  startImport(file: Blob | ArrayBuffer | Uint8Array | string, options?: Rest): Promise<T.Import> {
    return this.http.json("/v1/me/imports", {
      ...options,
      method: "POST",
      body: file as BodyInit,
      contentType: "application/octet-stream",
    });
  }

  /** The user's last 100 imports. Needs a session token. */
  async imports(options?: Rest): Promise<T.Import[]> {
    return (await this.http.json<{ imports: T.Import[] }>("/v1/me/imports", options)).imports;
  }

  /** How far an import is. Needs a session token. */
  importStatus(id: number, options?: Rest): Promise<T.Import> {
    return this.http.json(`/v1/me/imports/${segment(id)}`, options);
  }

  /** Stops and forgets an import. Plays stored so far stay. Needs a session token. */
  stopImport(id: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/imports/${segment(id)}`, { ...options, method: "DELETE" });
  }

  // Catalog

  /** Artists, albums and tracks by part of their name; limit is per kind, 1 to 50. */
  search(
    query: string,
    options: { kind?: T.LoveKind; artist?: string; limit?: number } & Rest = {},
  ): Promise<T.SearchResults> {
    const { kind, artist, limit, ...rest } = options;
    return this.http.json("/v1/search", { ...rest, query: { q: query, kind, artist, limit } });
  }

  /** An artist by its ID on this server. One joined with another answers under its old ID too. */
  artist(id: number, options?: Rest): Promise<T.Artist> {
    return this.http.json(`/v1/artists/${segment(id)}`, options);
  }

  /** An album by its ID on this server. */
  album(id: number, options?: Rest): Promise<T.Album> {
    return this.http.json(`/v1/albums/${segment(id)}`, options);
  }

  /** A track by its ID on this server. */
  track(id: number, options?: Rest): Promise<T.Track> {
    return this.http.json(`/v1/tracks/${segment(id)}`, options);
  }

  /** Finds an artist by name or MusicBrainz ID. Capitals and extra spaces do not matter. */
  findArtist(by: { name?: string; mbid?: string }, options?: Rest): Promise<T.Artist> {
    return this.http.json("/v1/artists", { ...options, query: { name: by.name, mbid: by.mbid } });
  }

  /** Finds an album by artist and title, or by MusicBrainz release group ID. */
  findAlbum(by: { artist?: string; title?: string; mbid?: string }, options?: Rest): Promise<T.Album> {
    return this.http.json("/v1/albums", { ...options, query: { artist: by.artist, title: by.title, mbid: by.mbid } });
  }

  /** Finds a track by artist and title, or by MusicBrainz recording ID. */
  findTrack(by: { artist?: string; title?: string; mbid?: string }, options?: Rest): Promise<T.Track> {
    return this.http.json("/v1/tracks", { ...options, query: { artist: by.artist, title: by.title, mbid: by.mbid } });
  }

  /** An artist's most played tracks or albums; limit is 1 to 200. */
  async artistTop(id: number, kind: "tracks" | "albums", options: Page & Rest = {}): Promise<T.ItemPlays[]> {
    const { limit, offset, ...rest } = options;
    const answer = await this.http.json<{ items: T.ItemPlays[] }>(`/v1/artists/${segment(id)}/top/${segment(kind)}`, {
      ...rest,
      query: { limit, offset },
    });
    return answer.items;
  }

  /** The tracks played from an album, most played first. */
  async albumTracks(id: number, options?: Rest): Promise<T.AlbumTrack[]> {
    return (await this.http.json<{ items: T.AlbumTrack[] }>(`/v1/albums/${segment(id)}/tracks`, options)).items;
  }

  /** Who played an artist most; limit is 1 to 50, 10 unless set. */
  artistListeners(id: number, options: { limit?: number } & Rest = {}): Promise<T.Listener[]> {
    return this.listeners(`/v1/artists/${segment(id)}/listeners`, options);
  }

  /** Who played an album most; limit is 1 to 50, 10 unless set. */
  albumListeners(id: number, options: { limit?: number } & Rest = {}): Promise<T.Listener[]> {
    return this.listeners(`/v1/albums/${segment(id)}/listeners`, options);
  }

  /** Who played a track most; limit is 1 to 50, 10 unless set. */
  trackListeners(id: number, options: { limit?: number } & Rest = {}): Promise<T.Listener[]> {
    return this.listeners(`/v1/tracks/${segment(id)}/listeners`, options);
  }

  private async listeners(path: string, { limit, ...rest }: { limit?: number } & Rest): Promise<T.Listener[]> {
    return (await this.http.json<{ items: T.Listener[] }>(path, { ...rest, query: { limit } })).items;
  }

  /** Genres by part of their name; limit is 1 to 200, 50 unless set. */
  async genres(options: { query?: string } & Page & Rest = {}): Promise<T.Named[]> {
    const { query, limit, offset, ...rest } = options;
    return (await this.http.json<{ genres: T.Named[] }>("/v1/genres", { ...rest, query: { q: query, limit, offset } }))
      .genres;
  }

  /** A genre with its most played artists and the genres closest to it. */
  genre(id: number, options?: Rest): Promise<T.Genre> {
    return this.http.json(`/v1/genres/${segment(id)}`, options);
  }

  // Art

  /** An album's cover, or a placeholder. */
  albumArt(id: number, size?: T.ArtSize, options?: Rest): Promise<T.Art> {
    return this.image(`/v1/art/albums/${segment(id)}`, { ...options, query: { size } });
  }

  /** An artist's image, or a placeholder. */
  artistArt(id: number, size?: T.ArtSize, options?: Rest): Promise<T.Art> {
    return this.image(`/v1/art/artists/${segment(id)}`, { ...options, query: { size } });
  }

  /** An image at a path the server gave, such as a user's avatar or a play's cover. */
  async image(path: string, options: { query?: Params } & Rest = {}): Promise<T.Art> {
    if (!path.startsWith("/") || path.startsWith("//")) throw new TypeError(`fmtracker: ${path} is not a path`);
    const { headers, data } = await this.http.read(path, options);
    const contentType = (headers.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
    return { contentType, data, isPlaceholder: contentType === "image/svg+xml" };
  }

  /**
   * Sets the image of a track for the user's own plays: JPEG, PNG or WebP, at most 1 MB. Needs a
   * token that may scrobble.
   */
  setCover(trackId: number, image: T.ImageData, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/covers/${segment(trackId)}`, { ...options, method: "PUT", ...imageBody(image) });
  }

  /** Goes back to the usual art for a track. Needs a token that may scrobble. */
  removeCover(trackId: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/covers/${segment(trackId)}`, { ...options, method: "DELETE" });
  }

  // Discovery

  /** The users whose taste is closest. Needs a session token, or an app token with read:private. */
  neighbours(options?: Rest): Promise<T.Neighbour[]> {
    return this.http.json("/v1/me/neighbours", options);
  }

  /**
   * Artists or tracks the user has not heard yet, best first; limit is 1 to 100, 20 unless set.
   * Needs a session token, or an app token with read:private.
   */
  recommendations(kind: T.RecommendationKind, options: { limit?: number } & Rest = {}): Promise<T.Recommendations> {
    const { limit, ...rest } = options;
    return this.http.json("/v1/me/recommendations", { ...rest, query: { kind, limit } });
  }

  // Apps

  /** The apps the user has registered. Needs a session token. */
  async apps(options?: Rest): Promise<T.App[]> {
    return (await this.http.json<{ apps: T.App[] }>("/v1/me/apps", options)).apps;
  }

  /**
   * Registers an app. Redirect URIs are https, http://127.0.0.1 or http://[::1] on any port, or a
   * scheme like com.example.app; an app that only uses the device flow needs none. Needs a session
   * token.
   */
  createApp(name: string, redirectUris: string[] = [], options?: Rest): Promise<T.App> {
    return this.http.json("/v1/me/apps", { ...options, method: "POST", json: { name, redirect_uris: redirectUris } });
  }

  /** Deletes an app and every token it holds. Needs a session token. */
  deleteApp(id: number, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/apps/${segment(id)}`, { ...options, method: "DELETE" });
  }

  /** The name and developer of any app. */
  app(clientId: string, options?: Rest): Promise<T.AppInfo> {
    return this.http.json(`/v1/apps/${segment(clientId)}`, options);
  }

  /**
   * For the website's consent page: records whether the user approves the request, and returns
   * where to send the browser. Needs a session token.
   */
  async decideAuthorization(request: T.AuthorizationRequest, approve: boolean, options?: Rest): Promise<string> {
    const answer = await this.http.json<{ redirect_to: string }>("/v1/me/oauth/authorize", {
      ...options,
      method: "POST",
      json: { ...request, approve },
    });
    return answer.redirect_to;
  }

  /** For the website's device page: the app behind a code the user typed. Needs a session token. */
  deviceRequest(userCode: string, options?: Rest): Promise<T.DeviceRequest> {
    return this.http.json(`/v1/me/oauth/device/${segment(userCode)}`, options);
  }

  /** For the website's device page: records whether the user approves. Needs a session token. */
  decideDevice(userCode: string, approve: boolean, options?: Rest): Promise<void> {
    return this.http.exec("/v1/me/oauth/device", { ...options, method: "POST", json: { user_code: userCode, approve } });
  }

  /** The apps the user has approved. Needs a session token. */
  async authorizations(options?: Rest): Promise<T.Authorization[]> {
    return (await this.http.json<{ authorizations: T.Authorization[] }>("/v1/me/authorizations", options)).authorizations;
  }

  /** Takes back everything the user granted an app. Needs a session token. */
  deleteAuthorization(clientId: string, options?: Rest): Promise<void> {
    return this.http.exec(`/v1/me/authorizations/${segment(clientId)}`, { ...options, method: "DELETE" });
  }
}

function checkBaseUrl(baseUrl: string | URL): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new TypeError(`fmtracker: base URL ${String(baseUrl)} is not an absolute URL`);
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.host) {
    throw new TypeError(`fmtracker: base URL ${String(baseUrl)} is not an http or https URL`);
  }
  if (url.search || url.hash || String(baseUrl).match(/[?#]/)) {
    throw new TypeError(`fmtracker: base URL ${String(baseUrl)} has a query or fragment`);
  }
  return url.href.replace(/\/+$/, "");
}

function userPath(username: string): string {
  return `/v1/users/${segment(username)}`;
}

function time(value: T.Time | undefined): number | undefined {
  return value === undefined ? undefined : unix(value);
}

/** Encodes cover bytes as base64, which btoa does everywhere. */
function base64(cover: string | Uint8Array | undefined): string | undefined {
  if (cover === undefined || typeof cover === "string") return cover;
  let binary = "";
  for (let i = 0; i < cover.length; i += 0x8000) {
    binary += String.fromCharCode(...cover.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The body of an image upload, with the type of a Blob or the one its bytes show. */
function imageBody(image: T.ImageData): { body: BodyInit; contentType: string } {
  if (image instanceof Blob) return { body: image, contentType: image.type || "application/octet-stream" };
  const bytes = image instanceof Uint8Array ? image : new Uint8Array(image);
  return { body: bytes as BodyInit, contentType: imageType(bytes) };
}

function imageType(bytes: Uint8Array): string {
  const starts = (offset: number, text: string) =>
    [...text].every((char, i) => bytes[offset + i] === char.charCodeAt(0));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && starts(1, "PNG\r\n\x1a\n")) return "image/png";
  if (starts(0, "RIFF") && starts(8, "WEBP")) return "image/webp";
  return "application/octet-stream";
}
