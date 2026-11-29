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

1. **`device-profile.js` and `video-visibility.js` stay loaded.** The first marks
   a weak device (few cores, little memory, slow or data-saving connection) with
   `.fb-lite`; the second stops a clip the member cannot see.
2. **Every backdrop blur uses `var(--fb-glass-blur)`.** The lite override sets
   that token to `none`, so a hard-coded blur would keep costing a weak GPU
   frames that the rest of the app gave up.
3. **Feed videos do not autoplay or buffer ahead.** A post clip is
   `preload="none"` and waits for the member; list screens preload metadata at
   most. A clip starts coming down on the finger that touches its play control
   (`video-visibility.js`), never while the member is only scrolling.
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
