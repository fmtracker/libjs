import { FmtrackerError } from "./errors.ts";
import type { Params, RequestOptions, Transport } from "./http.ts";
import type { Scope } from "./types.ts";

/** Lets an app act for a user until either revokes it. */
export interface AppToken {
  /** Works as the client's token, as Token for ListenBrainz and as a Last.fm session key. */
  access_token: string;
  token_type: string;
  /** Scopes separated by spaces. */
  scope: string;
}

/**
 * One sign-in through the browser. Keep it where the browser cannot read it, such as a server-side
 * session, until the user comes back.
 */
export interface AuthCodeFlow {
  redirectUri: string;
  scopes: Scope[];
  /** Ties the callback to this sign-in. */
  state: string;
  /** The PKCE code verifier; a secret. */
  verifier: string;
}

/** One sign-in on another device. Show the user the code and the address, then call `waitDevice`. */
export interface DeviceAuth {
  /** A secret. */
  device_code: string;
  user_code: string;
  verification_uri: string;
  /** Has the code in it, for a link or QR code. */
  verification_uri_complete: string;
  /** Seconds. */
  expires_in: number;
  /** Seconds between polls. */
  interval: number;
}

const deviceGrant = "urn:ietf:params:oauth:grant-type:device_code";

// Both the default interval between polls and what slow_down adds to it, in seconds (RFC 8628).
const pollStep = 5;

/** Prepares a sign-in through the browser that returns to redirectUri, one the app has registered. */
export function newAuthCodeFlow(redirectUri: string, ...scopes: Scope[]): AuthCodeFlow {
  return { redirectUri, scopes, state: randomText(), verifier: randomText() };
}

/**
 * Gets tokens for one app. Web and desktop apps use the authorization code flow, starting with
 * `newAuthCodeFlow`; programs without a browser use the device flow, starting with `startDevice`.
 */
export class OAuth {
  private readonly http: Transport;
  readonly clientId: string;

  constructor(http: Transport, clientId: string) {
    this.http = http;
    this.clientId = clientId;
  }

  /** Where to send the user's browser. */
  async authCodeUrl(flow: AuthCodeFlow): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(flow.verifier));
    return this.http.url("/oauth/authorize", {
      response_type: "code",
      client_id: this.clientId,
      redirect_uri: flow.redirectUri,
      code_challenge: base64url(new Uint8Array(digest)),
      code_challenge_method: "S256",
      state: flow.state,
      scope: flow.scopes.join(" "),
    });
  }

  /**
   * Finishes a sign-in with the query the browser brought to the redirect URI: the whole URL, its
   * search part or its parameters. The error is `access_denied` when the user refused.
   */
  exchange(flow: AuthCodeFlow, callback: URL | URLSearchParams | string, options?: RequestOptions): Promise<AppToken> {
    const query = callbackQuery(callback);
    if (!flow.state || query.get("state") !== flow.state) {
      return Promise.reject(new Error("fmtracker: the callback's state is not from this sign-in"));
    }
    const error = query.get("error");
    if (error) return Promise.reject(new FmtrackerError(400, error, query.get("error_description") ?? ""));
    return this.token(
      {
        grant_type: "authorization_code",
        code: query.get("code"),
        redirect_uri: flow.redirectUri,
        code_verifier: flow.verifier,
      },
      options,
    );
  }

  /** Begins a sign-in on another device. */
  startDevice(scopes: Scope[] = [], options?: RequestOptions): Promise<DeviceAuth> {
    return this.http.json("/oauth/device_authorization", {
      ...options,
      method: "POST",
      form: { client_id: this.clientId, scope: scopes.join(" ") },
    });
  }

  /**
   * Polls until the user answers, and returns the token. The error is `access_denied` when the user
   * refused and `expired_token` when they took too long. After any other error, such as a lost
   * connection, it can be called again to go on waiting.
   */
  async waitDevice(device: DeviceAuth, options: RequestOptions = {}): Promise<AppToken> {
    let interval = device.interval || pollStep;
    for (;;) {
      await sleep(interval * 1000, options.signal);
      try {
        return await this.token({ grant_type: deviceGrant, device_code: device.device_code }, options);
      } catch (error) {
        if (!(error instanceof FmtrackerError)) throw error;
        if (error.code === "slow_down") interval += pollStep;
        else if (error.code !== "authorization_pending") throw error;
      }
    }
  }

  /** Ends an app token. One that does not exist is no error. */
  async revoke(token: string, options?: RequestOptions): Promise<void> {
    await this.http.exec("/oauth/revoke", { ...options, method: "POST", form: { token } });
  }

  private token(form: Params, options?: RequestOptions): Promise<AppToken> {
    return this.http.json("/oauth/token", { ...options, method: "POST", form: { ...form, client_id: this.clientId } });
  }
}

function callbackQuery(callback: URL | URLSearchParams | string): URLSearchParams {
  if (callback instanceof URLSearchParams) return callback;
  if (callback instanceof URL) return callback.searchParams;
  if (/^[a-z][a-z0-9+.-]*:/i.test(callback)) return new URL(callback).searchParams;
  return new URLSearchParams(callback);
}

/** 256 random bits as 43 characters, the least a code verifier may have. */
function randomText(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const done = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", done);
      resolve();
    }, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
