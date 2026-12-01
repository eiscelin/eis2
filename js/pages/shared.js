// Shared helpers + the Facebook-style app shell used by every signed-in page
var Pages = window.Pages || {};

function fbEscape(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// The name shown under a profile picture or video: the first and last name
// collected for verification win, then the full name, then the handle
function fbDisplayName(user) {
  if (!user) return 'Member';
  const full = [user.first_name, user.middle_name, user.last_name]
    .map(part => String(part || '').trim())
    .filter(Boolean)
    .join(' ');
  return full || user.full_name || user.username || 'Member';
}

// Followers are the member's friends — an accepted friend request is a follow,
// so there is no follow button and no separate follower list. Every profile
// shows at least 10,000 followers and 20,000 views; a member who passes either
// number shows the exact count instead (10,234 followers / 20,002 views).
var FB_FOLLOWER_FLOOR = 10000;
var FB_VIEW_FLOOR = 20000;

function fbStatCount(value, floor) {
  const n = Number(value) || 0;
  return Math.max(n, floor).toLocaleString('en-US');
}

function fbFollowerLabel(count, views) {
  return fbStatCount(count, FB_FOLLOWER_FLOOR) + ' followers / '
    + fbStatCount(views, FB_VIEW_FLOOR) + ' views';
}

// The cover of members who have not picked one yet. The banner itself is painted
// by CSS on .fb-cover--default, so a cover that fails to load never leaves a
// broken picture in the header — not even while the banner file is still coming
var FB_DEFAULT_COVER = '/img/default-cover.jpg';

// A stored cover that will not load (an old Cloudinary link) shows the banner
function fbCoverFallback(el) {
  const cover = el.closest('.fb-cover');
  el.onerror = null;
  el.remove();
  if (!cover) return;
  cover.classList.add('fb-cover--default');
  cover.classList.remove('fb-cover--media');
  cover.querySelector('.fb-cover-expand')?.remove();
}

function fbAvatar(name, cls) {
  const initial = ((name || '?').trim()[0] || '?').toUpperCase();
  return `<span class="fb-avatar ${cls || ''}">${initial}</span>`;
}

// Shareable link to a member's profile page
function fbProfileLink(username) {
  return location.origin + location.pathname + '#/u/' + encodeURIComponent(username || '');
}

// Opens the device share sheet, or copies the link
async function fbShareLink(link, title) {
  try {
    if (navigator.share) {
      await navigator.share({ title: title || document.title, url: link });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return;
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(link);
      showToast('Profile link copied', 'success');
      return;
    }
  } catch (e) { /* fall through to showing the link */ }
  showToast('Profile link: ' + link, '', 6000);
}

function fbBrand() {
  return window.BRAND || { name: 'MeDay', initial: 'M', logo: '/img/meday-logo.png', tagline: '' };
}

// Brand mark: the logo image, or the initial as a fallback
function fbBrandMark() {
  const brand = fbBrand();
  if (brand.logo) {
    return `<img class="brand-mark" src="${fbEscape(brand.logo)}" alt="" aria-hidden="true">`;
  }
  return fbEscape(brand.initial);
}

// Section icons: drawn glyphs that take the surrounding color, so a tab reads
// white when idle and vivid blue when open (emoji fallback for anything else)
const FB_NAV_GLYPHS = {
  home: '<svg class="fb-nav-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M11.3 3.3a1.1 1.1 0 0 1 1.4 0l8 6.6a1 1 0 0 1-.6 1.8h-1.2v7.2a1.1 1.1 0 0 1-1.1 1.1h-3.6v-5a1.2 1.2 0 0 0-1.2-1.2h-2a1.2 1.2 0 0 0-1.2 1.2v5H6.2a1.1 1.1 0 0 1-1.1-1.1v-7.2H3.9a1 1 0 0 1-.6-1.8Z"/></svg>',
  ads: '<svg class="fb-nav-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4 12.6h3.6V20H4Zm6.2-8.6h3.6v16h-3.6Zm6.2 5h3.6V20h-3.6Z"/></svg>',
  friends: '<svg class="fb-nav-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M16 11a3.2 3.2 0 1 0-3.2-3.2A3.2 3.2 0 0 0 16 11Zm-8 0a3.2 3.2 0 1 0-3.2-3.2A3.2 3.2 0 0 0 8 11Zm0 1.8c-3.1 0-5.6 1.6-5.6 3.6v1.1h7.1v-1.1c0-1 .5-1.9 1.4-2.7a11 11 0 0 0-2.9-.9Zm8 0c-.6 0-1.2.06-1.7.18a4.2 4.2 0 0 1 1.5 3.3v1.1h6.2v-1.1c0-1.9-2.5-3.5-6-3.5Z"/></svg>',
  profile: '<svg class="fb-nav-svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4Zm0 2c-4.2 0-7.6 2.1-7.6 4.7v1.3h15.2v-1.3c0-2.6-3.4-4.7-7.6-4.7Z"/></svg>'
};
function fbNavIcon(item) {
  return FB_NAV_GLYPHS[item.id] || item.icon;
}

// Account background: the picture the signed-in member chose shows behind every
// page. The layer lives on <body>, so it survives every route change.
function fbPaintPageBackground(url) {
  // A phone only needs a screen-sized copy: the stored picture stays as it was,
  // but the layer paints a smaller one so the page never labours behind it
  const picture = fbImageUrl(String(url || '').trim(), 1600);
  let layer = document.getElementById('fbPageBg');
  if (!picture) {
    if (layer) layer.remove();
    document.body.classList.remove('has-page-bg');
    return;
  }
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'fbPageBg';
    layer.className = 'page-bg';
    layer.setAttribute('aria-hidden', 'true');
    document.body.insertBefore(layer, document.body.firstChild);
  }
  layer.style.backgroundImage = 'url("' + picture.replace(/"/g, '%22') + '")';
  document.body.classList.add('has-page-bg');
}

