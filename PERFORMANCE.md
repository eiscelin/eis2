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

1. **`video-visibility.js` stays loaded.** It stops a clip the member cannot see.
2. **No device-capability tuning.** Nothing reads `deviceMemory`,
   `hardwareConcurrency`, `connection` or `saveData`, and there is no `.fb-lite`
   shell: a budget Android gets the same blur, the same photo and clip sizes and
   the same behaviour as a desktop. Speed comes from the rules below — the work
   the app does — never from handing a device a weaker copy of it.
3. **Every backdrop blur uses a `--fb-blur` token.** One value tunes the glass
   everywhere; a hard-coded radius would ignore it.
4. **Feed videos do not autoplay or buffer ahead.** A post clip is
   `preload="none"` and waits for the member; list screens preload metadata at
   most.
5. **One reaction clip decodes at a time.** A second reaction turns instead of
   playing, so scrolling a busy post does not spawn parallel decoders.
6. **Cards drop their frosted blur while a video plays** (`.fb-card-live`), so
   the backdrop is not re-blurred for every frame.
7. **The total weight of `css/` and `js/` stays under the budget** in
   `scripts/perf-guard.py` (~800 KB raw today, about 765 KB in use).

## If a rule must change

Change it in `scripts/perf-guard.py` in the same pull request, and say why in
the description. The point is that loosening a limit is a visible decision, not
an accident.
