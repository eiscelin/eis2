# Base44 Setup

This is a minimal static project consisting of a single `index.html` served by nginx.

## Running
```
docker compose -f docker-compose.base44.yml up -d
```
The web entry point is served on host port 3000.

## Same app on every device
Nothing is turned down or switched off because of what a device reports about itself:
no `hardwareConcurrency`, `deviceMemory`, `connection` or `saveData` reading, no
`fb-lite` class, and no smaller photo or clip on a cheap phone. The glass blur, the
picture and clip sizes (`fbImageUrl` / `fbVideoUrl` / `fbVideoPoster` in
`js/pages/shared.js`) and every behaviour are identical on a budget Android and on a
desktop. `scripts/perf-guard.py` fails the build if such a probe comes back.

Speed comes from the work the app does, on every device:
- `reactionCardWatched` in `js/posts.js` gives no reaction/rotor turn to a card a
  screen or more away, or in a hidden tab;
- `js/video-visibility.js` plays only a clip that is on screen, and stops non-ad clips
  when the tab is hidden;
- a clip plays from Google's own address and a card shows a poster, so nothing is
  downloaded just to look at a card;
- reaction clips stay at 160px and reaction faces at 96px in `js/reactions.js`: that
  is the size of the tiny slot, not of the device.

Media is sized by the slot it fills, never by the device: `fbImageUrl` / `fbVideoUrl`
hand back the width the caller asks for, and a phone's narrow column gets the 960px
photo / 720px clip only because that is all the column shows.

Verify by loading the app with the navigator stubbed (2 GB, 2 cores, `effectiveType`
`2g`) in the preview browser: no `fb-lite` class appears on `<html>`,
`fbImageUrl(url, 1200)` still asks for 1200, `fbVideoUrl(url, 960)` still asks for
960, and the glass elements keep their `backdrop-filter`.

## Storage — Google Drive, Cloudinary only as a fallback
`js/upload.js` (`uploadMedia`) is the one entry point: every photo, video and
file goes to the owner's connected Google Drive first (`js/gdrive.js`, which
posts it to `/api/drive/upload`). Only when Drive is not connected or refuses the
file does `js/cloudinary.js` upload it with the unsigned preset (primary, then
the backup account) exposed by `/config.js`. There is no R2 path — no bucket
keys.

Playback is what makes a stored clip start at once: the app stores
`/api/drive/media/<id>`, and `fbVideoUrl` turns that into Google's own download
address (`drive.usercontent.google.com/download?id=<id>&export=download&confirm=t`),
so the browser's Range requests go straight to Google instead of every byte
streaming through the app server. Google only answers that address for a file
shared by link; when it refuses one, the capture-phase `error` listener in
`js/pages/shared.js` swaps the same player to `/api/drive/media/<id>`, which
streams the file with the owner's account. Photos are shown through Drive's own
thumbnail (`sz=w<width>`). The preview browser in this sandbox cannot reach any
google.com host, so there every clip takes the fallback; check the direct path on
the deployed site. A clip's card picture is asked for at most 440px wide
(`lh3.googleusercontent.com/d/<id>=w440`): Google's preview of a video is only
about that wide, and asking for 720 hands back the 660 KB full-size still
instead of a 60 KB one.

A hosted serverless function refuses a request body over 4.5 MB, so a file over
4 MB never travels through the API: `js/gdrive.js` opens a Drive upload session
(`POST /api/drive/session`), sends the bytes from the browser straight into
Drive, then asks `POST /api/drive/finish` to share the file and return the
address the app shows. Both routes live in `api/drive/` for the Vercel
deployment and in `server.py` for a plain host; photos and small files keep the
single `/api/drive/upload` request. Older posts still point at
`res.cloudinary.com` URLs, and `fbImageUrl` / `fbVideoUrl` keep sizing those;
new files land there only when the Drive upload fallback in `js/cloudinary.js`
takes over.

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
