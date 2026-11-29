// A small phone should not have to download a picture drawn for a flagship.
// This reads what the device and the connection report once, at load, and the
// only thing that changes is the size of the files asked for: the layout, the
// effects and the animations are the same on every device.
window.DeviceProfile = (function () {
  const nav = window.navigator || {};
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection || {};
  const memory = Number(nav.deviceMemory) || 0;   // GB — Chrome on Android only
  const cores = Number(nav.hardwareConcurrency) || 0;
  const slowNet = !!conn.saveData || /^(slow-)?2g$|^3g$/.test(conn.effectiveType || '');
  // Either sign is enough: 4 GB or less, or 4 threads or less, is a device that
  // pays for every extra image byte it is handed
  const lite = slowNet || (memory > 0 && memory <= 4) || (cores > 0 && cores <= 4);

  const profile = {
    lite: !!lite,
    slowNet: !!slowNet,
    memory,
    cores,
    // Photos and clips are asked for at what the slot shows, and no wider than
    // the slot needs, so the same feed costs a small phone fewer bytes
    imageWidth: width => (profile.lite && width ? Math.min(width, 640) : width),
    videoWidth: width => (profile.lite && width ? Math.min(width, 720) : width)
  };
  return profile;
})();
