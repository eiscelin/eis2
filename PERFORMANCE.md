# Performance rules

The app has to stay smooth on a cheap Android phone while a video plays — not
just on the machine it was built on. These rules are what keeps it that way, and
they are checked automatically so a future merged branch cannot undo them.

Run the check before pushing:

```
python3 scripts/perf-guard.py
```

`.github/workflows/perf-guard.yml` runs the same script on every pull request and
every push to `main`, and fails the build when a rule breaks.

## The rules

1. **The app never reads the device.** Nothing branches on `deviceMemory`,
   `hardwareConcurrency` or the connection: a cheap Android gets the same markup,
   CSS and bytes as a flagship, and the fast path is the only path.
   `video-visibility.js` stays loaded — it stops a clip the member cannot see.
2. **No live backdrop blur, on any device.** `--fb-glass-blur`, `--fb-blur-chip`
   and `--fb-blur-pill` are `none`, so no GPU is asked to re-blur a pane while
   the feed scrolls or a video plays.
3. **Feed videos do not autoplay.** A post clip is `preload="none"` in the markup
   and waits for the member; list screens preload metadata at most. The head of a
   posted clip is warmed one screen before it is reached (`video-visibility.js`),
   so the tap starts playing at once without buffering a whole feed.
4. **One reaction clip decodes at a time.** A second reaction turns instead of
   playing, so scrolling a busy post does not spawn parallel decoders.
5. **Cards drop their frosted blur while a video plays** (`.fb-card-live`), so
   the backdrop is not re-blurred for every frame.
6. **The total weight of `css/` and `js/` stays under the budget** in
   `scripts/perf-guard.py` (~800 KB raw today, about 725 KB in use).

## If a rule must change

Change it in `scripts/perf-guard.py` in the same pull request, and say why in
the description. The point is that loosening a limit is a visible decision, not
an accident.
