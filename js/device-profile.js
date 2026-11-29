// A phone is not always a strong phone. This reads what the device and the
// connection say about themselves once, at load, and the app leans on it so the
// same features stay smooth on a cheap Android as on a flagship: the glass
// loses its live blur, photos and clips are asked for at a smaller size, and a
// weak phone only decodes and animates what is actually on screen.
window.DeviceProfile = (function () {
  const nav = window.navigator || {};
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection || {};
  const memory = Number(nav.deviceMemory) || 0;   // GB — Chrome on Android only
  const cores = Number(nav.hardwareConcurrency) || 0;
  const slowNet = !!conn.saveData || /^(slow-)?2g$|^3g$/.test(conn.effectiveType || '');
  // Either sign is enough: 4 GB or less, or 4 threads or less, is a device that
  // pays for every extra blur, image byte and video decoder it is handed
  const lite = slowNet || (memory > 0 && memory <= 4) || (cores > 0 && cores <= 4);

  // Three steps of paint work: a flagship keeps everything, a mid phone keeps
  // the glass but gets lighter motion, a weak one drops the live blur and turns
  // the heaviest animation into a plain state change. Data saving or a slow
  // connection counts as weak, because there the bytes matter as much as the
  // frames do. Every feature stays available on all three steps.
  const TIERS = ['low', 'mid', 'high'];
  const readTier = () => {
    if (slowNet || (memory > 0 && memory <= 2) || (cores > 0 && cores <= 2)) return 'low';
    return lite ? 'mid' : 'high';
  };

  // ?perf=low|mid|high pins the step, so a member (or an admin) can see what a
  // weak phone gets without owning one
  const forced = String(new URLSearchParams(location.search).get('perf') || '').toLowerCase();

  const profile = {
    lite: !!lite,
    slowNet: !!slowNet,
    memory,
    cores,
    tier: TIERS.includes(forced) ? forced : readTier(),
    // Photos and clips are asked for at what the slot shows, and no wider than
    // a lite device can draw cheaply, so the same feed costs it less data
    imageWidth: width => (profile.lite && width ? Math.min(width, 640) : width),
    videoWidth: width => (profile.lite && width ? Math.min(width, 720) : width)
  };

  // The step is a class on <html>: css/device-adaptive.css and
  // js/media-adaptive.js read it, so a page added later needs no code of its own
  function mark() {
    const root = document.documentElement;
    root.classList.remove('fb-perf-low', 'fb-perf-mid', 'fb-perf-high');
    root.classList.add('fb-perf-' + profile.tier);
    if (profile.lite) root.classList.add('fb-lite');
  }

  function stepDown(next) {
    if (!TIERS.includes(next) || next === profile.tier) return;
    profile.tier = next;
    mark();
    document.dispatchEvent(new CustomEvent('deviceprofile:change', { detail: { tier: next } }));
  }

  mark();

  // What a browser reports is not the whole story: a phone can claim 4 GB and
  // still hand the screen its frames late. Once the page has settled, the app
  // watches its own frames and steps down when they stay late for two windows
  // in a row — a single burst while a big photo paints is not a verdict.
  if (!forced && window.requestAnimationFrame) {
    let round = 0, slow = 0, last = 0, late = 0, seen = 0;
    const sample = now => {
      if (document.hidden) return;
      if (last) {
        const gap = now - last;
        if (gap > 0 && gap < 200) { seen++; if (gap > 34) late++; }
      }
      last = now;
      if (seen >= 90) {
        slow = late / seen > 0.5 ? slow + 1 : 0;
        round++;
        last = 0; late = 0; seen = 0;
        if (slow >= 2) {
          stepDown(profile.tier === 'high' ? 'mid' : 'low');
          slow = 0;
        }
        if (profile.tier === 'low' || round >= 3) return;
      }
      if (round < 3) window.requestAnimationFrame(sample);
    };
    const start = () => setTimeout(() => window.requestAnimationFrame(sample), 2500);
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
  }

  return profile;
})();
