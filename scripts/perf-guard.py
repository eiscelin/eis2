#!/usr/bin/env python3
"""Performance guard.

The app has to stay smooth on a cheap Android phone while a video plays. That
is not a one-time feature: every merged branch can quietly undo it by adding a
backdrop blur, autoplaying a feed clip, or shipping a heavy file. This script
checks those rules against the source and fails the build when one breaks, so
the rules survive future merges instead of living in someone's memory.

Run locally from the repo root:

    python3 scripts/perf-guard.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUDGET_BYTES = 800_000  # css + js, raw; the branch sits near 725 KB today

errors = []


def read(rel):
    path = ROOT / rel
    if not path.exists():
        errors.append(f"{rel}: file is missing")
        return ""
    return path.read_text(encoding="utf-8")


def check(ok, message):
    if not ok:
        errors.append(message)


# 1. The module the on-screen playback rules depend on must stay loaded.
index = read("index.html")
check("/js/video-visibility.js" in index,
      "index.html: video-visibility.js must stay loaded — it pauses clips that scroll out of view")

# 2. No device is handed a weaker copy of the app. What a phone reports about its
#    memory, cores or connection is never a reason to shrink a photo or a clip,
#    drop an effect or change a behaviour: every device gets the same app, and it
#    stays fast through the work the rules below describe.
device_probes = ("deviceMemory", "hardwareConcurrency", "effectiveType",
                 "saveData", "fb-lite")
for rel in ["index.html", "css/facebook.css", *sorted(
        str(path.relative_to(ROOT)) for path in (ROOT / "js").rglob("*.js"))]:
    body = read(rel)
    for probe in device_probes:
        check(probe not in body,
              f"{rel}: {probe} is a device-capability probe — the app must look and behave "
              "the same on every device, so it may not tune itself down")

# 3. Every backdrop blur comes from a shared token, so the glass reads the same
#    everywhere and one value tunes it.
css = read("css/facebook.css")
blur_values = [v.strip() for v in re.findall(r"backdrop-filter:\s*([^;]+);", css)]
stray = [v for v in blur_values if v != "none" and not re.fullmatch(r"var\(--[\w-]+\)", v)]
check(not stray,
      "css/facebook.css: backdrop-filter must use a --fb-blur token, never a raw radius "
      f"(found {', '.join(sorted(set(stray)))})")

# 4. A video inside the feed waits for the member to play it: no autoplay and
#    no eager buffering.
posts = read("js/posts.js")
media_video = [line for line in posts.splitlines()
               if 'class="fb-post-media-el"' in line and "<video" in line]
check(bool(media_video), "js/posts.js: the post video markup is gone — re-check this rule")
for line in media_video:
    check('preload="none"' in line,
          'js/posts.js: feed post videos must use preload="none", never a buffering preload')
    check("autoplay" not in line,
          "js/posts.js: feed post videos must not autoplay")

# 5. List screens may only preload metadata, so scrolling a feed never pulls
#    whole clips down on a phone.
for rel in ("js/posts.js", "js/reactions.js", "js/pages/gallery.js", "js/pages/feed.js",
            "js/pages/profile.js", "js/pages/user-profile.js", "js/pages/my-ads.js"):
    check('preload="auto"' not in read(rel),
          f'{rel}: a list screen must not use preload="auto" (metadata at most)')

# 6. Only one reaction clip may decode at a time.
check("rxPlayingHolder" in posts,
      "js/posts.js: keep the one-reaction-clip-at-a-time rule (rxPlayingHolder)")

# 7. Cards still give up their frosted blur while a video runs.
check("fb-card-live" in read("js/video-visibility.js"),
      "js/video-visibility.js: keep the fb-card-live toggle for playing videos")
check("fb-card-live" in css,
      "css/facebook.css: keep the .fb-card-live rule that drops the blur while a video plays")

# 8. A weight budget, so a merge cannot quietly double what a phone downloads.
assets = list((ROOT / "css").glob("*.css")) + list((ROOT / "js").rglob("*.js"))
total = sum(f.stat().st_size for f in assets)
check(total <= BUDGET_BYTES,
      f"css + js is {total:,} bytes, over the {BUDGET_BYTES:,}-byte budget "
      "(trim assets, or raise the budget in this script with a reason)")

if errors:
    print(f"perf-guard: {len(errors)} performance rule(s) broken\n")
    for error in errors:
        print(f"  - {error}")
    print("\nSee PERFORMANCE.md for why these rules exist.")
    sys.exit(1)

print(f"perf-guard: all performance rules hold (css + js {total:,} bytes)")
