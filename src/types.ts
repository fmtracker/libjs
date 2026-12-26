// Shapes of the API. Responses keep the names and units the server sends: snake_case fields, times
// in Unix seconds and durations in milliseconds, so the OpenAPI document describes them too.

/** Unix seconds. */
export type Timestamp = number;

/** A time to send: Unix seconds or a Date, which loses fractions of a second. */
export type Time = number | Date;

/** Image bytes to upload. A Blob sends its own type; bytes are recognized as JPEG, PNG or WebP. */
export type ImageData = Blob | ArrayBuffer | Uint8Array;

// Accounts

export interface User {
  username: string;
  display_name: string | null;
  /** Path of the image on the server; see `Client.url`. */
  avatar: string | null;
  /** Path of the image on the server; see `Client.url`. */
  banner: string | null;
  is_private: boolean;
  created_at: Timestamp;
}

/** What `Client.updateMe` changes; only what is set. */
export interface UserChanges {
  is_private?: boolean;
  /** 2 to 32 letters, digits, _ or -. It can change 5 times a day. */
  username?: string;
  /** Up to 50 characters; empty for none. */
  display_name?: string;
  /** Up to 10000 characters, kept as typed; empty for none. */
  about?: string;
}

/** A signed-in user. Its token may do everything the user may. */
export interface Session {
  token: string;
  user: User;
}

export type TokenKind = "api" | "lastfm";

/** A player's token, which submits plays and reads public data. */
export interface Token {
  id: number;
  kind: TokenKind;
  /** Null for Last.fm tokens. */
  name: string | null;
  created_at: Timestamp;
}

/** A new token with its secret, which the server never shows again. */
export interface CreatedToken extends Token {
  token: string;
}

/** Someone as other users see them in lists. */
export interface Person {
  username: string;
  display_name: string | null;
  /** Path of the image on the server; see `Client.url`. */
  avatar: string | null;
}

export interface FoundUser extends Person {
  created_at: Timestamp;
}

export interface Listener extends Person {
  plays: number;
}

export interface Shout {
  id: number;
  author: Person;
  /** Plain text, with its line breaks. */
  body: string;
  created_at: Timestamp;
}

export interface ShoutPage {
  items: Shout[];
  /** `before` of the next page, or null on the last one. */
  next: number | null;
}

// Scrobbles

/** A play to submit. */
export interface Submission {
  artist: string;
  title: string;
  album?: string;
  album_artist?: string;
  /** MusicBrainz recording ID. */
  recording_mbid?: string;
  /** When playback started. */
  listened_at: Time;
  /** Length of the track. */
  duration_ms?: number;
  /** How much of it was heard. */
  played_ms?: number;
  /** Name of the player. */
  client?: string;
  /**
   * A JPEG, PNG or WebP image of at most 1 MB, in base64 or as bytes, shown on the user's own plays
   * of the track. A request holds at most 2 MB.
   */
  cover?: string | Uint8Array;
}

/** A track that is playing. */
export interface NowPlayingSubmission {
  artist: string;
  title: string;
  album?: string;
  album_artist?: string;
  recording_mbid?: string;
  duration_ms?: number;
  client?: string;
  /** As in `Submission`. One that cannot be used is ignored. */
  cover?: string | Uint8Array;
}

/** What became of one submission. All but the first two mean it was ignored. */
export type SubmissionResult =
  | "accepted"
  | "duplicate"
  | "too_short"
  | "bad_artist"
  | "bad_track"
  | "too_old"
  | "too_new";

export interface BatchResult {
  accepted: number;
  duplicates: number;
  ignored: number;
  /** One for each submission, in order. */
  results: SubmissionResult[];
  /** Covers that were no usable image, did not fit, or came after the first 50. */
  covers_refused: number;
}

/** The protocol a play came in through. */
export type Source = "native" | "listenbrainz" | "lastfm" | "import";

