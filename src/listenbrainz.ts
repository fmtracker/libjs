import { unix, type RequestOptions, type Transport } from "./http.ts";
import type { Time } from "./types.ts";

/** What a submission holds: one finished play, one track without listened_at, or up to 1000 plays. */
export type ListenType = "single" | "playing_now" | "import";

/** A play in the ListenBrainz protocol. */
export interface Listen {
  listened_at?: Time;
  track_metadata: {
    artist_name: string;
    track_name: string;
    release_name?: string;
    /**
     * The protocol's optional fields. The server reads recording_mbid, duration_ms, duration,
     * duration_played_ms, duration_played and submission_client, and refuses the submission when a
     * duration is not a whole number.
     */
    additional_info?: Record<string, unknown>;
  };
}

/** Whose token the client has. */
export interface TokenValidation {
  code: number;
  message: string;
  valid: boolean;
  /** Absent unless valid. */
  user_name?: string;
}

/**
 * Speaks the ListenBrainz protocol, for programs that already have their plays in that form. New
 * programs are better off with `Client.submitScrobbles`.
 */
export class ListenBrainz {
  private readonly http: Transport;

  constructor(http: Transport) {
    this.http = http;
  }

  /** Submits plays. Unlike `Client.submitScrobbles`, one bad play fails them all. */
  async submitListens(type: ListenType, listens: Listen[], options?: RequestOptions): Promise<void> {
    const payload = listens.map(({ listened_at, ...listen }) =>
      listened_at === undefined ? listen : { listened_at: unix(listened_at), ...listen },
    );
    await this.http.exec("/1/submit-listens", {
      ...options,
      method: "POST",
      scheme: "Token",
      json: { listen_type: type, payload },
    });
  }

  /** Tells whether the client's token may submit plays. A token that may not is no error. */
  validateToken(options?: RequestOptions): Promise<TokenValidation> {
    return this.http.json("/1/validate-token", { ...options, scheme: "Token" });
  }

  /** Shows nothing as playing. */
  async deletePlayingNow(options?: RequestOptions): Promise<void> {
    await this.http.exec("/1/playing-now/delete", { ...options, method: "POST", scheme: "Token" });
  }
}