// Cloudinary can hand out a smaller copy of the same picture, so a feed on a
// phone downloads a fraction of the bytes and still looks right on screen
function fbImageUrl(url, width) {
  const src = String(url || '');
  // A photo kept in Google Drive is asked for as a thumbnail of the slot's
  // width, so the feed never pulls the full-size original
  const drive = /^\/api\/drive\/media\/([A-Za-z0-9_-]+)$/.exec(src);
  if (drive) {
    return 'https://drive.google.com/thumbnail?id=' + drive[1] + '&sz=w' + (width || 1200);
  }
  if (!width || !/res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(src)) return src;
  if (/\/image\/upload\/[^/]*(f_auto|q_auto|w_\d)/.test(src)) return src;
  // The slot's own width, never wider than a phone draws cheaply
  let w = width;
  // A phone draws every slot in a narrow column, so a 960px copy is already
  // sharp there and arrives far sooner over mobile data
  if (w && window.innerWidth < 700) w = Math.min(w, 960);
  return src.replace('/image/upload/', '/image/upload/f_auto,q_auto,c_limit,w_' + w + '/');
}

// The same for a video: Cloudinary re-encodes it at the width the card shows
// and at automatic quality, so a phone pulls a fraction of the original bytes
// before the first frame plays
//
// A clip kept in Drive plays through the app's own route. Handing the player
// Drive's address plays nothing: Google answers a cross-site media request from
// a browser with a 403. An absolute Drive address kept by an older upload is
// mapped back to that route too.
function fbDriveVideoUrl(id) {
  return '/api/drive/media/' + id;
}

