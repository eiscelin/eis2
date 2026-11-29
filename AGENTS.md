# Base44 Setup

This is a minimal static project consisting of a single `index.html` served by nginx.

## Running
```
docker compose -f docker-compose.base44.yml up -d
```
The web entry point is served on host port 3000.

## Performance — the same on every device
Nothing branches on the device's hardware, memory or connection: `deviceMemory`,
`hardwareConcurrency`, `saveData` and `effectiveType` are never read, so a cheap
Android gets the same feed, the same glass blur, the same photos and the same video
handling as a flagship. `fbImageUrl` / `fbVideoUrl` / `fbVideoPoster` in
`js/pages/shared.js` size each photo and clip to the slot it fills; a slot narrower
than 700px asks for 960px photos and 720px clips because that is all the column can
show, not because of the device.

Two behaviours key on what is on screen or whether the tab is visible, never on the
device:
- `reactionCardWatched` in `js/posts.js` gives no reaction/rotor turn to a card a
  screen or more away, or in a hidden tab;
- `js/video-visibility.js` plays only a clip that is on screen, and stops non-ad clips
  when the tab is hidden.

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
