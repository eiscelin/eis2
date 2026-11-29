# Base44 Setup

This is a minimal static project consisting of a single `index.html` served by nginx.

## Running
```
docker compose -f docker-compose.base44.yml up -d
```
The web entry point is served on host port 3000.

## Device-adaptive effects
`js/device-profile.js` puts `fb-perf-low` / `fb-perf-mid` / `fb-perf-high` on `<html>`
from device memory, CPU threads, the connection and the app's own frame timing.
`css/device-adaptive.css` (loaded last) and `js/media-adaptive.js` read that class only,
so blur, reaction motion and clip playback adapt for every page, card and video added
later without per-page code. Keep new heavy effects behind those classes instead of
removing them; `?perf=low|mid|high` pins a step for testing.

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