function fbVideoUrl(url, width) {
  const src = String(url || '');
  const drive = /^\/api\/drive\/media\/([A-Za-z0-9_-]+)$/.exec(src);
  if (drive) return fbDriveVideoUrl(drive[1]);
  const absolute = /^https:\/\/drive\.usercontent\.google\.com\/download\?id=([A-Za-z0-9_-]+)/.exec(src);
  if (absolute) return fbDriveVideoUrl(absolute[1]);
  if (!/res\.cloudinary\.com\/[^/]+\/video\/upload\//.test(src)) return src;
  if (/\/video\/upload\/[^/]*(q_auto|w_\d|f_auto)/.test(src)) return src;
  let w = width;
  // A phone plays a clip in a narrow column: 720px starts playing a whole lot
  // sooner than the wide desktop copy
  if (w && window.innerWidth < 700) w = Math.min(w, 720);
  const params = 'q_auto,f_auto' + (w ? ',c_limit,w_' + w : '');
  return src.replace('/video/upload/', '/video/upload/' + params + '/');
}

// A still frame of a Cloudinary video, so a card shows its picture at once and
// nobody downloads a clip just to look at it
function fbVideoPoster(url, width) {
  const clean = String(url || '').split('#')[0];
  // A video kept in the owner's Drive is served through the app server, which
  // has no frame to give: Drive's own thumbnail for the same file does, so the
  // card still shows a picture instead of a black box until it is played
  const drive = /^\/api\/drive\/media\/([A-Za-z0-9_-]+)$/.exec(clean);
  if (drive) return 'https://drive.google.com/thumbnail?id=' + drive[1] + '&sz=w' + (width || 720);
  const match = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/video\/upload\/)(?:[^/]+\/)?([^/]+)$/.exec(clean);
  if (!match) return '';
  const name = match[2].replace(/\.[a-z0-9]+$/i, '') + '.jpg';
  const w = width || 720;
  return match[1] + 'so_0,w_' + w + ',q_auto/' + name;
}

// A clip picked on a phone sometimes arrives with no type at all (an Android
// file manager, a converted clip), so the name's extension decides too — a
// video must never be held to the 20 MB photo limit.
function fbFileIsVideo(file) {
  const type = String((file && file.type) || '');
  if (type && type !== 'application/octet-stream') return type.indexOf('video/') === 0;
  return /\.(mp4|mov|m4v|webm|ogv|3gp|mkv|avi)$/i.test(String((file && file.name) || ''));
}

// Loads a page script the first time that page is opened, so members who never
// visit it never download it
const fbLoadedScripts = {};
function fbLoadScript(src) {
  if (!fbLoadedScripts[src]) {
    fbLoadedScripts[src] = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        delete fbLoadedScripts[src];
        reject(new Error('Could not load ' + src));
      };
      document.head.appendChild(script);
    });
  }
  return fbLoadedScripts[src];
}

// The accepted friends of one member, asked for once per page load: the feed,
// the stories row and the posts all need the same list
let fbFriendIdsCache = null;
document.addEventListener('friends:changed', () => { fbFriendIdsCache = null; });
function fbFriendIds(userId) {
  const id = String(userId || '');
  if (!sb || !id) return Promise.resolve(null);
  if (fbFriendIdsCache && fbFriendIdsCache.id === id) return fbFriendIdsCache.promise;
  const promise = sb.from('friend_requests')
    .select('sender_id, receiver_id')
    .eq('status', 'accepted')
    .or(`sender_id.eq.${id},receiver_id.eq.${id}`)
    .then(({ data, error }) => {
      if (error) return null;
      const ids = new Set();
      (data || []).forEach(row => {
        ids.add(String(String(row.sender_id) === id ? row.receiver_id : row.sender_id));
      });
      return ids;
    })
    .catch(() => null);
  fbFriendIdsCache = { id, promise };
  return promise;
}

