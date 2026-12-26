import { unix, type Params, type RequestOptions, type Transport } from "./http.ts";
import type { Time } from "./types.ts";

/** A signed-in user of the Last.fm protocol. */
export interface LastfmSession {
  /** Username. */
  name: string;
  /** A player token, the session key of the other methods. */
  key: string;
}

/** A track in the Last.fm protocol. */
export interface LastfmTrack {
  artist: string;
  track: string;
  album?: string;
  albumArtist?: string;
  /** Seconds. */
  duration?: number;
}

/** A play in the Last.fm protocol. */
export interface LastfmScrobble extends LastfmTrack {
  /** When playback started. */
  timestamp: Time;
}

/** Why the server ignored a play: 0 it did not, 1 bad artist, 2 bad track, 3 too old, 4 too new. */
export type LastfmIgnored = 0 | 1 | 2 | 3 | 4;

export interface LastfmResult {
  accepted: number;
  ignored: number;
  /** One for each play, in order. */
  reasons: LastfmIgnored[];
}

interface Outcome {
  ignoredMessage?: { code?: string | number };
}

/**
 * Speaks the Last.fm 2.0 protocol, for programs written for it. New programs are better off with
 * `Client.submitScrobbles` and `Client.oauth`. Every method is a POST, which keeps session keys out
 * of URLs.
 */
export class Lastfm {
  private readonly http: Transport;
  readonly apiKey: string;

  constructor(http: Transport, apiKey: string) {
    this.http = http;
    this.apiKey = apiKey;
  }

  /**
   * Calls any method, such as one of the reads like user.getRecentTracks, and returns the answer as
   * the server sends it: in JSON, numbers are strings and lists are always arrays.
   */
  call<T = unknown>(method: string, params: Params = {}, options?: RequestOptions): Promise<T> {
    return this.http.json("/2.0/", {
      ...options,
      method: "POST",
      form: { ...params, method, api_key: this.apiKey, format: "json" },
    });
  }

  /** A request token. Send the user to its `approvalUrl`, then call `session` once they are done. */
  async token(options?: RequestOptions): Promise<string> {
    return (await this.call<{ token: string }>("auth.getToken", {}, options)).token;
  }

  /** Where the user approves a request token. */
  approvalUrl(token: string): string {
    return this.http.url("/api/auth/", { api_key: this.apiKey, token });
  }

  /** Where a web app sends the user to sign in; the server comes back to callback with a token. */
  webAuthUrl(callback: string): string {
    return this.http.url("/api/auth/", { api_key: this.apiKey, cb: callback });
  }

  /**
   * Trades an approved request token, or the token a web sign-in brought, for a session. The error
   * is `lastfm_14` until the user approves it.
   */
  async session(token: string, options?: RequestOptions): Promise<LastfmSession> {
    return (await this.call<{ session: LastfmSession }>("auth.getSession", { token }, options)).session;
  }

  /** Signs in with a password. */
  async mobileSession(username: string, password: string, options?: RequestOptions): Promise<LastfmSession> {
    return (await this.call<{ session: LastfmSession }>("auth.getMobileSession", { username, password }, options))
      .session;
  }

  /** Shows a track as playing, and returns why the server ignored it, or 0. */
  async updateNowPlaying(sessionKey: string, track: LastfmTrack, options?: RequestOptions): Promise<LastfmIgnored> {
    const answer = await this.call<{ nowplaying: Outcome }>(
      "track.updateNowPlaying",
      { sk: sessionKey, ...trackParams(track, "") },
      options,
    );
    return reason(answer.nowplaying);
  }

  /** Shows nothing as playing. */
  async removeNowPlaying(sessionKey: string, options?: RequestOptions): Promise<void> {
    await this.call("track.removeNowPlaying", { sk: sessionKey }, options);
  }

  /** Submits 1 to 50 plays. */
  async scrobble(sessionKey: string, plays: LastfmScrobble[], options?: RequestOptions): Promise<LastfmResult> {
    const params: Params = { sk: sessionKey };
    plays.forEach((play, i) => {
      const suffix = plays.length > 1 ? `[${i}]` : "";
      Object.assign(params, trackParams(play, suffix), { [`timestamp${suffix}`]: unix(play.timestamp) });
    });
    const { scrobbles } = await this.call<{
      scrobbles: { "@attr": { accepted: string | number; ignored: string | number }; scrobble: Outcome | Outcome[] };
    }>("track.scrobble", params, options);
    // One play may come back as an object, several as an array.
    const outcomes = Array.isArray(scrobbles.scrobble) ? scrobbles.scrobble : [scrobbles.scrobble];
    return {
      accepted: Number(scrobbles["@attr"].accepted),
      ignored: Number(scrobbles["@attr"].ignored),
      reasons: outcomes.map(reason),
    };
  }

  /** Loves a track. */
  async love(sessionKey: string, artist: string, track: string, options?: RequestOptions): Promise<void> {
    await this.call("track.love", { sk: sessionKey, artist, track }, options);
  }

  /** Stops loving a track. */
  async unlove(sessionKey: string, artist: string, track: string, options?: RequestOptions): Promise<void> {
    await this.call("track.unlove", { sk: sessionKey, artist, track }, options);
  }
}

function trackParams(track: LastfmTrack, suffix: string): Params {
  return {
    [`artist${suffix}`]: track.artist,
    [`track${suffix}`]: track.track,
    [`album${suffix}`]: track.album,
    [`albumArtist${suffix}`]: track.albumArtist,
    [`duration${suffix}`]: track.duration === undefined ? undefined : Math.round(track.duration),
  };
}

function reason(outcome: Outcome | undefined): LastfmIgnored {
  return Number(outcome?.ignoredMessage?.code ?? 0) as LastfmIgnored;
}
