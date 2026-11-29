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

Everything else is identical on a cheap Android and a flagship — same features, same
photos, same clips, same animations, same feed. In particular nothing branches on the
device for media: `fbImageUrl` / `fbVideoUrl` / `fbVideoPoster` in
`js/pages/shared.js` size a photo or clip to the slot it fills (960px photos / 720px
clips only in a column narrower than 700px, because that is all the column can show),
never to the device. Do not add device-based caps or feature switches; if a heavy
effect needs one, make the effect cheaper instead.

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
`js/upload.js` (`uploadMedia`) hands the file to `js/gdrive.js`, which posts it to
`/api/drive/upload`. There is no Cloudinary or R2 path any more — no upload preset,
no bucket keys, and `/config.js` exposes only the Supabase values. Drive must be
connected in Admin > Storage, otherwise an upload fails with "Google Drive is not
connected". Media is served back through `/api/drive/media/<id>`; photos are shown
through Drive's own thumbnail (`sz=w<width>`). Older posts still point at
`res.cloudinary.com` URLs, and `fbImageUrl` / `fbVideoUrl` keep sizing those, but
nothing new is ever uploaded there.

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