/** Selects plays for `Client.deleteScrobbles`. Plays must match every filter set. */
export interface ScrobbleFilter {
  /** Up to 1000 play IDs. */
  ids?: number[];
  artist?: number;
  album?: number;
  track?: number;
  /** Inclusive. */
  from?: Time;
  /** Exclusive. */
  to?: Time;
  /** `import` undoes every import. */
  source?: Source;
}

/** New names for one play. Fields left out stay; an empty album takes it off its album. */
export interface PlayChanges {
  artist?: string;
  title?: string;
  album?: string;
  album_artist?: string;
}

/** An artist or genre. */
export interface Named {
  id: number;
  name: string;
}

/** An album or track. */
export interface Titled {
  id: number;
  title: string;
}

/** A recorded play. */
export interface Scrobble {
  id: number;
  listened_at: Timestamp;
  artist: Named;
  track: Titled & { loved: boolean };
  album: Titled | null;
  client: string | null;
  source: Source;
  /** Path of the image this user supplied for the track. */
  cover: string | null;
}

/** A page of plays, newest first. */
export interface History {
  scrobbles: Scrobble[];
  /** `before` of the next page, or null on the last one. */
  next: string | null;
}

export interface NowPlaying {
  artist: Named;
  track: Titled;
  album: Titled | null;
  client: string | null;
  started_at: Timestamp;
  cover: string | null;
}

// Statistics

export interface Totals {
  plays: number;
  listening_ms: number;
  /** Plays that `listening_ms` leaves out, for want of a duration. */
  unknown_duration_plays: number;
}

export interface Profile extends Totals {
  username: string;
  display_name: string | null;
  avatar: string | null;
  banner: string | null;
  /** Markdown and HTML exactly as the user typed it. Sanitize it before showing it as HTML. */
  about: string | null;
  created_at: Timestamp;
  now_playing: NowPlaying | null;
}

export interface Summary extends Totals {
  artists: number;
  albums: number;
  tracks: number;
  first_at: Timestamp | null;
  last_at: Timestamp | null;
  longest_streak_days: number;
  current_streak_days: number;
}

/** Limits statistics to a span of time. Nothing set is all time, in UTC. */
export interface TimeRange {
  /** Inclusive. */
  from?: Time;
  /** Exclusive. */
  to?: Time;
  /** IANA name, such as "Europe/Madrid", that decides when days start. */
  tz?: string;
}

/**
 * How `Client.activity` groups plays. Buckets are "2026-12-24" by day, the Monday by week,
 * "2026-12" by month, 0 to 23 by hour of day and 1, Monday, to 7 by weekday.
 */
export type BucketKind = "day" | "week" | "month" | "hour_of_day" | "weekday";

export interface Bucket extends Totals {
  bucket: string | number;
}

export type TopKind = "artists" | "albums" | "tracks" | "genres" | "countries" | "years";

export interface TopItem extends Totals {
  /** The year itself for years, and absent for countries. */
  id?: number;
  name: string;
  /** Only for albums and tracks. */
  artist?: string;
}

export type ChartKind = "artists" | "albums" | "tracks";

export interface ChartItem {
  id: number;
  name: string;
  /** Absent for artists. */
  artist?: string;
  plays: number;
  listeners: number;
}

export interface Similarity {
  username: string;
  /** 0 to 100, or null while either user has under 20 plays. */
  shared_taste: number | null;
}

// Catalog

export interface GenreVotes {
  id: number;
  name: string;
  votes: number;
}

/** The caller's own history with an item, or null without a token that may read it. */
export type You = {
  plays: number;
  first_at: Timestamp | null;
  last_at: Timestamp | null;
  loved: boolean;
} | null;

export interface Artist {
  id: number;
  name: string;
  mbid: string | null;
  country: string | null;
  genres: GenreVotes[];
  plays: number;
  listeners: number;
  you: You;
}

export interface Album {
  id: number;
  title: string;
  artist: Named;
  /** MusicBrainz release group ID. */
  mbid: string | null;
  release_year: number | null;
  genres: GenreVotes[];
  plays: number;
  listeners: number;
  you: You;
}

