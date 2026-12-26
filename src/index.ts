/**
 * A client for femme, fmtracker's API: scrobbling, statistics, discovery and cover art.
 *
 * ```ts
 * import { Client, FmtrackerError } from "@fmtracker/libjs";
 *
 * const client = new Client("https://fm.example.com", { token });
 * try {
 *   const profile = await client.profile("alice");
 * } catch (error) {
 *   if (error instanceof FmtrackerError && error.is("not_found")) {
 *     // no such user, or a private one
 *   }
 * }
 * ```
 *
 * @module
 */

export { Client, type ClientOptions, type HistoryOptions, type Page } from "./client.ts";
export {
  FmtrackerError,
  type ApiErrorCode,
  type ErrorCode,
  type LastfmErrorCode,
  type OAuthErrorCode,
} from "./errors.ts";
export type { Params, RequestOptions } from "./http.ts";
export {
  Lastfm,
  type LastfmIgnored,
  type LastfmResult,
  type LastfmScrobble,
  type LastfmSession,
  type LastfmTrack,
} from "./lastfm.ts";
export { ListenBrainz, type Listen, type ListenType, type TokenValidation } from "./listenbrainz.ts";
export { newAuthCodeFlow, OAuth, type AppToken, type AuthCodeFlow, type DeviceAuth } from "./oauth.ts";
export type * from "./types.ts";
