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


# 1. The app behaves the same on every device: nothing reads the hardware or the
#    connection to change what it shows, and the module that stops off-screen
#    clips stays loaded.
index = read("index.html")
check("/js/device-profile.js" not in index,
      "index.html: device-profile.js must not come back — every phone gets the same app")
check("/js/video-visibility.js" in index,
      "index.html: video-visibility.js must stay loaded — it pauses clips that scroll out of view")
for path in sorted((ROOT / "js").rglob("*.js")):
    source = path.read_text(encoding="utf-8")
    check("deviceMemory" not in source and "hardwareConcurrency" not in source,
          f"{path.relative_to(ROOT)}: the app must not branch on device memory or cores")

# 2. No live backdrop blur anywhere: every backdrop-filter is none, or a token
#    that is defined as none, so a cheap GPU is never asked to re-blur a pane.
css = read("css/facebook.css")
blur_values = [v.strip() for v in re.findall(r"backdrop-filter:\s*([^;]+);", css)]
stray = [v for v in blur_values if v != "none" and not re.fullmatch(r"var\(--[\w-]+\)", v)]
check(not stray,
      "css/facebook.css: backdrop-filter must be none or a --fb-blur token "
      f"(found {', '.join(sorted(set(stray)))}) so no phone re-blurs the feed")

for token in sorted({v[6:-1] for v in blur_values if v.startswith("var(--")}):
    check(bool(re.search(rf"{re.escape(token)}\s*:\s*none", css)),
          f"css/facebook.css: {token} must be none — the app paints the same on every device")

# 3. A video inside the feed waits for the member to play it: no autoplay and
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

# 4. List screens may only preload metadata, so scrolling a feed never pulls
#    whole clips down on a phone.
for rel in ("js/posts.js", "js/reactions.js", "js/pages/gallery.js", "js/pages/feed.js",
            "js/pages/profile.js", "js/pages/user-profile.js", "js/pages/my-ads.js"):
    check('preload="auto"' not in read(rel),
          f'{rel}: a list screen must not use preload="auto" (metadata at most)')

# 5. Only one reaction clip may decode at a time.
check("rxPlayingHolder" in posts,
      "js/posts.js: keep the one-reaction-clip-at-a-time rule (rxPlayingHolder)")

# 6. Cards still give up their frosted blur while a video runs.
check("fb-card-live" in read("js/video-visibility.js"),
      "js/video-visibility.js: keep the fb-card-live toggle for playing videos")
check("fb-card-live" in css,
      "css/facebook.css: keep the .fb-card-live rule that drops the blur while a video plays")

# 7. A weight budget, so a merge cannot quietly double what a phone downloads.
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