export interface Track {
  id: number;
  title: string;
  artist: Named;
  /** MusicBrainz recording ID. */
  mbid: string | null;
  duration_ms: number | null;
  release_year: number | null;
  genres: GenreVotes[];
  plays: number;
  listeners: number;
  you: You;
}

export interface ItemPlays {
  id: number;
  name: string;
  plays: number;
  listeners: number;
}

export interface AlbumTrack {
  id: number;
  title: string;
  artist: Named;
  duration_ms: number | null;
  plays: number;
  listeners: number;
}

export interface Genre {
  id: number;
  name: string;
  top_artists: (Named & { plays: number })[];
  /** Score goes up to 1, the most alike. */
  related: (Named & { score: number })[];
}

export interface SearchHit {
  id: number;
  name: string;
  /** For albums and tracks. */
  artist?: Named;
  mbid?: string;
}

/** Only the kinds asked for are there. */
export interface SearchResults {
  artists?: SearchHit[];
  albums?: SearchHit[];
  tracks?: SearchHit[];
}

export type ArtSize = "small" | "medium" | "large";

/** An image. */
export interface Art {
  /** image/jpeg, image/png, image/webp or, for a placeholder, image/svg+xml. */
  contentType: string;
  data: Uint8Array;
  /**
   * Whether the server drew a placeholder. It does when it finds no image, but also when its sources
   * do not answer, so a later request may get a real one.
   */
  isPlaceholder: boolean;
}

// Loves and corrections

export type LoveKind = "artists" | "albums" | "tracks";

export interface Love {
  id: number;
  name: string;
  /** Null for an artist. */
  artist: string | null;
  loved_at: Timestamp;
}

export interface LovePage {
  items: Love[];
  /** `before` of the next page, or null on the last one. */
  next: string | null;
}

export interface CorrectionName {
  artist: string;
  /** Of the album or track; absent for an artist. */
  title?: string;
}

export interface CorrectionRequest {
  kind: LoveKind;
  from: CorrectionName;
  to: CorrectionName;
}

export interface Correction extends CorrectionRequest {
  id: number;
}

export interface Import {
  id: number;
  created_at: Timestamp;
  /** Null while the worker is not done. */
  finished_at: Timestamp | null;
  /** Entries in the file. */
  total: number;
  accepted: number;
  /** Plays that were there already. */
  duplicates: number;
  /** Entries that cannot be used, such as podcasts and plays under 30 seconds. */
  ignored: number;
}

// Discovery

export interface Neighbour extends Person {
  /** 0 to 100. */
  shared_taste: number;
  shared_artists: string[];
  shared_genres: string[];
}

export type RecommendationKind = "artists" | "tracks";

export interface Recommendation {
  item: { id: number; name: string; artist?: string };
  score: number;
  because_genres: string[];
}

export interface Recommendations {
  status: "ready" | "not_enough_data";
  items: Recommendation[];
}

// Apps and OAuth

/** Something an app may do for a user. None of them reaches account management. */
export type Scope = "scrobble" | "read:private";

/** A third-party app as its developer sees it. */
export interface App {
  id: number;
  /** Public; also the API key for `ClientOptions.apiKey`. */
  client_id: string;
  name: string;
  redirect_uris: string[];
  created_at: Timestamp;
}

export interface AppInfo {
  name: string;
  /** Username of its developer. */
  owner: string;
}

/** What an app asks of a user on the consent page, which gets these as query parameters. */
export interface AuthorizationRequest {
  client_id: string;
  redirect_uri: string;
  /** Scopes separated by spaces. */
  scope?: string;
  state?: string;
  code_challenge: string;
}

/** The app behind a device flow's user code. */
export interface DeviceRequest extends AppInfo {
  /** Scopes separated by spaces. */
  scope: string;
}

/** An app the user has approved. */
export interface Authorization extends AppInfo {
  client_id: string;
  /** Scopes separated by spaces. */
  scope: string;
  created_at: Timestamp;
}
