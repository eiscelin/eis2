// Ad breaks inside member videos.
// An approved ad plays like a YouTube ad: a few seconds into a member's video
// the ad suddenly covers it, the member's video pauses while the ad runs, and
// when the ad ends (or is skipped) the video continues from the same second.
window.Ads = (function () {
  const BREAK_AFTER_MS = 4000;       // the member's video plays this long before the break
  const IMAGE_AD_MS = 6000;          // an image ad stays on screen this long
  const COVER_AD_MS = 30000;         // a cover ad's turn on the cover, image or clip
  const DEFAULT_SKIP_SECONDS = 5;    // how long until Skip appears
  const VIDEO_SELECTOR = 'video.fb-post-media-el';

  let loading = null;
  let pool = [];
  let enabled = false;
  let cursor = 0;
  let active = null;                 // the ad break on screen right now
  const pending = new WeakMap();     // member video -> its scheduled break timer
  let playedAds = new Map();         // ad id -> { count, lastAt } this session

  // A cover ad holds a phone's page still while it plays, so the device is not
  // asked to decode the ad and scroll at the same time. The hold ends with the
  // ad (or after HOLD_MAX_MS) and does not come back on the same page
  const HOLD_MAX_MS = 12000;      // a clip that never ends still lets go by then
  let holdUsed = false;
  let holdTimer = 0;
  let holdCover = null;           // the cover whose ad is holding the page
  let holdToken = null;           // the ad that put the hold there
  let goneTicks = 0;

  // Only the ad that holds may let go, so an ad left over from an earlier page
  // cannot free the page under the ad that is playing now
  function releaseScroll(token) {
    if (token && token !== holdToken) return;
    clearInterval(holdTimer);
    holdCover = null;
    holdToken = null;
    goneTicks = 0;
    document.documentElement.classList.remove('fb-ad-hold');
    document.body.classList.remove('fb-ad-hold');
  }

  // The page stands still while the ad plays, then scrolls again. A hold never
  // outlives its ad: once the page has no cover ad on it for half a second the
  // page is free again
  function holdScroll(token, cover, ms) {
    holdCover = cover;
    holdToken = token;
    goneTicks = 0;
    document.documentElement.classList.add('fb-ad-hold');
    document.body.classList.add('fb-ad-hold');
    const until = Date.now() + Math.min(ms > 0 ? ms : HOLD_MAX_MS, HOLD_MAX_MS);
    clearInterval(holdTimer);
    holdTimer = setInterval(() => {
      const adUp = !!document.querySelector('.fb-cover-ad');
      goneTicks = (!adUp && (!holdCover || !holdCover.isConnected)) ? goneTicks + 1 : 0;
      if (Date.now() >= until || goneTicks >= 2) releaseScroll();
    }, 250);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function adsQuery(columns) {
    return sb.from('ads').select(columns)
      .eq('status', 'approved')
      .eq('is_active', true)
      .order('created_at', { ascending: true });
  }

  // Before 027_ad_targeting.sql, 028_ad_play_schedule.sql, 029_ad_contact.sql or
  // 030_ad_image_seconds.sql run their columns are missing, so the ads keep
  // playing (once, everywhere, without contact details, for the default six
  // seconds) instead of stopping
  const AD_COLUMNS = [
    'id, title, media_url, media_type, skip_seconds, created_by, play_limit, gap_minutes, target_user_id, target_post_id, contact_type, contact_value, image_seconds',
    'id, title, media_url, media_type, skip_seconds, created_by, play_limit, gap_minutes, target_user_id, target_post_id, contact_type, contact_value',
    'id, title, media_url, media_type, skip_seconds, created_by, play_limit, gap_minutes, target_user_id, target_post_id',
    'id, title, media_url, media_type, skip_seconds, created_by, target_user_id, target_post_id',
    'id, title, media_url, media_type, skip_seconds, created_by'
  ];

  function fetchAds() {
    function step(i) {
      return adsQuery(AD_COLUMNS[i]).then(result =>
        (result && result.error && i + 1 < AD_COLUMNS.length) ? step(i + 1) : result);
    }
    return step(0);
  }

  // The advertiser's Facebook page, whether the admin typed a page name or the
  // whole address
  function fbPageUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    if (/^(www\.)?(facebook\.com|fb\.com|m\.me)\//i.test(raw)) return 'https://' + raw;
    return 'https://www.facebook.com/' + raw.replace(/^@/, '');
  }

  // What an ad offers while it plays, in its bottom bar next to Skip: the
  // advertiser's phone number or Facebook page, and a Message button that opens
  // the chat of the member who placed the ad
  function adActions(ad, cls) {
    const parts = [];
    const value = String(ad.contact_value || '').trim();
    if (value && ad.contact_type === 'mobile') {
      const digits = value.replace(/[^\d+]/g, '');
      if (digits) {
        parts.push(`<a class="${cls}-btn" href="tel:${escapeHtml(digits)}" aria-label="Call the advertiser">📞 Call</a>`);
        parts.push(`<a class="${cls}-btn" href="sms:${escapeHtml(digits)}" aria-label="Send an SMS to the advertiser">💬 SMS</a>`);
      }
    } else if (value && ad.contact_type === 'facebook') {
      parts.push(`<a class="${cls}-btn" href="${escapeHtml(fbPageUrl(value))}" target="_blank" rel="noopener" aria-label="Open the advertiser's Facebook page">f Facebook page</a>`);
    }
    if (ad.owner) {
      const ownerName = ad.owner.role === 'admin'
        ? 'Support'
        : (ad.owner.full_name || ad.owner.username || 'the advertiser');
      parts.push(`<button class="${cls}-btn ${cls}-msg" type="button" data-ad-chat="${escapeHtml(ad.owner.id)}" data-ad-owner="${escapeHtml(ownerName)}">💬 Message</button>`);
    }
    return parts.length ? `<span class="${cls}">${parts.join('')}</span>` : '';
  }

  // Who each ad's Message button talks to: the member who placed the ad, or the
  // admin's support inbox for an ad the admin inserted, so the button is always
  // there while an ad plays (in a video or on a profile cover)
  function attachOwners(list) {
    if (!list.length || typeof sb === 'undefined' || !sb) return Promise.resolve();
    const ids = [...new Set(list.map(ad => ad.created_by).filter(id => id != null))];
    const placed = ids.length
      ? sb.from('users').select('id, username, full_name, role, status, deleted_at').in('id', ids)
      : Promise.resolve({ data: [] });
    return Promise.all([
      placed,
      sb.from('users').select('id, username, full_name, role, status, deleted_at').eq('role', 'admin').limit(1)
    ]).then(([placedResult, adminResult]) => {
      const byId = new Map((placedResult.data || []).map(user => [String(user.id), user]));
      const admin = (adminResult.data || []).find(user => !user.deleted_at
        && user.status !== 'deleted' && user.status !== 'suspended') || null;
      list.forEach(ad => {
        const owner = byId.get(String(ad.created_by));
        if (owner && !owner.deleted_at && owner.status !== 'deleted' && owner.status !== 'suspended') {
          ad.owner = owner;
        } else if (admin) {
          ad.owner = admin;
        }
      });
    }).catch(() => {});
  }

  // A click on the ad's Message button opens the chat of the ad's owner
  function bindChatButtons(scope) {
    scope.querySelectorAll('[data-ad-chat]').forEach(btn => {
      btn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        if (window.AdChat) window.AdChat.open(Number(btn.dataset.adChat), btn.dataset.adOwner);
      });
    });
  }

  // The owner names arrive a moment after the ads do, so an ad already painted
  // gets its Message button the moment they are known
  function fillOwners() {
    document.querySelectorAll('.fb-cover-ad[data-ad-id]').forEach(layer => {
      const ad = pool.find(item => String(item.id) === layer.dataset.adId);
      if (!ad || !ad.owner) return;
      const current = layer.querySelector('.fb-cover-ad-contact');
      if (current && current.querySelector('[data-ad-chat]')) return;
      if (current) current.remove();
      const wrap = document.createElement('div');
      wrap.innerHTML = adActions(ad, 'fb-cover-ad-contact');
      const fresh = wrap.firstElementChild;
      if (!fresh) return;
      layer.appendChild(fresh);
      bindChatButtons(layer);
    });
  }

  // Where an ad is inserted rides along in media_type: a cover ad is stored as
  // 'cover_image' or 'cover_video', everything else plays inside member videos
  function isCoverAd(ad) {
    return String(ad.media_type || '').indexOf('cover') === 0;
  }

  function isVideoAd(ad) {
    return /video$/.test(String(ad.media_type || ''));
  }

  // An ad interrupts a video that is already playing, so it must be small and
  // ready: a lighter Cloudinary copy, a first-frame poster, and its bytes
  // pulled ahead of the break
  function adVideoSrc(ad) {
    return fbVideoUrl(ad.media_url, 1280);
  }

  function adPoster(ad) {
    return fbVideoPoster(ad.media_url, 960);
  }

  let warm = { adId: null, el: null };

  function releaseWarm() {
    if (!warm.el) return;
    warm.el.pause();
    warm.el.removeAttribute('src');
    try { warm.el.load(); } catch (e) { /* nothing left to release */ }
    warm = { adId: null, el: null };
  }

  function warmAd(ad) {
    if (!ad || !isVideoAd(ad)) return;
    if (warm.adId === String(ad.id) && warm.el) return;
    releaseWarm();
    const el = document.createElement('video');
    el.className = 'fb-ad-video';
    el.setAttribute('playsinline', '');
    el.preload = 'auto';
    el.muted = true;
    const poster = adPoster(ad);
    if (poster) el.setAttribute('poster', poster);
    el.src = adVideoSrc(ad);
    try { el.load(); } catch (e) { /* it still plays when the break starts */ }
    warm = { adId: String(ad.id), el };
  }

  // The cover's clip is pulled as soon as the ads are known — before the
  // profile paints the cover — so its first frame is already here when the ad
  // appears instead of a still frame waiting on Google Drive
  let coverWarm = { adId: null, el: null };

  function releaseCoverWarm() {
    if (!coverWarm.el) return;
    coverWarm.el.pause();
    coverWarm.el.removeAttribute('src');
    coverWarm = { adId: null, el: null };
  }

  function warmCover(ad) {
    if (!ad || !isVideoAd(ad)) return;
    if (coverWarm.adId === String(ad.id) && coverWarm.el) return;
    releaseCoverWarm();
    const el = document.createElement('video');
    el.className = 'fb-cover-ad-media';
    el.setAttribute('playsinline', '');
    el.muted = true;
    el.preload = 'auto';
    const poster = adPoster(ad);
    if (poster) el.setAttribute('poster', poster);
    el.src = adVideoSrc(ad);
    try { el.load(); } catch (e) { /* it still plays when the cover paints */ }
    coverWarm = { adId: String(ad.id), el };
  }

  // The break takes the element the warm-up already pulled, so its first frame
  // is decoded and it starts at once; only an ad that was not pulled ahead gets
  // a fresh player
  function adVideoElement(overlay, ad, poster) {
    const box = overlay.querySelector('.fb-ad-media');
    if (!box) return null;
    let el;
    if (warm.el && warm.adId === String(ad.id)) {
      el = warm.el;
      warm = { adId: null, el: null };
    } else {
      releaseWarm();
      el = document.createElement('video');
      el.className = 'fb-ad-video';
      el.setAttribute('playsinline', '');
      el.preload = 'auto';
      if (poster) el.setAttribute('poster', poster);
      el.src = adVideoSrc(ad);
    }
    el.muted = false;
    el.volume = 1;
    box.appendChild(el);
    return el;
  }

  // Every ad plays out loud. A browser refuses a sounding start until the
  // visitor has touched the page, so the clip runs silently for that moment and
  // the very first tap, click, touch or key press anywhere brings the sound up —
  // for the ad on screen then and for every ad after it
  const SOUND_UNLOCK_EVENTS = ['pointerdown', 'touchstart', 'click', 'keydown'];
  let soundUnlocked = false;
  let gestureBound = false;
  const wantSound = new Set();      // clips the browser started silently

  function listenForSound() {
    if (gestureBound) return;
    gestureBound = true;
    SOUND_UNLOCK_EVENTS.forEach(name => document.addEventListener(name, onGesture, true));
  }

  function retrySound(el) {
    wantSound.delete(el);
    if (!el.isConnected) return;
    askForSound(el);
    // A browser can stop a clip it was playing silently the moment it is
    // unmuted, so the sound is asked for once more a moment later
    setTimeout(() => {
      if (el.isConnected && el.paused && !el.ended) askForSound(el);
    }, 150);
  }

  // The visitor has touched the page, so a sounding start is allowed from now
  // on: every clip waiting for its sound gets it, and every ad after this one
  // starts out loud straight away
  function onGesture() {
    soundUnlocked = true;
    [...wantSound].forEach(retrySound);
    if (!wantSound.size && gestureBound) {
      gestureBound = false;
      SOUND_UNLOCK_EVENTS.forEach(name => document.removeEventListener(name, onGesture, true));
    }
  }

  // A clip the browser started silently keeps asking for its sound while it is
  // on screen, so the sound comes up by itself the moment a sounding start is
  // allowed — no tap on the ad, no prompt
  let soundPoll = 0;
  let soundRetried = false;         // the sound was already asked for again once
  function pollForSound() {
    if (soundPoll || soundRetried) return;
    soundPoll = setInterval(() => {
      wantSound.forEach(el => { if (!el.isConnected) wantSound.delete(el); });
      if (!wantSound.size) {
        clearInterval(soundPoll);
        soundPoll = 0;
        return;
      }
      if (!navigator.userActivation || !navigator.userActivation.hasBeenActive) return;
      clearInterval(soundPoll);
      soundPoll = 0;
      soundRetried = true;
      [...wantSound].forEach(retrySound);
    }, 500);
  }

  // A clip starts at once, muted while the page has not been touched, so it is
  // never left on a still frame waiting for the browser's answer; the sound
  // comes up in the same moment when the page has been touched, and at the
  // visitor's first tap otherwise
  function askForSound(el, o) {
    if (!el || !el.isConnected) return;
    // A touch the browser has already recorded — a tap before the ad mounted —
    // is enough for the sound, so the ad never starts silent after it
    const allowed = !!(navigator.userActivation && navigator.userActivation.hasBeenActive);
    if (allowed) soundUnlocked = true;
    // The picture starts at once: a muted start is never refused, so the clip
    // is never left on a still frame while the browser makes up its mind. The
    // sound is asked for in the same moment when the page has been touched,
    // and at the member's first tap otherwise
    el.muted = !allowed;
    el.volume = 1;
    if (allowed) delete el.dataset.blocked;
    // A silent start is marked before it begins, so the sound sync that runs on
    // the play event leaves it muted: an unmuted start the browser refuses is
    // what stops the clip and starts it again, which is felt as a stutter
    else el.dataset.blocked = '1';
    const played = el.play();
    if (!played || !played.catch) return;
    played.then(() => {
      if (allowed) return;
      el.dataset.blocked = '1';
      wantSound.add(el);
      listenForSound();
      pollForSound();
    }).catch(() => {
      el.dataset.blocked = '1';
      el.muted = true;
      wantSound.add(el);
      listenForSound();
      pollForSound();
      // A play cut short because the address changed is not a failure
      el.play().catch(err => {
        if (o && o.onFail && !(err && err.name === 'AbortError')) o.onFail();
      });
      if (o && o.onBlocked) o.onBlocked();
    });
  }

  function playWithSound(el, opts) {
    const o = opts || {};
    listenForSound();
    askForSound(el, o);
  }

  // The visitor's first touch is noted even before an ad mounts, so an ad that
  // appears after it starts out loud at once
  listenForSound();

  // How many times an ad may play, and how long it waits before it plays again
  function playLimit(ad) {
    const limit = Number(ad.play_limit);
    if (ad.play_limit == null || !isFinite(limit)) return 1;
    return limit;
  }

  function gapMs(ad) {
    const minutes = Number(ad.gap_minutes);
    return isFinite(minutes) && minutes > 0 ? minutes * 60000 : 0;
  }

  // How long an image ad stays on screen: the admin sets it per ad. Until
  // 030_ad_image_seconds.sql has run the same number lives in skip_seconds,
  // which an image ad has no other use for
  function imageSeconds(ad) {
    const own = Number(ad.image_seconds);
    if (isFinite(own) && own > 0) return own;
    const stored = Number(ad.skip_seconds);
    if (isFinite(stored) && stored > 0) return stored;
    return IMAGE_AD_MS / 1000;
  }

  function imageMs(ad) {
    return imageSeconds(ad) * 1000;
  }

  function adState(ad) {
    return playedAds.get(String(ad.id)) || { count: 0, lastAt: 0 };
  }

  // 0 = may play right now, Infinity = done for this session
  function waitFor(ad) {
    const state = adState(ad);
    const limit = playLimit(ad);
    if (limit > 0 && state.count >= limit) return Infinity;
    return Math.max(0, state.lastAt + gapMs(ad) - Date.now());
  }

  function markPlayed(ad) {
    const state = adState(ad);
    playedAds.set(String(ad.id), { count: state.count + 1, lastAt: Date.now() });
  }

  // The ads that may play, and the admin's on/off switch, read once per page
  function load() {
    if (loading) return loading;
    // `sb` is a top-level const in supabase.js, so it is not a window property
    if (typeof sb === 'undefined' || !sb) return Promise.resolve();
    loading = Promise.all([
      sb.from('app_settings').select('value').eq('key', 'video_ads').maybeSingle(),
      fetchAds()
    ]).then(([setting, ads]) => {
      enabled = !(setting && setting.data && setting.data.value === 'false');
      pool = (ads && !ads.error && ads.data) || [];
      // The owner names only fill the Message button, so the ads are ready to
      // paint at once and the button follows the moment the names arrive
      attachOwners(pool).then(fillOwners);
      return pool;
    }).catch(() => {
      pool = [];
    });
    return loading;
  }

  // An ad with no target plays everywhere, one with a member plays only in that
  // member's videos, one with a video plays only in that exact uploaded video
  function targeted(video) {
    const postId = video.dataset.postId || '';
    const userId = video.dataset.postUser || '';
    return pool.filter(ad => {
      if (isCoverAd(ad)) return false;
      if (ad.target_post_id != null) return !!postId && String(ad.target_post_id) === postId;
      if (ad.target_user_id != null) return !!userId && String(ad.target_user_id) === userId;
      return true;
    });
  }

  // Of those, the ones whose play count and repeat gap allow them right now
  function eligible(video) {
    return targeted(video).filter(ad => waitFor(ad) === 0);
  }

  function peekAd(video) {
    const list = eligible(video);
    return list.length ? list[cursor % list.length] : null;
  }

  function nextAd(video) {
    const ad = peekAd(video);
    if (ad) cursor += 1;
    return ad;
  }

  function cancelPending(video) {
    const timer = pending.get(video);
    if (timer) clearTimeout(timer);
    pending.delete(video);
    // The break was called off, so its ad no longer needs to be downloaded
    if (timer) releaseWarm();
  }

  // Only one clip makes sound: every other video on the page stops — except the
  // ad pinned on a profile cover, which keeps playing through everything else
  function pauseOthers(video) {
    document.querySelectorAll('video').forEach(other => {
      if (other === video || other.paused) return;
      if (other.closest('.fb-ad') || other.closest('.fb-cover-ad')) return;
      other.pause();
    });
  }

  function startBreak(video) {
    if (active || !video.isConnected) return;
    const ad = nextAd(video);
    const holder = video.parentElement;
    if (!ad || !holder) return;
    markPlayed(ad);

    const mediaType = isVideoAd(ad) ? 'video' : 'image';
    // An image ad may keep its length in skip_seconds, so its Skip button comes
    // back to the usual few seconds instead of waiting for the whole image
    const waitBeforeSkip = mediaType === 'video'
      ? (ad.skip_seconds == null ? DEFAULT_SKIP_SECONDS : Math.max(0, Number(ad.skip_seconds)))
      : Math.min(DEFAULT_SKIP_SECONDS, imageSeconds(ad));

    pauseOthers(video);
    video.pause();

    const poster = adPoster(ad);
    const overlay = document.createElement('div');
    overlay.className = 'fb-ad';
    overlay.setAttribute('role', 'group');
    overlay.setAttribute('aria-label', 'Advertisement');
    overlay.innerHTML = `
      <div class="fb-ad-media">
        ${mediaType === 'video'
          ? ''
          : `<img class="fb-ad-image" src="${escapeHtml(fbImageUrl(ad.media_url, 1080))}" alt="${escapeHtml(ad.title || 'Advertisement')}">`}
      </div>
      <div class="fb-ad-bar">
        <span class="fb-ad-tag">Ad</span>
        <span class="fb-ad-title">${escapeHtml(ad.title || 'Sponsored')}</span>
        ${adActions(ad, 'fb-ad-contact')}
        <span class="fb-ad-time" aria-hidden="true"></span>
        <button class="fb-ad-skip" type="button" hidden>Skip ad</button>
      </div>`;
    holder.classList.add('fb-post-media-ad');
    holder.appendChild(overlay);
    bindChatButtons(overlay);

    const skipBtn = overlay.querySelector('.fb-ad-skip');
    const timeEl = overlay.querySelector('.fb-ad-time');
    const adVideo = mediaType === 'video' ? adVideoElement(overlay, ad, poster) : null;

    const breakState = { video, overlay, adVideo, done: false, ticker: 0, skipTimer: 0, endTimer: 0 };
    active = breakState;

    // The ad rides in the member's video: once that video has scrolled out of
    // view the ad ends with it, so nothing keeps playing off screen
    const watch = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(entries => {
          entries.forEach(entry => {
            if (entry.intersectionRatio < 0.35) finish();
          });
        }, { threshold: [0, 0.35, 0.5, 1] })
      : null;
    if (watch) watch.observe(video);

    function stopTimers() {
      clearInterval(breakState.ticker);
      clearTimeout(breakState.skipTimer);
      clearTimeout(breakState.endTimer);
      if (watch) watch.disconnect();
    }

    // The member's video continues from the second the ad interrupted it
    function finish() {
      if (breakState.done) return;
      breakState.done = true;
      stopTimers();
      if (adVideo) {
        adVideo.pause();
        adVideo.removeAttribute('src');
        // Drop the rest of the clip from the connection so the member's own
        // video gets the whole bandwidth back
        try { adVideo.load(); } catch (e) { /* already empty */ }
      }
      overlay.remove();
      holder.classList.remove('fb-post-media-ad');
      if (active === breakState) active = null;
      // Another ad may follow (a different one, or this one once its repeat gap
      // has passed); when nothing is left the member's video simply plays on
      armBreak(video, BREAK_AFTER_MS);
      if (video.isConnected) video.play().catch(() => {});
    }

    function showSkip() {
      skipBtn.hidden = false;
    }

    function countdown(until) {
      const left = Math.max(0, (until - Date.now()) / 1000);
      timeEl.textContent = Math.max(1, Math.ceil(left)) + 's';
      if (left <= 0) clearInterval(breakState.ticker);
    }

    skipBtn.addEventListener('click', finish);
    if (waitBeforeSkip <= 0) showSkip();
    else breakState.skipTimer = setTimeout(showSkip, waitBeforeSkip * 1000);

    if (mediaType === 'video') {
      adVideo.addEventListener('ended', finish);
      adVideo.addEventListener('error', finish);
      adVideo.addEventListener('loadedmetadata', () => {
        if (!isFinite(adVideo.duration)) return;
        const until = Date.now() + adVideo.duration * 1000;
        clearInterval(breakState.ticker);
        breakState.ticker = setInterval(() => countdown(until), 500);
        countdown(until);
      });
      playWithSound(adVideo, { onFail: finish });
    } else {
      const showMs = imageMs(ad);
      const until = Date.now() + showMs;
      timeEl.textContent = Math.ceil(showMs / 1000) + 's';
      breakState.ticker = setInterval(() => countdown(until), 500);
      breakState.endTimer = setTimeout(finish, showMs);
    }
  }

  // Arm the next break for this video: as soon as an ad is allowed it waits
  // `delay`; an ad still inside its repeat gap pushes the break to when it ends
  function armBreak(video, delay) {
    if (!video.isConnected || video.paused || active || pending.has(video)) return;
    let wait = delay;
    if (!eligible(video).length) {
      const waits = targeted(video).map(waitFor).filter(ms => isFinite(ms));
      if (!waits.length) return;
      wait = Math.max(delay, Math.min.apply(null, waits));
    }
    // A break that is about to happen pulls its ad ahead, so the ad starts
    // instantly instead of buffering while the member waits
    if (wait <= 8000) {
      const ahead = peekAd(video);
      if (ahead) warmAd(ahead);
    }
    const timer = setTimeout(() => {
      pending.delete(video);
      if (video.paused || !video.isConnected || active) return;
      startBreak(video);
    }, wait);
    pending.set(video, timer);
  }

  // A member video that starts playing earns an ad break a few seconds in
  document.addEventListener('play', event => {
    const video = event.target;
    if (!video || !video.matches || !video.matches(VIDEO_SELECTOR)) return;
    if (video.closest('.fb-ad')) return;
    // A feed repaint can take the ad away with its post: never leave the
    // player stuck behind an ad that is no longer on the page
    if (active && (!active.video.isConnected || !active.overlay.isConnected)) {
      if (active.adVideo) active.adVideo.pause();
      active = null;
    }
    load().then(() => {
      if (!enabled) return;
      armBreak(video, BREAK_AFTER_MS);
    });
  }, true);

  // Pausing before the break cancels it; a clip that ends may earn a new one
  document.addEventListener('pause', event => {
    const video = event.target;
    if (!video || !video.matches || !video.matches(VIDEO_SELECTOR)) return;
    if (active && active.video === video) return;
    cancelPending(video);
  }, true);

  // ---------- Ads on a member's profile cover ----------

  // A cover ad with no target plays on every profile, one with a member plays
  // only on that member's profile
  function coverAds(ownerId) {
    return pool.filter(ad => isCoverAd(ad)
      && (ad.target_user_id == null || String(ad.target_user_id) === String(ownerId)));
  }

  // A cover ad plays with sound, but only one clip makes sound at a time: while
  // an ad break or a member's own video plays out loud the cover ad keeps
  // playing silently and gets the sound back when that clip stops
  function syncCoverSound() {
    const busy = [...document.querySelectorAll('video')].some(el =>
      !el.closest('.fb-cover-ad') && !el.paused && !el.muted);
    document.querySelectorAll('.fb-cover-ad video').forEach(el => {
      // A clip the browser would not start with sound stays silent until the
      // member's own gesture, which would only pause it if unmuted now
      el.muted = busy || el.dataset.blocked === '1';
    });
  }

  ['play', 'pause', 'ended', 'volumechange'].forEach(name => {
    document.addEventListener(name, syncCoverSound, true);
  });

  // The cover takes the ad's own shape so the whole image or video shows; when
  // the ad ends onEnd runs so the next ad (or the member's cover) can take over.
  // With `repeat` a lone ad never hands the cover back: its clip loops and its
  // image stays up
  function paintCoverAd(cover, ad, onEnd, repeat) {
    const ownCover = cover.querySelector('.fb-cover-media');
    const videoAd = isVideoAd(ad);
    const layer = document.createElement('div');
    layer.className = 'fb-cover-ad';
    layer.dataset.adId = String(ad.id);
    layer.setAttribute('role', 'group');
    layer.setAttribute('aria-label', 'Advertisement');
    layer.innerHTML = `
      <span class="fb-cover-ad-tag">Ad</span>
      ${videoAd
        ? '<video class="fb-cover-ad-media" playsinline preload="auto"></video>'
        : `<img class="fb-cover-ad-media" src="${escapeHtml(fbImageUrl(ad.media_url, 1200))}" alt="${escapeHtml(ad.title || 'Advertisement')}">`}
      ${ad.title ? `<span class="fb-cover-ad-title">${escapeHtml(ad.title)}</span>` : ''}
      ${adActions(ad, 'fb-cover-ad-contact')}`;

    // The clip was pulled while the profile was still painting, so the ad takes
    // that element as it is: its first frame is already decoded and it starts at
    // once, with nothing downloaded a second time
    let adMedia = layer.querySelector('.fb-cover-ad-media');
    if (videoAd) {
      if (coverWarm.el && coverWarm.adId === String(ad.id)) {
        const ready = coverWarm.el;
        coverWarm = { adId: null, el: null };
        adMedia.replaceWith(ready);
        adMedia = ready;
      } else {
        // A clip prepared for another ad would only take the connection this
        // ad needs, so it is let go
        releaseCoverWarm();
      }
    }
    let slotTimer = 0;    // the ad's 30-second turn on the cover
    let watchdog = 0;     // drops an ad whose clip never starts
    // The ad leaves the page flow for a bar pinned under the top bar, so it
    // keeps playing and stays in view while the page scrolls; the spacer keeps
    // the page from jumping and gives pin() the cover's own column to line up
    // with
    const spacer = document.createElement('div');
    spacer.className = 'fb-cover-ad-spacer';
    spacer.style.height = cover.offsetHeight + 'px';
    cover.parentElement.insertBefore(spacer, cover);
    const topbar = document.querySelector('.fb-topbar');
    // The ad's own shape, once its picture or clip is known
    let shape = 0;
    // Pinned under the top bar and laid over the cover's own column — never
    // centred on the window, which is off by the side rail — so the ad and its
    // labels stay on the cover at every width
    function pin() {
      const top = topbar ? topbar.getBoundingClientRect().height : 0;
      const slot = spacer.getBoundingClientRect();
      const cap = window.innerHeight * 0.42;
      const ratio = shape || 16 / 9;
      cover.style.top = top + 'px';
      cover.style.left = slot.left + 'px';
      cover.style.width = slot.width + 'px';
      cover.style.height = Math.min(slot.width / ratio, cap) + 'px';
    }
    window.addEventListener('resize', pin);

    function fit() {
      const width = adMedia.videoWidth || adMedia.naturalWidth;
      const height = adMedia.videoHeight || adMedia.naturalHeight;
      if (width && height) {
        shape = width / height;
        pin();
      }
    }

    let finished = false;
    const holdMark = {};    // marks this ad as the one holding the page
    let heldHere = false;

    function restore(failed) {
      if (finished) return;
      finished = true;
      clearTimeout(slotTimer);
      clearTimeout(watchdog);
      if (heldHere) releaseScroll(holdMark);
      layer.remove();
      spacer.remove();
      cover.classList.remove('fb-cover--ad');
      cover.classList.remove('fb-cover--pinned');
      window.removeEventListener('resize', pin);
      ['top', 'left', 'width', 'height'].forEach(prop => cover.style.removeProperty(prop));
      if (ownCover && ownCover.tagName === 'VIDEO') ownCover.play().catch(() => {});
      if (onEnd) onEnd(!!failed);
    }

    cover.classList.add('fb-cover--ad');
    cover.classList.add('fb-cover--pinned');
    // Only once it is fixed does the measured box mean the right thing
    pin();
    cover.appendChild(layer);
    bindChatButtons(layer);
    // The first cover ad on this page holds the page still until it ends — a
    // clip only from the moment it is actually running, so a slow start never
    // leaves the page frozen on a still frame
    if (!holdUsed && !videoAd) {
      holdUsed = true;
      heldHere = true;
      holdScroll(holdMark, cover, COVER_AD_MS);
    }
    if (ownCover && ownCover.tagName === 'VIDEO') ownCover.pause();

    if (videoAd) {
      adMedia.addEventListener('loadedmetadata', fit, { once: true });
      // A clip shorter than the 30-second turn loops to fill it; a longer one is
      // cut when the next ad takes over
      adMedia.loop = true;
      // The turn starts with the clip, so a blocked sound start does not eat
      // into the ad's 30 seconds; a lone ad keeps playing without a turn timer
      adMedia.addEventListener('playing', () => {
        clearTimeout(watchdog);
        // The clip is running now, so the page can be held still while it
        // plays without ever sitting frozen on a still frame
        if (!holdUsed && !finished) {
          holdUsed = true;
          heldHere = true;
          holdScroll(holdMark, cover, HOLD_MAX_MS);
        }
        if (repeat || slotTimer) return;
        slotTimer = setTimeout(() => restore(), COVER_AD_MS);
      });
      const coverPoster = adPoster(ad);
      if (coverPoster) adMedia.setAttribute('poster', coverPoster);
      // A clip pulled ahead keeps the address it was loaded with: setting the
      // same one again would throw its buffered bytes away and start it over
      if (!adMedia.getAttribute('src')) adMedia.src = adVideoSrc(ad);
      // Google's own address carries the clip, so a play of an ad costs the
      // deployment no bytes; a browser that refuses it gets the same clip
      // through the app, which is the only copy that crosses the deployment
      let swapped = false;
      const throughApp = () => {
        const drive = /^\/api\/drive\/media\/([A-Za-z0-9_-]+)$/.exec(String(ad.media_url || ''));
        if (!drive || swapped) return;
        swapped = true;
        const proxy = '/api/drive/media/' + drive[1];
        // The page's own clip fallback may have swapped the address already
        if (adMedia.getAttribute('src') !== proxy) {
          adMedia.src = proxy;
          adMedia.load();
        }
        playWithSound(adMedia, {});
      };
      // A refused address is not the end of the ad: the app's own copy is asked
      // for instead, and only an ad whose clip never starts is dropped
      adMedia.addEventListener('error', throughApp);
      watchdog = setTimeout(() => { if (adMedia.paused) restore(true); }, 12000);
      // The ad plays with its sound on from its first frame: a browser that
      // refuses a sounding start runs it silently and brings the sound up at
      // the member's first tap, with no button to press
      playWithSound(adMedia, { onFail: throughApp });
    } else {
      if (adMedia.complete) fit();
      else adMedia.addEventListener('load', fit, { once: true });
      adMedia.addEventListener('error', () => restore(true), { once: true });
      // An image ad keeps the same 30-second turn as a clip; a lone ad stays up
      if (!repeat) slotTimer = setTimeout(() => restore(), COVER_AD_MS);
    }
  }

  // Called by the profile pages once the cover is painted: the ads take turns
  // and start over, so the cover keeps showing an ad for as long as the page is
  // open (only when there is no cover ad at all does the member's own cover show)
  function mountCover(cover, ownerId) {
    if (!cover) return Promise.resolve();
    holdUsed = false;
    return load().then(() => {
      if (!cover.isConnected || cover.querySelector('.fb-cover-ad')) return;
      const failed = new Set();

      function next() {
        if (!cover.isConnected) return;
        const list = coverAds(ownerId).filter(ad => !failed.has(String(ad.id)));
        if (!list.length) return;
        // A cover ad keeps playing: one that is past its play count or still in
        // its repeat gap starts over instead of handing the cover back
        const ready = list.filter(ad => waitFor(ad) === 0);
        const pick = ready.length ? ready : list;
        const ad = pick[cursor++ % pick.length];
        markPlayed(ad);
        // Every approved ad takes its own 30-second turn on the cover, image or
        // clip, so several ads alternate for as long as the profile is open
        paintCoverAd(cover, ad, failedAd => {
          if (failedAd) failed.add(String(ad.id));
          next();
        }, list.length === 1);
        // The ad that follows starts coming down while this one plays, so its
        // turn opens on its first frame instead of on a black box. It is picked
        // the way the next turn will pick it, once this ad's count has moved on
        const upcoming = coverAds(ownerId).filter(item => !failed.has(String(item.id)));
        const nextReady = upcoming.filter(item => waitFor(item) === 0);
        const nextPick = nextReady.length ? nextReady : upcoming;
        const after = nextPick.length ? nextPick[cursor % nextPick.length] : null;
        if (after && String(after.id) !== String(ad.id) && isVideoAd(after)) warmCover(after);
      }

      next();
    });
  }

  // A cover ad is prepared before the profile paints: the ads are read as soon
  // as this script runs and the cover's clip starts coming down, so the cover
  // shows a moving clip at once instead of a still frame
  function prepareCover() {
    if (!/^#\/(App(\/|$)|u\/)/.test(location.hash || '')) return;
    load().then(() => {
      const first = coverAds(null).filter(isVideoAd)[0];
      if (first) warmCover(first);
    });
  }
  prepareCover();

  return {
    load,
    mountCover,
    // Called after the admin changes an ad, so the next video uses the new list
    refresh() {
      loading = null;
      pool = [];
      playedAds = new Map();
      releaseWarm();
      return load();
    }
  };
})();
