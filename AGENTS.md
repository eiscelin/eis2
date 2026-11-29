# Base44 Setup

This is a minimal static project consisting of a single `index.html` served by nginx.

## Running
```
docker compose -f docker-compose.base44.yml up -d
```
The web entry point is served on host port 3000.

## Same experience on every device
Every phone gets the same layout, effects and animations — no device reports a
"lite" mode any more. Performance comes from work that is invisible to the member
and the same everywhere: lazy images and `async` decoding, video posters with no
download until play, and `js/video-visibility.js` stopping clips that leave the
screen. `js/device-profile.js` now only caps the requested image/video width on
small phones; keep new effects out of any per-device branch.

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