function showToast(msg, type = '', ms = 3000) {
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

function emptyState(icon, msg) {
  return `<div class="empty-state"><div class="icon">${icon}</div><p>${msg}</p></div>`;
}

// Ads only carry contact details once 029_ad_contact.sql has run, so the forms
// check the columns before sending them
let fbAdsContactReady = null;
async function fbAdsHaveContact() {
  if (fbAdsContactReady !== null) return fbAdsContactReady;
  if (typeof sb === 'undefined' || !sb) return false;
  const { error } = await sb.from('ads').select('contact_type').limit(1);
  fbAdsContactReady = !error;
  return fbAdsContactReady;
}

// How long an image ad stays on screen only saves once 030_ad_image_seconds.sql
// has run, so the forms check the column before sending it
let fbAdsTimingReady = null;
async function fbAdsHaveImageSeconds() {
  if (fbAdsTimingReady !== null) return fbAdsTimingReady;
  if (typeof sb === 'undefined' || !sb) return false;
  const { error } = await sb.from('ads').select('image_seconds').limit(1);
  fbAdsTimingReady = !error;
  return fbAdsTimingReady;
}

// What an ad keeps for its contact buttons: a dialable number, or the
// advertiser's Facebook page address
function fbAdContactValue(type, value) {
  const raw = String(value || '').trim();
  if (type === 'mobile') return raw.replace(/[^\d+]/g, '');
  if (/^https?:\/\//i.test(raw)) return raw;
  if (/^(www\.)?(facebook\.com|fb\.com|m\.me)\//i.test(raw)) return 'https://' + raw;
  return 'https://www.facebook.com/' + raw.replace(/^@/, '');
}

function fmtDate(d) {
  return d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
}

// Shrink a photo in the browser before uploading it (longest side capped)
function shrinkImage(file, maxSide = 1400) {
  // Nothing is uploaded with a side over 1600px: a phone sends a fraction of
  // the bytes, and every slot in the app still shows it sharp
  maxSide = Math.min(maxSide || 1400, 1600);
  // A phone picture is often 50 megapixels, and decoding one whole is what
  // makes a phone stop answering. A big file is decoded straight down to the
  // size that is kept; anything smaller takes the plain resize.
  if (file.size > 1200 * 1024 && typeof createImageBitmap === 'function') {
    return shrinkImageWhileDecoding(file, maxSide).catch(() => shrinkImageFromElement(file, maxSide));
  }
  return shrinkImageFromElement(file, maxSide);
}

function canvasToJpeg(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(
    blob => (blob ? resolve(blob) : reject(new Error('that file is not an image'))), 'image/jpeg', 0.82
  ));
}

// The browser scales the picture while it decodes it, so a 50 megapixel photo
// never has to be held whole in memory
async function shrinkImageWhileDecoding(file, maxSide) {
  let bitmap = await createImageBitmap(file, {
    resizeWidth: maxSide, resizeQuality: 'high', imageOrientation: 'from-image'
  });
  // resizeWidth caps the width; a tall picture is then capped on its height
  if (bitmap.height > maxSide) {
    const shorter = await createImageBitmap(bitmap, { resizeHeight: maxSide, resizeQuality: 'high' });
    bitmap.close();
    bitmap = shorter;
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvasToJpeg(canvas);
}

function shrinkImageFromElement(file, maxSide) {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(objectUrl);
      canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('that file is not an image'))), 'image/jpeg', 0.85);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('that file is not an image'));
    };
    img.src = objectUrl;
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('could not read that image'));
    reader.readAsDataURL(blob);
  });
}

