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
`js/upload.js` (`uploadMedia`) hands the file to `js/gdrive.js`, which asks
`/api/drive/session` for a resumable session, sends the file to `/api/drive/chunk` in
4 MB pieces, and then calls `/api/drive/finish` to share the new file and get the
address the app stores. The pieces are what make a 100 MB clip work: a single request
body stops at 4.5 MB on Vercel (the old `/api/drive/upload` path, which failed with a
413 past that), and Google's upload endpoint refuses the browser's preflight, so the
bytes cannot go straight from the page either. `/api/drive/upload` stays for one-shot
small uploads.
`api/*.js` is the Vercel deployment and `server.py` the sandbox server — both expose
the same three routes, so a change there must be made in both. There is no Cloudinary
or R2 path any more — no upload preset, no bucket keys, and `/config.js` exposes only
the Supabase values. Drive must be connected in Admin > Storage, otherwise an upload
fails with "Google Drive is not connected"; without that connection the upload path
cannot be exercised in the sandbox at all. Photos are shown through Drive's own thumbnail (`sz=w<width>`). A clip is played
straight from Google (`fbDrivePlayUrl`, Drive's download address, which answers the
browser's Range requests itself) — streaming it through `/api/drive/media/<id>` cut
the file off at the serverless time limit, so a post sat loading forever. That route
stays as the fallback: a video whose Google address errors is swapped to it by the
`error` listener in `js/pages/shared.js`. Older posts still point at
`res.cloudinary.com` URLs, and `fbImageUrl` / `fbVideoUrl` keep sizing those, but
nothing new is ever uploaded there.

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
