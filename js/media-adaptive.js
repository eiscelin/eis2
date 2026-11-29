// Video playback follows the same device reading as the paint does: a phone
// that cannot keep up does not download or decode a clip until the member asks
// for it. Nothing is taken away — the card keeps its poster, the play control
// still starts the clip, and ads keep their own timing and their own counters.
// The rule is applied to every <video> as it lands in the page, so a feed, a
// gallery, an overlay or a page added later is covered without touching it.
window.MediaAdaptive = (function () {
  // Small loops are the member's own face and the uploaded reactions: they are
  // a few hundred pixels wide and are what makes the row readable, so they keep
  // playing on every device
  function small(video) {
    const cls = video.classList;
    if (cls.contains('fb-avatar-img') || cls.contains('fb-rx-img') || cls.contains('fb-rx-vid')) return true;
    const width = video.offsetWidth || 0;
    return width > 0 && width < 200;
  }

  // An ad is the advertiser's clip with its own play timing and view count: it
  // is never paused or withheld here
  function isAd(video) {
    return !!(video.closest('.fb-ad') || video.closest('.fb-cover-ad') || video.closest('.fb-cover-ad-media'));
  }

  function low() {
    return ((window.DeviceProfile && window.DeviceProfile.tier) || 'high') === 'low';
  }

  function adapt(video) {
    if (!video || video.tagName !== 'VIDEO' || isAd(video) || small(video)) return;
    if (low()) {
      // A clip that started by itself stops and waits for a tap; what the card
      // shows meanwhile is the poster it already carries
      if (video.autoplay) {
        video.autoplay = false;
        video.dataset.perfHeld = '1';
        if (!video.paused) video.pause();
      }
      // A card with a poster downloads nothing; one without still reads the
      // head of the clip so it is not an empty black box
      const wanted = video.poster ? 'none' : 'metadata';
      if (!video.controls && video.preload !== wanted) video.preload = wanted;
    } else if (video.dataset.perfHeld) {
      // The device is not on the light step any more: the clip may start again
      delete video.dataset.perfHeld;
      video.autoplay = true;
      if (video.muted) video.play().catch(() => {});
    }
  }

  function scan(root) {
    if (!root) return;
    if (root.nodeType === 1 && root.tagName === 'VIDEO') adapt(root);
    if (root.querySelectorAll) root.querySelectorAll('video').forEach(adapt);
  }

  // Every render paints its own videos, so each new one is adapted as it lands
  new MutationObserver(records => {
    records.forEach(record => record.addedNodes.forEach(scan));
  }).observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener('deviceprofile:change', () => scan(document));

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => scan(document));
  } else {
    scan(document);
  }

  return { scan };
})();
