// Facebook-style account page — shared "My Profile" tab for every dashboard
var Pages = window.Pages || {};

function fbRoleLabel(role) {
  return ({
    admin: 'Administrator',
    member: 'Member'
  })[role] || role || 'Member';
}

Pages.profileTab = function(main, user) {
  const name = fbDisplayName(user);

  const brand = fbBrand();
  let avatarUrl = user.avatar_url || '';
  let coverUrl = user.cover_url || '';
  let mediaSaving = false;
  const isVideo = url => /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(String(url));

  // The heading under the picture or video: first and last name when known
  function paintName() {
    const heading = main.querySelector('.fb-profile-name');
    if (heading) heading.textContent = fbDisplayName(user);
  }

  // Tells the owner that a picture or video is waiting for an admin
  function paintMediaNote() {
    const note = main.querySelector('#pfMediaNote');
    if (!note) return;
    const lines = [];
    if (user.avatar_review_status === 'pending') lines.push('⏳ Profile picture waiting for admin approval');
    else if (user.avatar_review_status === 'rejected') lines.push('⚠️ Profile picture was declined — choose another');
    if (user.cover_review_status === 'pending') lines.push('⏳ Cover waiting for admin approval');
    else if (user.cover_review_status === 'rejected') lines.push('⚠️ Cover was declined — choose another');
    note.innerHTML = lines.map(line => `<span>${fbEscape(line)}</span>`).join('');
    note.hidden = !lines.length;
  }

  // An approval is stored in the database, not in the session saved on this
  // device. Read the media again when the profile opens, so an approved picture
  // or video replaces the old one on a phone that has stayed logged in.
  async function syncProfileMedia() {
    if (!sb || !user.id || mediaSaving) return;
    try {
      const { data } = await sb.from('users')
        .select('avatar_url, cover_url, avatar_review_status, cover_review_status, full_name, first_name, middle_name, last_name, phone')
        .eq('id', user.id)
        .single();
      if (!data || mediaSaving) return;
      const nextAvatar = data.avatar_url || '';
      const nextCover = data.cover_url || '';
      const changed = nextAvatar !== avatarUrl || nextCover !== coverUrl;
      avatarUrl = nextAvatar;
      coverUrl = nextCover;
      Object.assign(user, {
        avatar_url: nextAvatar,
        cover_url: nextCover,
        avatar_review_status: data.avatar_review_status || 'none',
        cover_review_status: data.cover_review_status || 'none',
        full_name: data.full_name || '',
        first_name: data.first_name || '',
        middle_name: data.middle_name || '',
        last_name: data.last_name || '',
        phone: data.phone || ''
      });
      if (Auth.currentUser) {
        Object.assign(Auth.currentUser, {
          full_name: user.full_name,
          first_name: user.first_name,
          middle_name: user.middle_name,
          last_name: user.last_name,
          phone: user.phone
        });
        localStorage.setItem('chookee_user', JSON.stringify(Auth.currentUser));
      }
      if (changed) {
        paintAvatar();
        paintCover();
      }
      paintName();
      paintMediaNote();
      // The details form was drawn before this sync finished
      if (window.PersonalInfo && PersonalInfo.refresh) {
        PersonalInfo.refresh(main.querySelector('#pfPersonal'), user);
      }
    } catch { /* keep what the profile already shows */ }
  }

  // A profile picture can be a photo or a short video
  function avatarMedia(video) {
    const isVid = video === undefined ? isVideo(avatarUrl) : video;
    if (!avatarUrl) return fbBrandMark();
    return isVid
      ? `<video class="fb-avatar-img" src="${fbEscape(fbVideoUrl(avatarUrl, 240))}" autoplay muted loop playsinline preload="metadata"></video>`
      : `<img class="fb-avatar-img" src="${fbEscape(fbImageUrl(avatarUrl, 200))}" alt="${fbEscape(name)}" decoding="async">`;
  }

  main.innerHTML = `
    <div class="fb-profile">
      <div class="fb-cover${coverUrl ? ' fb-cover--media' : ' fb-cover--default'}" id="pfCover">
        ${coverUrl
          ? isVideo(coverUrl)
            ? `<video class="fb-cover-media" onerror="fbCoverFallback(this)" src="${fbEscape(fbVideoUrl(coverUrl, 1280))}"${fbVideoPoster(coverUrl, 1200) ? ` poster="${fbEscape(fbVideoPoster(coverUrl, 1200))}"` : ''} autoplay muted loop playsinline preload="metadata"></video>`
            : `<img class="fb-cover-media" onerror="fbCoverFallback(this)" src="${fbEscape(fbImageUrl(coverUrl, 1200))}" alt="" decoding="async">`
          : `<img class="fb-cover-media" src="${FB_DEFAULT_COVER}" alt="" decoding="async">`}
        ${coverUrl && isVideo(coverUrl)
          ? `<button class="fb-cover-expand" id="pfCoverExpand" type="button" aria-label="Play the whole video with sound" title="Play the whole video with sound">⤢</button>`
          : ''}
      </div>

      <div class="fb-profile-head">
        <div class="fb-avatar fb-profile-avatar" id="pfAvatar">${avatarMedia()}<button class="fb-avatar-edit" id="pfAvatarEdit" type="button" title="Change profile picture" aria-label="Change profile picture">📷</button>
        </div>
        <div class="fb-profile-id">
          <h1 class="fb-profile-name">${fbEscape(name)}</h1>
          <div class="fb-profile-meta">
            @${fbEscape(user.username)} · <span id="pfFollowerCount" class="fb-followers">…</span>
          </div>
          <div class="fb-media-note" id="pfMediaNote" hidden></div>
        </div>
        <div class="fb-profile-actions">
          <button class="fb-btn fb-btn-primary" id="pfEdit" type="button">✏️ Edit profile</button>
          <button class="fb-btn fb-btn-secondary" id="pfOverlay" type="button">✨ Overlay</button>
          <button class="fb-btn fb-btn-secondary" id="pfBackground" type="button">🖼️ Background</button>
          <button class="fb-btn fb-btn-secondary" id="pfShare" type="button">↗ Share profile</button>
          <button class="fb-btn fb-btn-secondary" id="pfLogout" type="button">⎋ Log out</button>
        </div>
      </div>

      <nav class="fb-profile-tabs" aria-label="Profile sections">
        <button class="fb-profile-tab active" data-ptab="all" type="button">All</button>
        <button class="fb-profile-tab" data-ptab="about" type="button">About</button>
        <button class="fb-profile-tab" data-ptab="photos" type="button">Photos</button>
        <button class="fb-profile-tab" data-ptab="info" type="button">My Information</button>
        <button class="fb-profile-tab" data-ptab="friends" type="button">Friends</button>
        <button class="fb-profile-tab" data-ptab="posts" type="button">Posts</button>
      </nav>

      <div class="fb-profile-cols">
        <div class="fb-col fb-col-left">
          <section class="fb-card" data-section="about" id="pfAbout">
            <div class="fb-card-head"><h3>Personal details</h3><span aria-hidden="true">🔒</span></div>
            <ul class="fb-detail-list">
              <li><span class="ico" aria-hidden="true">👤</span><span class="k">Username:</span> @${fbEscape(user.username)}</li>
              <li><span class="ico" aria-hidden="true">🔗</span><span class="k">Profile link:</span> <a href="#/u/${fbEscape(user.username)}">#/u/${fbEscape(user.username)}</a></li>
              <li><span class="ico" aria-hidden="true">🌐</span><span class="k">App:</span> ${fbEscape(brand.name)}</li>
            </ul>
          </section>

          <div id="pfGallery" data-section="photos"></div>

          <div id="pfPersonal" data-section="info"></div>

          <section class="fb-card" data-section="friends" id="pfFriends">
            <div class="fb-card-head"><h3>Friends</h3></div>
            <div class="fb-friends-grid" id="pfFriendsGrid">
              <div class="loading" style="grid-column:1/-1;padding:1rem;">Loading…</div>
            </div>
          </section>
        </div>

        <div class="fb-col fb-col-right">
          <section class="fb-card" data-section="people" id="pfPeople">
            <div class="fb-card-head"><h3>People You Know</h3></div>
            <div class="fb-people-search">
              <input type="search" id="pfPeopleSearch" placeholder="Search by username…" aria-label="Search people by username" autocomplete="off">
            </div>
            <div class="fb-people-scroll" id="pfPeopleList"></div>
          </section>

          <section class="fb-card" data-section="posts" id="pfPosts">
            <div class="fb-card-head"><h3>Posts</h3></div>
            <div id="pfComposer"></div>
            <div id="pfFeed">
              <div class="loading" style="padding:1rem;">Loading…</div>
            </div>
          </section>
        </div>
      </div>
    </div>
  `;

  // An approved cover ad from the admin takes the cover first
  if (window.Ads) window.Ads.mountCover(main.querySelector('#pfCover'), user.id);

  const sectionMap = {
    all: null,
    about: ['about'],
    photos: ['photos'],
    info: ['info'],
    friends: ['friends', 'people'],
    posts: ['posts']
  };

  function showTab(tab) {
    const allowed = sectionMap[tab];
    main.querySelectorAll('[data-section]').forEach(section => {
      // Personal details / password live only in the My Information tab, never in All
      const isInfo = section.dataset.section === 'info';
      const show = tab === 'all'
        ? !isInfo
        : (!allowed || allowed.includes(section.dataset.section));
      section.style.display = show ? '' : 'none';
    });
    // My Information is a full-width form, so it spans both columns
    const cols = main.querySelector('.fb-profile-cols');
    if (cols) cols.classList.toggle('fb-cols-single', tab === 'info' || tab === 'photos');
    // The Photos tab shows the whole gallery, not just the first nine
    const galleryCard = main.querySelector('.fb-gallery-card');
    if (galleryCard) galleryCard.classList.toggle('is-expanded', tab === 'photos');
    main.querySelectorAll('.fb-profile-tab').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.ptab === tab);
    });
  }

  main.querySelectorAll('.fb-profile-tab').forEach(btn => {
    btn.addEventListener('click', () => showTab(btn.dataset.ptab));
  });

  main.querySelector('#pfEdit').addEventListener('click', () => {
    showTab('info');
    const personal = main.querySelector('#pfPersonal');
    personal.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const first = personal.querySelector('input');
    if (first) setTimeout(() => first.focus({ preventScroll: true }), 350);
  });

  // The background setting sits in My Information: this button takes the member
  // straight to that card instead of making them hunt for the tab
  main.querySelector('#pfBackground').addEventListener('click', () => {
    showTab('info');
    const card = main.querySelector('#piBgCard');
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.add('pi-bg-flash');
    setTimeout(() => card.classList.remove('pi-bg-flash'), 1400);
  });

  main.querySelector('#pfShare').addEventListener('click', () => {
    fbShareLink(fbProfileLink(user.username), fbDisplayName(user));
  });

  main.querySelector('#pfLogout').addEventListener('click', () => Auth.logout());

  // ---------- Personal information (details + password) ----------

  if (window.PersonalInfo) {
    PersonalInfo.render(main.querySelector('#pfPersonal'), user, {
      onSaved: () => paintName()
    });
  }

  // ---------- Translucent overlay in front of the whole profile ----------

  // The admins decide whether members may set an overlay, and whether a cover
  // may be a video: with either setting off that feature leaves the profile
  const overlayBtn = main.querySelector('#pfOverlay');
  let coverVideoOn = true;
  let avatarVideoOn = true;
  if (sb) {
    sb.from('app_settings').select('key, value').in('key', ['overlay_button', 'cover_video', 'video_profile'])
      .then(({ data }) => {
        (data || []).forEach(row => {
          if (row.key === 'overlay_button' && row.value === 'false') overlayBtn.style.display = 'none';
          if (row.key === 'cover_video' && row.value === 'false') coverVideoOn = false;
          if (row.key === 'video_profile' && row.value === 'false') avatarVideoOn = false;
        });
      })
      .catch(() => {});
  }

  ProfileOverlay.paint(main.querySelector('.fb-profile'), user);

  main.querySelector('#pfOverlay').addEventListener('click', () => {
    ProfileOverlay.open(user, async values => {
      if (!sb) throw new Error('the database is not connected');
      const { error } = await sb.rpc('set_profile_overlay', {
        p_user_id: user.id,
        p_overlay_image_url: values.image || null,
        p_overlay_video_url: values.video || null,
        p_overlay_media: values.media,
        p_overlay_opacity: values.opacity,
        p_overlay_volume: values.volume
      });
      if (error) throw new Error(/set_profile_overlay/.test(error.message)
        ? 'Run 007_add_overlay_volume.sql in Supabase, then try again'
        : error.message);

      const saved = {
        overlay_image_url: values.image || null,
        overlay_video_url: values.video || null,
        overlay_media: values.media,
        overlay_opacity: values.opacity,
        overlay_volume: values.volume
      };
      Object.assign(user, saved);
      if (Auth.currentUser) {
        Object.assign(Auth.currentUser, saved);
        localStorage.setItem('chookee_user', JSON.stringify(Auth.currentUser));
      }
      ProfileOverlay.paint(main.querySelector('.fb-profile'), user);
      showToast(values.media === 'off' ? 'Profile overlay is off' : 'Profile overlay saved', 'success');
    });
  });

  // ---------- Profile picture + cover (image or video) ----------

  function paintAvatar(video) {
    main.querySelector('#pfAvatar').innerHTML = avatarMedia(video) +
      '<button class="fb-avatar-edit" id="pfAvatarEdit" type="button" title="Change profile picture" aria-label="Change profile picture">📷</button>';
  }

  function paintCover(video) {
    const cover = main.querySelector('#pfCover');
    cover.classList.toggle('fb-cover--media', !!coverUrl);
    cover.classList.toggle('fb-cover--default', !coverUrl);
    cover.querySelector('.fb-cover-media')?.remove();
    cover.querySelector('#pfCoverExpand')?.remove();
    if (!coverUrl) {
      cover.insertAdjacentHTML('afterbegin', `<img class="fb-cover-media" src="${FB_DEFAULT_COVER}" alt="">`);
      return;
    }
    const isVid = video === undefined ? isVideo(coverUrl) : video;
    cover.insertAdjacentHTML('afterbegin', isVid
      ? `<video class="fb-cover-media" onerror="fbCoverFallback(this)" src="${fbEscape(fbVideoUrl(coverUrl, 1280))}"${fbVideoPoster(coverUrl, 1200) ? ` poster="${fbEscape(fbVideoPoster(coverUrl, 1200))}"` : ''} autoplay muted loop playsinline preload="metadata"></video>`
      : `<img class="fb-cover-media" onerror="fbCoverFallback(this)" src="${fbEscape(fbImageUrl(coverUrl, 1200))}" alt="">`);
    if (isVid) {
      cover.insertAdjacentHTML('beforeend',
        '<button class="fb-cover-expand" id="pfCoverExpand" type="button" aria-label="Play the whole video with sound" title="Play the whole video with sound">⤢</button>');
    }

    const rect = framedRect(coverUrl);
    if (!rect) return;
    const media = cover.querySelector('.fb-cover-media');
    const apply = () => frameMedia(media, rect);
    if (isVid) {
      if (media.readyState >= 1) apply();
      else media.addEventListener('loadedmetadata', apply, { once: true });
    } else if (media.complete) {
      apply();
    } else {
      media.addEventListener('load', apply, { once: true });
    }
  }

  // Framing saved with a cover video: #f=x,y,w,h as fractions of the clip
  function framedRect(url) {
    const match = String(url).match(/#f=([\d.]+),([\d.]+),([\d.]+),([\d.]+)/);
    return match ? { x: +match[1], y: +match[2], w: +match[3], h: +match[4] } : null;
  }

  // Shows exactly the part of the video the owner framed
  function frameMedia(media, rect) {
    const cover = main.querySelector('#pfCover');
    const naturalW = media.videoWidth || media.naturalWidth;
    const naturalH = media.videoHeight || media.naturalHeight;
    const frameW = cover.clientWidth;
    const frameH = cover.clientHeight;
    if (!naturalW || !naturalH || !frameW || !frameH) return;
    const scale = Math.max(frameW / (rect.w * naturalW), frameH / (rect.h * naturalH));
    const width = naturalW * scale;
    const height = naturalH * scale;
    const left = Math.min(0, Math.max(frameW - width, -(rect.x * width) - (rect.w * width - frameW) / 2));
    const top = Math.min(0, Math.max(frameH - height, -(rect.y * height) - (rect.h * height - frameH) / 2));
    media.style.position = 'absolute';
    media.style.objectFit = 'fill';
    media.style.width = (width / frameW * 100) + '%';
    media.style.height = (height / frameH * 100) + '%';
    media.style.left = (left / frameW * 100) + '%';
    media.style.top = (top / frameH * 100) + '%';
  }

  // Cloudinary crops the photo down to exactly what the owner framed
  function cloudinaryCrop(url, rect) {
    const transform = `c_crop,w_${Math.round(rect.w)},h_${Math.round(rect.h)},x_${Math.round(rect.x)},y_${Math.round(rect.y)}`;
    return String(url).replace('image/upload/', 'image/upload/' + transform + '/');
  }

  // How long the picked clip runs, read before it is uploaded
  function coverVideoSeconds(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      const done = seconds => {
        clearTimeout(timer);
        URL.revokeObjectURL(url);
        resolve(seconds);
      };
      // A clip whose length the browser cannot read is left to the upload
      const timer = setTimeout(() => done(NaN), 4000);
      probe.onloadedmetadata = () => {
        if (isFinite(probe.duration) && probe.duration > 0) return done(probe.duration);
        // Some recordings report no length until the browser seeks past the end
        probe.ondurationchange = () => {
          if (isFinite(probe.duration) && probe.duration > 0) done(probe.duration);
        };
        probe.currentTime = 1e101;
      };
      probe.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('that video could not be read'));
      };
      probe.src = url;
    });
  }

  // Drag the photo or video to choose what shows and zoom to resize it
  async function openCoverEditor(file) {
    const video = fbFileIsVideo(file);
    let blob = file;
    if (!video) {
      try { blob = await shrinkImage(file, 2400); } catch { /* formats the browser cannot decode (HEIC) go up as they are */ }
    }
    const src = URL.createObjectURL(blob);

    const source = document.createElement(video ? 'video' : 'img');
    if (video) {
      source.muted = true;
      source.loop = true;
      source.playsInline = true;
      source.autoplay = true;
    }
    const decoded = await new Promise(resolve => {
      // a clip this browser cannot preview still uploads, just without framing
      const timer = setTimeout(() => resolve(false), 6000);
      const settle = ok => { clearTimeout(timer); resolve(ok); };
      if (video) source.onloadedmetadata = () => settle(true);
      else source.onload = () => settle(true);
      source.onerror = () => settle(false);
      source.src = src;
      if (video) source.play().catch(() => {});
    });
    const naturalW = video ? source.videoWidth : source.naturalWidth;
    const naturalH = video ? source.videoHeight : source.naturalHeight;
    if (!decoded || !naturalW || !naturalH) {
      URL.revokeObjectURL(src);
      return { blob: file };
    }

    const coverBox = main.querySelector('#pfCover');
    const ratio = (coverBox && coverBox.clientHeight) ? coverBox.clientWidth / coverBox.clientHeight : 3.1;
    const available = Math.min(((coverBox && coverBox.clientWidth) || 620), window.innerWidth - 64);
    const width = Math.max(240, Math.min(620, Math.round(available)));
    const height = Math.round(width / (ratio || 3.1));
    const base = Math.max(width / naturalW, height / naturalH);
    const zoomMax = 3;

    let zoom = 1;
    let dx = 0;
    let dy = 0;
    const size = () => ({ w: naturalW * base * zoom, h: naturalH * base * zoom });

    const overlay = document.createElement('div');
    overlay.className = 'cover-editor';
    overlay.innerHTML = `
      <div class="cover-editor-box">
        <h3>Position your cover</h3>
        <div class="cover-editor-frame" id="ceFrame" style="width:${width}px;height:${height}px"></div>
        <div class="cover-editor-controls">
          <span aria-hidden="true">−</span>
          <input id="ceZoom" type="range" min="1" max="${zoomMax}" step="0.01" value="1" aria-label="Zoom cover photo">
          <span aria-hidden="true">+</span>
        </div>
        <p class="cover-editor-hint">Drag to choose what shows, and zoom to resize it.</p>
        <div class="cover-editor-actions">
          <button class="fb-btn fb-btn-secondary" id="ceCancel" type="button">Cancel</button>
          <button class="fb-btn fb-btn-primary" id="ceSave" type="button">Save cover</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const frame = overlay.querySelector('#ceFrame');
    source.id = 'ceImg';
    frame.appendChild(source);
    const picture = source;

    function layout() {
      const { w, h } = size();
      dx = Math.min(0, Math.max(width - w, dx));
      dy = Math.min(0, Math.max(height - h, dy));
      picture.style.width = w + 'px';
      picture.style.height = h + 'px';
      picture.style.left = dx + 'px';
      picture.style.top = dy + 'px';
    }
    // start with the middle of the photo showing
    const start = size();
    dx = (width - start.w) / 2;
    dy = (height - start.h) / 2;
    layout();

    let grab = null;
    frame.addEventListener('pointerdown', e => {
      grab = { x: e.clientX - dx, y: e.clientY - dy };
      try { frame.setPointerCapture(e.pointerId); } catch { /* pointer capture is optional */ }
    });
    frame.addEventListener('pointermove', e => {
      if (!grab) return;
      dx = e.clientX - grab.x;
      dy = e.clientY - grab.y;
      layout();
    });
    const release = () => { grab = null; };
    frame.addEventListener('pointerup', release);
    frame.addEventListener('pointercancel', release);
    overlay.querySelector('#ceZoom').addEventListener('input', e => {
      // keep the middle of the frame in place while resizing
      const next = Number(e.target.value) || 1;
      const ratio = zoom / next;
      const keepX = (width / 2 - dx) * ratio;
      const keepY = (height / 2 - dy) * ratio;
      zoom = next;
      dx = width / 2 - keepX;
      dy = height / 2 - keepY;
      layout();
    });

    const finish = result => {
      overlay.remove();
      URL.revokeObjectURL(src);
      return result;
    };

    return new Promise(resolve => {
      overlay.querySelector('#ceCancel').addEventListener('click', () => resolve(finish(null)));
      overlay.querySelector('#ceSave').addEventListener('click', () => {
        const scale = base * zoom; // shown pixels per source pixel
        const rect = {
          x: Math.max(0, -dx / scale / naturalW),
          y: Math.max(0, -dy / scale / naturalH),
          w: Math.min(1, width / scale / naturalW),
          h: Math.min(1, height / scale / naturalH)
        };
        resolve(finish({ blob, crop: rect, size: { w: naturalW, h: naturalH } }));
      });
    });
  }

  // The first picture or video is approved by an admin, who checks it against
  // the member's first name, last name and mobile number. Those columns only
  // exist once 032_add_first_last_name.sql has run, so the question waits for
  // them instead of blocking a picture upload
  let identityReady = null;
  async function identitySupported() {
    if (identityReady !== null) return identityReady;
    if (!sb) return false;
    const { error } = await sb.from('users').select('first_name').limit(1);
    identityReady = !error;
    return identityReady;
  }

  // Already answered? The session on this device may not carry the columns, so
  // read them from the account the first time a picture is submitted
  async function identityOnFile() {
    if (user.first_name && user.last_name && user.phone) return true;
    if (!sb || !user.id) return false;
    const { data } = await sb.from('users')
      .select('first_name, middle_name, last_name, phone')
      .eq('id', user.id)
      .single();
    if (!data) return false;
    Object.assign(user, { first_name: data.first_name, middle_name: data.middle_name, last_name: data.last_name, phone: data.phone });
    return !!(data.first_name && data.last_name && data.phone);
  }

  function askIdentity() {
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.className = 'cover-editor';
      overlay.innerHTML = `
        <div class="cover-editor-box fb-identity" role="dialog" aria-label="Your name and mobile number">
          <h3>Before your picture is reviewed</h3>
          <div class="form-group">
            <label for="idFirst">First name <span class="req">*</span></label>
            <input id="idFirst" type="text" autocomplete="given-name" value="${fbEscape(user.first_name || '')}">
          </div>
          <div class="form-group">
            <label for="idMiddle">Middle name</label>
            <input id="idMiddle" type="text" autocomplete="additional-name" value="${fbEscape(user.middle_name || '')}">
          </div>
          <div class="form-group">
            <label for="idLast">Last name <span class="req">*</span></label>
            <input id="idLast" type="text" autocomplete="family-name" value="${fbEscape(user.last_name || '')}">
          </div>
          <div class="form-group">
            <label for="idMobile">Mobile number <span class="req">*</span></label>
            <input id="idMobile" type="tel" inputmode="tel" autocomplete="tel" value="${fbEscape(user.phone || '')}">
          </div>
          <p class="cover-editor-hint">Asked once — an admin checks these with your first profile picture or video.</p>
          <div class="cover-editor-actions">
            <button class="fb-btn fb-btn-secondary" id="idCancel" type="button">Cancel</button>
            <button class="fb-btn fb-btn-primary" id="idSave" type="button">Continue</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);
      const first = overlay.querySelector('#idFirst');
      const middle = overlay.querySelector('#idMiddle');
      const last = overlay.querySelector('#idLast');
      const mobile = overlay.querySelector('#idMobile');
      first.focus();
      const close = result => { overlay.remove(); resolve(result); };
      overlay.querySelector('#idCancel').addEventListener('click', () => close(null));
      overlay.querySelector('#idSave').addEventListener('click', () => {
        const first_name = first.value.trim();
        const middle_name = middle.value.trim();
        const last_name = last.value.trim();
        if (!first_name || !last_name) return showToast('Type your first and last name', 'error', 5000);
        if (mobile.value.replace(/\D/g, '').length < 7) return showToast('Type your mobile number', 'error', 5000);
        close({ first_name, middle_name, last_name, mobile: mobile.value.trim() });
      });
    });
  }

  async function saveMedia(kind, file, crop, cropSize) {
    if (!file) return;
    if (ReadOnlyMode.block('Uploading photos and videos')) return;
    // A profile picture goes to an admin, so the first one asks who the member is
    let identity = null;
    if (kind === 'avatar' && await identitySupported() && !(await identityOnFile())) {
      identity = await askIdentity();
      if (!identity) return;
    }
    const label = kind === 'avatar' ? 'profile picture' : 'cover';
    const video = fbFileIsVideo(file);
    const previous = kind === 'avatar' ? avatarUrl : coverUrl;
    const preview = URL.createObjectURL(file);

    // Show the picked file straight away so choosing it has a visible result
    if (kind === 'avatar') { avatarUrl = preview; paintAvatar(video); }
    else { coverUrl = preview; paintCover(video); }

    function restore() {
      if (kind === 'avatar') { avatarUrl = previous; paintAvatar(); }
      else { coverUrl = previous; paintCover(); }
    }

    if (!sb) {
      restore();
      return showToast('Connect the database to change your ' + label, 'error', 6000);
    }

    mediaSaving = true;
    try {
      showToast('Updating ' + label + '…');
      if (video && file.size > 100 * 1024 * 1024) throw new Error('that video is larger than 100 MB');
      if (!video && file.size > 20 * 1024 * 1024) throw new Error('that image is larger than 20 MB');
      let payload = file;
      if (!video && !crop) {
        // Phone photos (HEIC etc.) the browser cannot decode are uploaded as they are
        try { payload = await shrinkImage(file, kind === 'cover' ? 1800 : 640); } catch { payload = file; }
      }
      const uploaded = await uploadMedia(payload);
      if (!uploaded) throw new Error('image hosting is not connected');
      const url = !crop ? uploaded
        : video
          ? uploaded + '#f=' + [crop.x, crop.y, crop.w, crop.h].map(v => v.toFixed(4)).join(',')
          : cloudinaryCrop(uploaded, {
            x: crop.x * cropSize.w, y: crop.y * cropSize.h, w: crop.w * cropSize.w, h: crop.h * cropSize.h
          });

      // An admin reviews a new picture or video before it appears on the profile
      // The name and number ride along only on the first submission, so a
      // database without 032 keeps the plain three-argument call
      const rpcArgs = { p_user_id: user.id, p_kind: kind, p_url: url };
      if (identity) {
        rpcArgs.p_first_name = identity.first_name;
        rpcArgs.p_middle_name = identity.middle_name;
        rpcArgs.p_last_name = identity.last_name;
        rpcArgs.p_mobile = identity.mobile;
      }
      const { error } = await sb.rpc('submit_profile_media', rpcArgs);
      if (error) throw error;

      const { data: fresh } = await sb.from('users')
        .select('avatar_url, cover_url, avatar_pending_url, cover_pending_url, avatar_review_status, cover_review_status, first_name, middle_name, last_name, phone')
        .eq('id', user.id)
        .single();
      if (fresh) {
        avatarUrl = fresh.avatar_url || '';
        coverUrl = fresh.cover_url || '';
        Object.assign(user, fresh);
        if (Auth.currentUser) {
          Object.assign(Auth.currentUser, fresh);
          localStorage.setItem('chookee_user', JSON.stringify(Auth.currentUser));
        }
      }
      paintAvatar();
      paintCover();
      paintName();
      paintMediaNote();
      // The identity sent with the first picture or video fills the details form
      if (window.PersonalInfo && PersonalInfo.refresh) {
        PersonalInfo.refresh(main.querySelector('#pfPersonal'), user);
      }

      const review = fresh ? (kind === 'avatar' ? fresh.avatar_review_status : fresh.cover_review_status) : 'pending';
      showToast(review === 'approved'
        ? 'Your ' + label + ' is updated'
        : 'Your ' + label + ' was sent to an admin for approval', 'success', 5000);
    } catch (e) {
      restore();
      const message = String(e.message || e);
      showToast(/submit_profile_media|set_profile_media|does not exist/.test(message)
        ? 'Run 008_add_admin_controls.sql, 032_add_first_last_name.sql and 034_add_middle_name.sql in Supabase, then try again'
        : 'Could not update your ' + label + ': ' + message, 'error', 6000);
    } finally {
      mediaSaving = false;
      URL.revokeObjectURL(preview);
    }
  }

  const avatarFile = document.createElement('input');
  avatarFile.type = 'file';
  avatarFile.accept = 'image/*,video/*';
  avatarFile.hidden = true;
  const coverFile = document.createElement('input');
  coverFile.type = 'file';
  coverFile.accept = 'image/*,video/*';
  coverFile.hidden = true;
  main.append(avatarFile, coverFile);

  // The picture and the whole banner open the picker; the expand button plays the clip instead
  main.querySelector('#pfAvatar').addEventListener('click', () => avatarFile.click());
  main.querySelector('#pfCover').addEventListener('click', e => {
    if (e.target.closest('#pfCoverExpand')) {
      fbPlayFullVideo(coverUrl);
      return;
    }
    coverFile.click();
  });
  avatarFile.addEventListener('change', async () => {
    const file = avatarFile.files[0];
    avatarFile.value = '';
    if (!file) return;
    // A profile video runs 5 seconds at most, and an admin can turn it off
    if (fbFileIsVideo(file)) {
      if (!avatarVideoOn) return showToast('Video profile pictures are turned off by an admin', 'error', 6000);
      try {
        const seconds = await coverVideoSeconds(file);
        if (isFinite(seconds) && seconds > 5.5) return showToast('A profile video can be 5 seconds at most', 'error', 6000);
      } catch {
        return showToast('That video could not be read', 'error', 6000);
      }
    }
    saveMedia('avatar', file);
  });
  coverFile.addEventListener('change', async () => {
    const file = coverFile.files[0];
    coverFile.value = '';
    if (!file) return;
    // A cover video runs 30 seconds at most, and an admin can turn it off
    if (fbFileIsVideo(file)) {
      if (!coverVideoOn) return showToast('Cover videos are turned off by an admin', 'error', 6000);
      try {
        const seconds = await coverVideoSeconds(file);
        if (isFinite(seconds) && seconds > 30.5) return showToast('A cover video can be 30 seconds at most', 'error', 6000);
      } catch {
        return showToast('That video could not be read', 'error', 6000);
      }
    }
    const edited = await openCoverEditor(file);
    if (edited) saveMedia('cover', edited.blob, edited.crop, edited.size);
  });

  // a cover saved with framing shows that framing straight away
  if (framedRect(coverUrl)) paintCover();

  // The counts beside the name: friends count as followers, and a posted video
  // counts a view each time a member watches it to the end. Both start from
  // their floor (10,000 followers / 20,000 views) and show the exact number
  // once they pass it
  async function paintFollowerCount() {
    const labelEl = main.querySelector('#pfFollowerCount');
    if (!labelEl) return;
    const [count, views] = await Promise.all([
      window.Friends ? Friends.countFollowers(user.id).catch(() => 0) : Promise.resolve(0),
      window.PostViews ? PostViews.count(user.id).catch(() => 0) : Promise.resolve(0)
    ]);
    if (labelEl.isConnected) labelEl.textContent = fbFollowerLabel(count, views);
  }

  // People / friends (team directory)
  const loadPeople = async () => {
    const friendsGrid = main.querySelector('#pfFriendsGrid');
    const peopleList = main.querySelector('#pfPeopleList');
    if (!sb) {
      friendsGrid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;padding:1rem;">No team members to show.</div>';
      return;
    }

    let people = [];

    // Search by username (or name) narrows the suggestions below
    const peopleSearch = main.querySelector('#pfPeopleSearch');

    function matchesQuery(p) {
      const q = (peopleSearch ? peopleSearch.value : '').trim().toLowerCase();
      if (!q) return true;
      return String(p.username || '').toLowerCase().includes(q) ||
        String(p.full_name || '').toLowerCase().includes(q);
    }

    // People You Know keeps just the search bar; typing reveals the matches
    function paintSuggestions() {
      const query = peopleSearch ? peopleSearch.value.trim() : '';
      if (!query) {
        peopleList.innerHTML = '';
        return;
      }
      const suggestions = people.filter(matchesQuery);
      peopleList.innerHTML = suggestions.length
        ? suggestions.map(p => {
          const pname = p.full_name || p.username || 'Member';
          const state = window.Friends ? Friends.statusWith(p.id) : 'none';
          return `<div class="fb-person">
            <a class="fb-person-img" href="#/u/${encodeURIComponent(p.username || '')}" title="Open ${fbEscape(pname)}'s profile">
              ${window.Friends ? Friends.media(p) : fbEscape((pname.trim()[0] || '?').toUpperCase())}
            </a>
            <div class="fb-person-body">
              <div class="fb-person-name">${fbEscape(pname)}</div>
              <button class="fb-person-btn" type="button" data-friend="${fbEscape(p.id)}"${window.Friends && Friends.isLocked(state) ? ' disabled' : ''}>${window.Friends ? fbEscape(Friends.label(state)) : 'Add Friend'}</button>
            </div>
          </div>`;
        }).join('')
        : `<div class="empty-state" style="padding:1rem;">No username matches “${fbEscape(query)}”.</div>`;
    }

    if (peopleSearch) peopleSearch.addEventListener('input', paintSuggestions);

    // Add Friend sends a request; Confirm accepts the one they sent you
    peopleList.addEventListener('click', async e => {
      const btn = e.target.closest('[data-friend]');
      if (!btn || btn.disabled || !window.Friends) return;
      const person = people.find(p => String(p.id) === String(btn.dataset.friend));
      const pname = person ? (person.full_name || person.username || 'Member') : 'Member';
      btn.disabled = true;
      try {
        const result = await Friends.act(btn.dataset.friend);
        if (result === 'sent') showToast('Friend request sent to ' + pname, 'success');
        if (result === 'accepted') showToast('You are now friends with ' + pname, 'success');
      } catch (err) {
        showToast(err.message, 'error', 6000);
      }
      paintSuggestions();
    });

    // A request answered in the notification bell updates this rail too
    document.addEventListener('friends:changed', () => {
      if (peopleList.isConnected) paintSuggestions();
    });

    try {
      const [{ data }] = await Promise.all([
        sb.from('users').select('*').order('username', { ascending: true }),
        window.Friends ? Friends.load(user) : Promise.resolve()
      ]);
      people = (data || []).filter(u =>
        String(u.id) !== String(user.id) &&
        u.role !== 'admin' &&
        !u.deleted_at &&
        u.status !== 'deleted' &&
        u.status !== 'suspended'
      );

      friendsGrid.innerHTML = people.length
        ? people.map(p => {
          const pname = p.full_name || p.username || 'Member';
          // A member's picture or video, and the whole tile opens their profile
          const picture = window.Friends
            ? Friends.media(p)
            : fbEscape((pname.trim()[0] || '?').toUpperCase());
          return `<a class="fb-friend" href="#/u/${encodeURIComponent(p.username || '')}" title="Open ${fbEscape(pname)}'s profile">
            <div class="fb-friend-img">${picture}</div>
            <div class="fb-friend-name">${fbEscape(pname)}</div>
          </a>`;
        }).join('')
        : '<div class="empty-state" style="grid-column:1/-1;padding:1rem;">No friends yet.</div>';

      paintSuggestions();
    } catch {
      friendsGrid.innerHTML = '<div class="empty-state" style="grid-column:1/-1;padding:1rem;">Could not load friends.</div>';
    }
  };

  // Posts = this member's photo, video and text posts
  const profilePosts = Posts.mount(main.querySelector('#pfFeed'), {
    viewer: user,
    authorId: user.id,
    limit: 20,
    emptyHtml: '<div class="empty-state" style="padding:1.5rem;">No posts yet — share something above.</div>'
  });

  // Photo and video gallery, with the lock that hides it for privacy
  const gallery = window.ProfileGallery
    ? ProfileGallery.render(main.querySelector('#pfGallery'), user)
    : null;

  Posts.composer(main.querySelector('#pfComposer'), {
    viewer: user,
    onPosted: () => {
      profilePosts.reload();
      if (gallery) gallery.reload();
    }
  });

  showTab('all');
  paintMediaNote();
  syncProfileMedia();
  paintFollowerCount();
  loadPeople();
};

window.Pages = Pages;
