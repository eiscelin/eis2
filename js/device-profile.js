// A phone is not always a strong phone. This reads what the device and the
// connection say about themselves once, at load. Nothing the app does changes
// with it except one paint-only detail: a live backdrop blur is the single
// effect a cheap Android GPU cannot keep up with while the feed scrolls, so a
// weak device drops the blur and keeps every feature, photo size, clip size and
// animation at full strength — the app behaves and performs the same everywhere.
window.DeviceProfile = (function () {
  const nav = window.navigator || {};
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection || {};
  const memory = Number(nav.deviceMemory) || 0;   // GB — Chrome on Android only
  const cores = Number(nav.hardwareConcurrency) || 0;
  const slowNet = !!conn.saveData || /^(slow-)?2g$|^3g$/.test(conn.effectiveType || '');
  // Either sign is enough: 4 GB or less, or 4 threads or less, is a device that
  // pays for every live blur it is asked to paint
  const lite = slowNet || (memory > 0 && memory <= 4) || (cores > 0 && cores <= 4);

  const profile = {
    lite: !!lite,
    slowNet: !!slowNet,
    memory,
    cores
  };

  if (profile.lite) document.documentElement.classList.add('fb-lite');
  return profile;
})();
