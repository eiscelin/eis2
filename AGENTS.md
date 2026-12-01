# Base44 Setup

This is a minimal static project consisting of a single `index.html` served by nginx.

## Running
```
docker compose -f docker-compose.base44.yml up -d
```
The web entry point is served on host port 3000.

## Same performance on every device
Nothing reads the phone's specs or connection any more: a cheap Android and a
flagship get the same markup, the same CSS and the same bytes, and that one path is
the fast one. `scripts/perf-guard.py` fails the build if device sniffing, a live
backdrop blur or an autoplaying feed clip comes back.

- **No live backdrop blur.** `--fb-glass-blur`, `--fb-blur-chip` and
  `--fb-blur-pill` are `none` in `css/facebook.css`, so a cheap GPU is never asked
  to re-blur a pane while the feed scrolls or a video plays. The panes keep their
  fill, edges and glints.
- **Media at the slot's size.** `fbImageUrl` / `fbVideoUrl` / `fbVideoPoster`
  (`js/pages/shared.js`) ask for what the card shows and never wider than a phone
  column (960px photo, 720px clip), including the Drive thumbnail width. Reaction
  clips stay at 160px and faces at 96px (`js/reactions.js`) — a big clip in a tiny
  slot is what makes a feed crawl.
- **Playback.** A posted clip is `preload="none"` with a poster, and
  `js/video-visibility.js` warms its head one screen before the member reaches it,
  so the tap starts playing at once on any phone. It plays only a clip that is on
  screen and stops non-ad clips when the tab is hidden.
- `reactionCardWatched` in `js/posts.js` gives no reaction/rotor turn to a card a
  screen or more away, or in a hidden tab.

Verify on a phone viewport: a posted clip starts on the first tap without a
spinner, `video.preload` becomes `auto` before the tap, and every element in the
feed reports a computed `backdrop-filter` of `none`.

## Storage — Google Drive only
Every photo, video and chat file is stored in the owner's connected Google Drive:
`js/upload.js` (`uploadMedia`) hands the file to `js/gdrive.js`, which offers it to
Drive two ways and takes the first that answers.

- **Straight into Drive.** A file over 4 MB asks the app to open a resumable
  session (`POST /api/drive/session`) and then PUTs the bytes from the browser into
  Google itself, so they cross the network once; `POST /api/drive/finish` shares
  the finished file and answers where to show it. The session carries the
  browser's own `Origin` (`drive_start_upload` in `server.py`,
  `createUploadSession` in `lib/drive.js`), which is what makes Google accept
  that PUT.
- **Through the app, 4 MB chunks with three in flight.** When the browser cannot
  reach Drive itself, the same file goes to `/api/drive/upload/start`, `/chunk`
  and `/finish`. The server hands each chunk straight to Drive and answers only
  once Drive has committed it, so a 99 MB phone video costs a few MB of server
  memory and a dropped connection resumes from the last committed chunk instead of
  starting over. On Vercel that path is one chunk in flight, since a serverless
  function cannot take a 99 MB body and Drive takes the chunks in order; the
  sandbox server keeps its own proxy protocol (`/start`, `/chunk`, `/finish`),
  which the same client uses when `start` answers with an id instead of an
  address.

There is no Cloudinary or R2 path any more — no upload preset, no bucket keys, and
`/config.js` exposes only the Supabase values. Drive must be connected in Admin >
Storage, otherwise an upload fails with "Google Drive is not connected". Photos are
shown through Drive's own thumbnail (`sz=w<width>`), and a clip plays from Google's
own download address (`fbDriveVideoUrl`), so the app carries none of a video's
bytes; `/api/drive/media/<id>` is the fallback that `js/video-visibility.js`
switches to when a player refuses that address. Older posts still point at
`res.cloudinary.com` URLs, and `fbImageUrl` / `fbVideoUrl` keep sizing those, but
nothing new is ever uploaded there.

### Preview uploads go to the live site
The preview server has no Drive of its own — Google only accepts the callback of the
address the account was connected on. When `DRIVE_UPSTREAM` names that address (the
live deployment, `https://meday2026.vercel.app`), `server.py` hands every
`/api/drive/...` call to it: the browser still uploads to the preview origin, so no
cross-origin upload is involved, and the server relays the 4 MB chunks on. A clip
stored by the live site plays back through the preview the same way. Sign-in also
hops to that address, so connecting there shows up in the preview. Unset,
`server.py` uses its own connection exactly as before.

### Drive sign-in callback
The callback is `<origin>/oauth/google/callback`. On a host that changes per
release (Vercel preview URLs) set `PUBLIC_APP_URL` to the one fixed address, e.g.
`https://meday.vercel.app`: that exact callback is then the only one to register
in Google Cloud Console, and it stops changing. Unset, the address the browser
used is the callback — what the Base44 preview needs, so the preview keeps its
own callback. Sign-in first hops to the fixed address, so the browser arrives at
the callback with the state cookie that proves it started there.
Vercel also needs `SUPABASE_SERVICE_ROLE_KEY`, or the connection cannot be saved.

## The Vercel functions in `api/`
Vercel builds one function per file in `api/` and traces what each entry imports,
so the shared Google Drive code lives in `lib/drive.js` — outside `api/` — and
every function imports it with a relative path that keeps the `.js` extension.
A helper that does not parse takes every endpoint that imports it down with a
bare `FUNCTION_INVOCATION_FAILED` (config.js keeps working, which makes it look
like an environment problem), so check the helper before deploying a change to
it: `node --input-type=module -e "import('./lib/drive.js')"`. Add a new endpoint
as an ESM file in `api/`, never a helper — helpers belong in `lib/`.

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