// App shell: top bar, left rail (desktop), bottom tab bar (mobile)
function appShell(el, user, navItems, renderContent, startTab) {
  const brand = fbBrand();
  const displayName = user.full_name || user.username;
  const mobileItems = navItems.slice(0, 4);
  const overflowItems = navItems.slice(4);

  el.innerHTML = `
    <div class="fb-shell">
      <header class="fb-topbar">
        <div class="fb-topbar-left">
          <button class="fb-logo" id="fbLogo" type="button" title="${brand.name}" aria-label="${brand.name}">${fbBrandMark()}</button>
          <button class="fb-search" id="fbSearch" type="button" title="Search" aria-label="Search ${brand.name}">
            <span aria-hidden="true">🔍</span>
            <span class="fb-search-hint">Search ${brand.name}</span>
          </button>
        </div>
        <nav class="fb-topbar-center" id="fbTopNav" aria-label="Sections"></nav>
        <div class="fb-topbar-slot" id="fbSupportSlot"></div>
        <div class="fb-topbar-right">
          <button class="fb-icon-btn fb-notif-btn" id="fbFriendsBtn" type="button" title="Friend requests" aria-label="Friend requests" aria-expanded="false"><svg class="fb-bell" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><defs><linearGradient id="fbBellSilver" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="38%" stop-color="#e7ecf2"/><stop offset="62%" stop-color="#9aa7b4"/><stop offset="82%" stop-color="#d5dde6"/><stop offset="100%" stop-color="#f7fafc"/></linearGradient></defs><path fill="url(#fbBellSilver)" d="M12 2.6a6.1 6.1 0 0 0-6.1 6.1v3.5l-1.35 2.7A1.15 1.15 0 0 0 5.58 16.7h12.84a1.15 1.15 0 0 0 1.03-1.8l-1.35-2.7V8.7A6.1 6.1 0 0 0 12 2.6Z"/><path fill="url(#fbBellSilver)" d="M9.4 18.1h5.2a2.6 2.6 0 0 1-5.2 0Z"/></svg><span class="fb-notif-badge" id="fbFriendsBadge" hidden>0</span></button>
          <button class="fb-user-btn" id="fbUserBtn" type="button" title="My profile" aria-label="My profile">${fbAvatar(displayName, 'fb-avatar-sm')}</button>
          <button class="fb-icon-btn fb-burger" id="fbBurger" type="button" title="Menu" aria-label="Menu">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
              <path d="M4 7h16M4 12h16M4 17h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
            </svg>
          </button>
        </div>
      </header>
      <div class="fb-body">
        <aside class="fb-rail">
          <div class="fb-rail-user">
            ${fbAvatar(displayName)}
            <div>
              <div class="name">${displayName}</div>
              <div class="meta">@${user.username}</div>
            </div>
          </div>
          <nav id="sidebarNav"></nav>
          <button class="fb-rail-item" id="railLogout" type="button">
            <span class="fb-rail-icon" aria-hidden="true">⏻</span><span>Log out</span>
          </button>
        </aside>
        <main class="fb-main" id="dashMain"></main>
      </div>
      <nav class="fb-bottom-nav" id="fbBottomNav" aria-label="Sections"></nav>
    </div>
  `;

  // A member waiting for approval browses in read-only mode; this says why
  if (window.fbApprovalPending) {
    const bar = document.createElement('div');
    bar.className = 'fb-approval-bar';
    bar.innerHTML = `
      <span class="fb-approval-icon" aria-hidden="true">⏳</span>
      <div class="fb-approval-text">
        <strong>Waiting for admin approval</strong>
        <span>Look around all you like — uploading, posting, commenting, reacting and messaging unlock once an admin approves your profile picture or video.</span>
      </div>
      <button class="fb-btn fb-btn-primary" type="button" id="approvalCheck">Check again</button>`;
    el.querySelector('.fb-topbar').insertAdjacentElement('afterend', bar);
    bar.querySelector('#approvalCheck').addEventListener('click', () => Pages.app(el));
  }

  const nav = el.querySelector('#sidebarNav');
  const topNav = el.querySelector('#fbTopNav');
  const bottomNav = el.querySelector('#fbBottomNav');
  const main = el.querySelector('#dashMain');
  let menuBtn = null;

  function select(id) {
    if (!navItems.some(t => t.id === id)) return;
    el.querySelectorAll('.fb-rail-item[data-tab], .fb-tab[data-tab], .fb-bottom-item[data-tab]')
      .forEach(x => x.classList.toggle('active', x.dataset.tab === id));
    if (menuBtn) menuBtn.classList.toggle('active', overflowItems.some(i => i.id === id));
    main.classList.toggle('fb-main--flush', id === 'profile');
    window.__appSearchHandler = null;
    // Bouncy transition on every tab swap
    main.classList.remove('fb-tab-enter');
    void main.offsetWidth; // restart the animation
    main.classList.add('fb-tab-enter');
    renderContent(main, id);
    if (window.innerWidth <= 900) window.scrollTo({ top: 0 });
  }

  navItems.forEach(item => {
    const a = document.createElement('button');
    a.type = 'button';
    a.dataset.tab = item.id;
    a.className = 'fb-rail-item';
    a.innerHTML = `<span class="fb-rail-icon" aria-hidden="true">${fbNavIcon(item)}</span><span>${item.label}</span>`;
    a.addEventListener('click', () => select(item.id));
    nav.appendChild(a);
  });

  navItems.slice(0, 4).forEach(item => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tab = item.id;
    b.className = 'fb-tab';
    b.title = item.label;
    b.setAttribute('aria-label', item.label);
    b.innerHTML = fbNavIcon(item);
    b.addEventListener('click', () => select(item.id));
    topNav.appendChild(b);
  });

  mobileItems.forEach(item => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tab = item.id;
    b.className = 'fb-bottom-item';
    b.innerHTML = `<span class="ico" aria-hidden="true">${fbNavIcon(item)}</span><span>${item.label}</span>`;
    b.addEventListener('click', () => select(item.id));
    bottomNav.appendChild(b);
  });

  // Mobile "Menu" holds overflow sections and log out
  const sheet = document.createElement('div');
  sheet.className = 'fb-more-sheet';
  sheet.innerHTML = `
    ${overflowItems.map(item => `<button type="button" class="fb-rail-item" data-tab="${item.id}">
      <span class="fb-rail-icon" aria-hidden="true">${fbNavIcon(item)}</span><span>${item.label}</span></button>`).join('')}
    <button type="button" class="fb-rail-item" id="sheetLogout">
      <span class="fb-rail-icon" aria-hidden="true">⏻</span><span>Log out</span>
    </button>`;
  el.querySelector('.fb-shell').appendChild(sheet);
  sheet.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => { sheet.classList.remove('open'); select(btn.dataset.tab); });
  });
  sheet.querySelector('#sheetLogout').addEventListener('click', () => Auth.logout());

  const menu = document.createElement('button');
  menu.type = 'button';
  menu.className = 'fb-bottom-item';
  menu.innerHTML = '<span class="ico" aria-hidden="true">☰</span><span>Menu</span>';
  menu.addEventListener('click', () => sheet.classList.toggle('open'));
  bottomNav.appendChild(menu);
  menuBtn = menu;

  el.addEventListener('click', (e) => {
    if (!sheet.contains(e.target) && !menu.contains(e.target)) sheet.classList.remove('open');
  });

  // The top bar search opens the Facebook-style search panel
  if (window.AppSearch) window.AppSearch.mount(el.querySelector('.fb-shell'), user);

  el.querySelector('#fbLogo').addEventListener('click', () => select(navItems[0].id));
  el.querySelector('#fbUserBtn').addEventListener('click', () => select('profile'));
  el.querySelector('#fbBurger').addEventListener('click', () => {
    if (window.openAppMenu) window.openAppMenu({ user, onSelect: select });
  });
  el.querySelector('#railLogout').addEventListener('click', () => Auth.logout());

  select(navItems.some(i => i.id === startTab) ? startTab : navItems[0].id);

  // Mount the Messenger-style chat widget once
  if (!document.getElementById('chatWidget')) {
    const chatContainer = document.createElement('div');
    chatContainer.id = 'chatWidget';
    document.body.appendChild(chatContainer);
    if (window.ChatWidget) {
      window.ChatWidget(chatContainer, user);
      if (window.ChatWidget.openWith) window.fbChat = window.ChatWidget;
    }
  }

  // Friend requests and replies to my comments arrive in the bell of the top bar
  if (window.Friends) window.Friends.mountBell(el.querySelector('.fb-shell'), user);
  if (window.CommentNotif) window.CommentNotif.mount(el.querySelector('.fb-shell'), user);
}

window.Pages = Pages;
