# Base44 Setup

This is a minimal static project consisting of a single `index.html` served by nginx.

## Running
```
docker compose -f docker-compose.base44.yml up -d
```
The web entry point is served on host port 3000.

## Device-adaptive layer (keep it, do not strip it)
`js/device-profile.js` loads before the first paint, reads `hardwareConcurrency`,
`deviceMemory` and `connection` (`effectiveType` 2g/3g, `saveData`), and marks a weak
phone with `fb-lite` on `<html>`. On a weak phone the app:

- drops every live glass blur — `css/facebook.css` turns `--fb-glass-blur` off and
  removes `backdrop-filter` from all elements under `html.fb-lite`;
- asks Cloudinary for 640px photos and 720px clips (instead of 1200/960) through
  `DeviceProfile.imageWidth` / `videoWidth` in `js/pages/shared.js`;
- gives no reaction/rotor turn to a card a screen or more away, or in a hidden tab
  (`reactionCardWatched` in `js/posts.js`);
- stops every non-ad clip when the tab is hidden (`js/video-visibility.js`).

`js/device-profile.js` also exposes `lite`, `slowNet`, `memory` and `cores`; a new
heavy effect should read the profile instead of branching on the device itself.
Verify a weak phone by re-running `/js/device-profile.js` with the navigator stubbed
(2 GB, 2 cores): `imageWidth(1200)` → 640, `videoWidth(960)` → 720, and no element
keeps a `backdrop-filter`.

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
