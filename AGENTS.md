# Base44 Setup

This is a minimal static project consisting of a single `index.html` served by nginx.

## Running
```
docker compose -f docker-compose.base44.yml up -d
```
The web entry point is served on host port 3000.

## Device-adaptive layer — one paint detail only
`js/device-profile.js` loads before the first paint, reads `hardwareConcurrency`,
`deviceMemory` and `connection` (`effectiveType` 2g/3g, `saveData`), and marks a weak
phone with `fb-lite` on `<html>`. The ONLY thing that changes with the device is the
live glass blur: `css/facebook.css` turns `--fb-glass-blur` off and removes
`backdrop-filter` from every element under `html.fb-lite`.

On a weak phone the media is also asked for smaller, the same standard as the ads
branch: `DeviceProfile.imageWidth` caps a photo at 640px and `videoWidth` caps a clip
at 720px, applied in `fbImageUrl` / `fbVideoUrl` / `fbVideoPoster`
(`js/pages/shared.js`) — including the Drive thumbnail width. A strong device keeps
the full slot width. Reaction clips stay at 160px and reaction faces at 96px in
`js/reactions.js`: they are drawn in a tiny slot, and a big clip there is what makes
a feed crawl on a phone.

Two behaviours key on what is on screen or whether the tab is visible, never on the
device:
- `reactionCardWatched` in `js/posts.js` gives no reaction/rotor turn to a card a
  screen or more away, or in a hidden tab;
- `js/video-visibility.js` plays only a clip that is on screen, and stops non-ad clips
  when the tab is hidden.

Verify a weak phone by re-running `/js/device-profile.js` with the navigator stubbed
(2 GB, 2 cores): `fb-lite` is added, `fbImageUrl(url, 1200)` still asks for 1200 and
`fbVideoUrl(url, 960)` still for 960, and no element keeps a `backdrop-filter`.

## Storage — Google Drive only
Every photo, video and chat file is stored in the owner's connected Google Drive:
`js/upload.js` (`uploadMedia`) hands the file to `js/gdrive.js`, which uploads it in
4 MB chunks with three in flight (`/api/drive/upload/start`, `/chunk`, `/finish`).
The server hands each chunk straight to Drive and answers only once Drive has
committed it, so a 99 MB phone video costs a few MB of server memory and a dropped
connection resumes from the last committed chunk instead of starting over. There is no Cloudinary or R2 path any more — no upload preset,
no bucket keys, and `/config.js` exposes only the Supabase values. Drive must be
connected in Admin > Storage, otherwise an upload fails with "Google Drive is not
connected". Media is served back through `/api/drive/media/<id>`; photos are shown
through Drive's own thumbnail (`sz=w<width>`). Older posts still point at
`res.cloudinary.com` URLs, and `fbImageUrl` / `fbVideoUrl` keep sizing those, but
nothing new is ever uploaded there.

On Vercel a serverless function cannot carry a 99 MB body, so
`/api/drive/upload/start` (`api/drive/upload/start.js`) opens the resumable
session and hands the browser Drive's upload address; `js/gdrive.js`
(`driveSessionUpload`) then sends the file 4 MB at a time to
`/api/drive/upload/chunk`, which passes each chunk on to that session, and
calls `/api/drive/upload/finish` to share it. Google refuses an upload straight
from the page (a browser PUT to its upload address fails at the network level),
so the bytes must pass through the app; that path is one chunk in flight, since
Drive takes them in order. The sandbox server keeps its own proxy protocol
(`/start`, `/chunk`, `/finish`), which the same client uses when `start` answers
with an id instead of an address.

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

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
