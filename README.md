# libjs

JavaScript and TypeScript client for [femme](https://github.com/fmtracker/femme), fmtracker's API. It
has no dependencies and uses only what every runtime has: `fetch`, `URL`, `ReadableStream` and Web
Crypto. It runs in Node 22 and later, Deno, Bun, browsers and edge workers.

```sh
npm install @fmtracker/libjs
```

```ts
import { Client } from "@fmtracker/libjs";

const client = new Client("https://fm.example.com", { token });
```

- `client.withToken(token)` returns a copy for another user, so a program that serves many accounts
  can make one per call.
- `apiKey`, an app's client ID, raises the rate limit of reads made without a token.
- Requests time out after 30 seconds unless `timeout` says otherwise. Every call takes a `signal`
  as its last argument.
- `fetch` replaces the global one, for tests or a runtime without it.
- The client never retries, and treats redirects as errors.

Responses keep the names and units of the API: snake_case fields, times in Unix seconds and
durations in milliseconds, as in [`openapi.yaml`](test/openapi.yaml). Times you send may be a `Date`
or Unix seconds.

## Usage

Submit a play:

```ts
const result = await client.submitScrobbles([
  { artist: "Portishead", title: "Roads", listened_at: new Date() },
]);
```

Go through a user's history, which is fetched page by page as needed:

```ts
for await (const scrobble of client.scrobbles("alice")) {
  console.log(scrobble.artist.name, scrobble.track.title);
}
```

Follow what someone is listening to, live:

```ts
for await (const now of client.watchNowPlaying("alice")) {
  show(now); // null when nothing plays
}
```

Unlike a browser's `EventSource`, this sends the token, so it works for private profiles too.

Sign users in to your app, on a device without a browser:

```ts
const oauth = client.oauth(clientId);
const device = await oauth.startDevice(["scrobble"]);
// show device.verification_uri and device.user_code
const { access_token } = await oauth.waitDevice(device);
```

or through the browser:

```ts
import { newAuthCodeFlow } from "@fmtracker/libjs";

const flow = newAuthCodeFlow("https://app.example.com/callback", "scrobble");
// keep flow where the browser cannot read it, and send the user to:
const url = await oauth.authCodeUrl(flow);
// when they come back:
const token = await oauth.exchange(flow, callbackUrl);
```

Images such as avatars and covers come as paths. `client.url(path)` makes them addresses for an
`<img>`, and `client.image(path)` downloads them. `client.albumArtUrl(id)` and
`client.artistArtUrl(id)` give the addresses of art.

`client.listenbrainz()` and `client.lastfm(apiKey)` speak those protocols, for programs that already
do.

## Errors

Every failed response is a `FmtrackerError` with the status, the server's code and message, and how
many seconds to wait when the server says so. Network failures and aborts are the runtime's own
errors.

```ts
import { FmtrackerError } from "@fmtracker/libjs";

try {
  await client.profile("alice");
} catch (error) {
  if (error instanceof FmtrackerError && error.is("not_found")) {
    // no such user, or a private one
  } else if (error instanceof FmtrackerError && error.retryAfter > 0) {
    // wait error.retryAfter seconds
  } else {
    throw error;
  }
}
```

`error.is` also matches codes of the other protocols that mean the same: their rate limits are
`rate_limited`, and their server failures `internal`.

## Development

```sh
npm install
npm run check   # types
npm test        # node --test
npm run build   # dist/
```

Tests run in GitHub Actions on Node, Deno and Bun, in two layers:

- `test/*.test.ts`: the client against made-up responses.
- `test/contract.test.ts`: the client against a copy of femme's
  [`openapi.yaml`](https://github.com/fmtracker/femme/blob/main/openapi/openapi.yaml). It fails when
  the document has an operation, parameter or property that the client does not send, or when a
  request does not match the document.

To follow a change in femme's API, update `FEMME_COMMIT` in [`ci.yml`](.github/workflows/ci.yml) and
the copy of `openapi.yaml`, and make the tests pass again.

## License

[MIT](LICENSE)
