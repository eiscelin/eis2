# Base44 Setup

This is a minimal static project consisting of a single `index.html` served by nginx.

## Running
```
docker compose -f docker-compose.base44.yml up -d
```
The web entry point is served on host port 3000.

## One experience on every device — never reintroduce per-device branches
Every phone gets the same layout, effects, animations and video behaviour. There is
no "lite" mode and nothing reads the device: no `deviceMemory`, `hardwareConcurrency`,
`connection.effectiveType`, `saveData`, no `DeviceProfile`, no `fb-lite` /
`fb-perf-*` classes, no adaptive stylesheet or media script. This rule replaces the
earlier device-adaptive request and outranks it in any later work: if a future change
or a merged branch brings those files, classes or checks back, remove them again
instead of keeping them.

Performance comes from work that is invisible and the same everywhere: lazy images
and `async` decoding, Cloudinary `w_`/`q_auto` copies sized to the slot, video
posters with no download until play, and `js/video-visibility.js` stopping clips that
leave the screen.

`sh tools/check-no-device-branches.sh` fails when per-device branching reappears; run
it before merging a branch that touches media, effects or the stylesheets.

## Notes
- No build step, no dependencies, no secrets required.
- `index.html` is bind-mounted into the nginx container, so edits appear on reload (call `reload_preview` after edits since there is no live-reload dev server).
