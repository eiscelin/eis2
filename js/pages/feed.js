// Home tab — My Day stories + post composer + the shared feed
var Pages = window.Pages || {};

Pages.feedTab = function (main, user) {
  const brand = fbBrand();
  const name = fbDisplayName(user);
  const firstName = String(name).split(' ')[0];

  // The member's own cover heads the home feed too, with a cover ad on it when
  // the admin has one for them
  const coverUrl = user.cover_url || '';
  const coverIsVideo = /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(String(coverUrl));
  const coverPoster = coverIsVideo ? fbVideoPoster(coverUrl, 1200) : '';

  // The member's own picture or clip heads the feed under the cover, the same
  // way the profile page shows it
  let avatarUrl = user.avatar_url || '';
  const avatarHtml = () => {
    if (!avatarUrl) return fbBrandMark();
    return /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(String(avatarUrl))
      ? `<video class="fb-avatar-img" src="${fbEscape(fbVideoUrl(avatarUrl, 240))}" autoplay muted loop playsinline preload="metadata"></video>`
      : `<img class="fb-avatar-img" src="${fbEscape(fbImageUrl(avatarUrl, 200))}" alt="${fbEscape(name)}" decoding="async">`;
  };

  main.innerHTML = `
    <div class="fb-feed">
      <section class="fb-cover-card" aria-label="Cover">
        <div class="fb-cover${coverUrl ? ' fb-cover--media' : ' fb-cover--default'}" id="feedCover">
          ${coverUrl
            ? coverIsVideo
              ? `<video class="fb-cover-media" onerror="fbCoverFallback(this)" src="${fbEscape(fbVideoUrl(coverUrl, 1280))}"${coverPoster ? ` poster="${fbEscape(coverPoster)}"` : ''} autoplay muted loop playsinline preload="metadata"></video>`
              : `<img class="fb-cover-media" onerror="fbCoverFallback(this)" src="${fbEscape(fbImageUrl(coverUrl, 1200))}" alt="" decoding="async">`
            : `<img class="fb-cover-media" src="${FB_DEFAULT_COVER}" alt="">`}
        </div>
        <div class="fb-profile-head fb-feed-head">
          <div class="fb-avatar fb-profile-avatar" id="feedAvatar">${avatarHtml()}</div>
          <div class="fb-profile-id">
            <div class="fb-profile-name" id="feedProfileName">${fbEscape(name)}</div>
            <div class="fb-profile-meta">@${fbEscape(user.username)} · <span id="feedFollowerCount" class="fb-followers">…</span></div>
          </div>
        </div>
      </section>
      <div id="feedAnnouncements" hidden></div>
      <section class="fb-card fb-composer-card" id="feedComposer">
        ${Posts.composerMarkup(user, `What's on your mind, ${firstName}?`)}
      </section>
      <section class="fb-card fb-stories-card" aria-label="Stories">
        <div class="fb-stories" id="storyRow"></div>
      </section>
      <div id="feedList"></div>
    </div>
  `;

  if (window.Ads) window.Ads.mountCover(main.querySelector('#feedCover'), user.id);

  // The same counts the profile page shows: friends as followers, and one view
  // per finished play of a posted video
  const countEl = main.querySelector('#feedFollowerCount');
  Promise.all([
    window.Friends ? Friends.countFollowers(user.id).catch(() => 0) : Promise.resolve(0),
    window.PostViews ? PostViews.count(user.id).catch(() => 0) : Promise.resolve(0)
  ]).then(([followers, views]) => {
    if (countEl && countEl.isConnected) countEl.textContent = fbFollowerLabel(followers, views);
  });

  // An admin approval lands in the database, not in the session saved on this
  // device, so the picture, clip and name are read again for the feed header
  (async () => {
    if (!sb || !user.id) return;
    try {
      const { data } = await sb.from('users')
        .select('avatar_url, full_name, first_name, middle_name, last_name')
        .eq('id', user.id)
        .single();
      if (!data) return;
      const fields = ['avatar_url', 'full_name', 'first_name', 'middle_name', 'last_name'];
      if (!fields.some(key => (data[key] || '') !== (user[key] || ''))) return;
      fields.forEach(key => { user[key] = data[key] || ''; });
      avatarUrl = user.avatar_url;
      if (Auth.currentUser) {
        fields.forEach(key => { Auth.currentUser[key] = user[key]; });
        localStorage.setItem('chookee_user', JSON.stringify(Auth.currentUser));
      }
      const avatarEl = main.querySelector('#feedAvatar');
      if (avatarEl) avatarEl.innerHTML = avatarHtml();
      const nameEl = main.querySelector('#feedProfileName');
      if (nameEl) nameEl.textContent = fbDisplayName(user);
    } catch { /* keep the picture the feed already shows */ }
  })();

  const list = main.querySelector('#feedList');
  const announcementsList = main.querySelector('#feedAnnouncements');
  const storyRow = main.querySelector('#storyRow');
  const storyFile = document.createElement('input');
  storyFile.type = 'file';
  storyFile.accept = 'image/*';
  storyFile.hidden = true;
  main.appendChild(storyFile);

  let storyGroups = [];
  let storyViewer = null;

  const initialOf = (value) => (String(value || '?').trim()[0] || '?').toUpperCase();

  // ---------- My Day stories ----------

  // One card per member; each member's stories play oldest first
  function groupStories(rows) {
    const groups = [];
    const byAuthor = new Map();
    rows.forEach(s => {
      const key = String(s.user_id || s.author_name || 'member');
      if (!byAuthor.has(key)) {
        const group = { name: s.author_name || 'Member', stories: [] };
        byAuthor.set(key, group);
        groups.push(group);
      }
      byAuthor.get(key).stories.push(s);
    });
    groups.forEach(g => g.stories.reverse());
    return groups;
  }

  function storyAge(createdAt) {
    const mins = Math.round((Date.now() - new Date(createdAt).getTime()) / 60000);
    if (!isFinite(mins) || mins < 1) return 'Just now';
    if (mins < 60) return mins + 'm';
    return Math.round(mins / 60) + 'h';
  }

  function renderStories(groups) {
    storyGroups = groups;
    storyRow.innerHTML = `
      <button class="fb-story fb-story-create" type="button" id="storyCreate" aria-label="Create story">
        <span class="fb-story-thumb">${fbAvatar(name, 'fb-story-thumb-pic')}</span>
        <span class="fb-story-plus" aria-hidden="true">+</span>
        <span class="fb-story-create-label">Create story</span>
      </button>
      ${groups.map((group, i) => {
        const cover = group.stories[group.stories.length - 1];
        return `<button class="fb-story fb-story-open" type="button" data-group="${i}" aria-label="View ${fbEscape(group.name)}'s story">
          <img class="fb-story-media" src="${fbEscape(fbImageUrl(cover.image, 360))}" alt="" loading="lazy" decoding="async">
          <span class="fb-story-badge">${fbAvatar(group.name, 'fb-story-badge-avatar')}</span>
          <span class="fb-story-name">${fbEscape(group.name)}</span>
        </button>`;
      }).join('')}
    `;
  }

  // My Day is private: a member sees their own stories and their friends'.
  // The posts below ask for the same friend list, so it is fetched only once
  async function storyFriendIds() {
    const ids = new Set([String(user.id)]);
    if (!sb) return ids;
    const friends = await fbFriendIds(user.id);
    (friends || []).forEach(id => ids.add(String(id)));
    return ids;
  }

  async function loadStories() {
    if (!sb) return;
    try {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const allowed = await storyFriendIds();
      const { data } = await sb.from('stories').select('*').gte('created_at', since)
        .order('created_at', { ascending: false }).limit(60);
      const mine = (data || []).filter(s => allowed.has(String(s.user_id)));
      renderStories(groupStories(mine));
    } catch {
      renderStories([]);
    }
  }

  // Shrink the photo before uploading it (shrinkImage lives in shared.js)

  async function addStory(file) {
    if (!sb) return showToast('Stories need a connected database', 'error');
    try {
      showToast('Adding your story…');
      const blob = await shrinkImage(file);
      const uploaded = await uploadMedia(blob);
      const image = uploaded || await blobToDataUrl(blob);
      const { error } = await sb.from('stories').insert([{
        user_id: user.id,
        author_name: name,
        image
      }]);
      if (error) throw error;
      showToast('Story added to your day', 'success');
      loadStories();
    } catch (e) {
      showToast('Could not add your story: ' + e.message, 'error');
    }
  }

  function closeStoryViewer() {
    if (!storyViewer) return;
    document.removeEventListener('keydown', storyViewer.keys);
    storyViewer.el.remove();
    storyViewer = null;
    document.body.style.overflow = '';
  }

  // Fullscreen story player: progress bars, tap sides to move, auto-advance
  function openStoryViewer(groups, startGroup) {
    closeStoryViewer();
    const items = [];
    groups.forEach((group, gi) => group.stories.forEach(story => items.push({ group, gi, story })));
    if (!items.length) return;

    const el = document.createElement('div');
    el.className = 'fb-story-viewer';
    el.innerHTML = `
      <div class="fb-story-frame">
        <div class="fb-story-bars" id="storyBars"></div>
        <div class="fb-story-head">
          <span class="fb-avatar fb-avatar-sm" id="storyHeadAvatar"></span>
          <div class="fb-story-head-text">
            <div class="fb-story-head-name" id="storyHeadName"></div>
            <div class="fb-story-head-time" id="storyHeadTime"></div>
          </div>
          <span id="storyDel"></span>
          <button class="fb-story-close" type="button" aria-label="Close story">✕</button>
        </div>
        <img class="fb-story-full" id="storyFull" alt="">
        <button class="fb-story-zone fb-story-zone-prev" type="button" aria-label="Previous story"></button>
        <button class="fb-story-zone fb-story-zone-next" type="button" aria-label="Next story"></button>
        <div class="fb-story-controls">
          <button class="fb-story-play" type="button" aria-label="Pause story" aria-pressed="false">
            <svg class="icon-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="5" width="3.6" height="14" rx="1"></rect><rect x="13.4" y="5" width="3.6" height="14" rx="1"></rect></svg>
            <svg class="icon-play" viewBox="0 0 24 24" aria-hidden="true"><polygon points="8,5 19,12 8,19"></polygon></svg>
          </button>
        </div>
      </div>`;
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';

    const bars = el.querySelector('#storyBars');
    const full = el.querySelector('#storyFull');
    const headAvatar = el.querySelector('#storyHeadAvatar');
    const headName = el.querySelector('#storyHeadName');
    const headTime = el.querySelector('#storyHeadTime');
    const playBtn = el.querySelector('.fb-story-play');

    const STORY_MS = 5000;
    const viewer = { el, index: 0, paused: false };
    storyViewer = viewer;

    function show(index) {
      const item = items[index];
      if (!item) return closeStoryViewer();
      viewer.index = index;
      const position = item.group.stories.indexOf(item.story);
      bars.innerHTML = item.group.stories.map((_, i) =>
        `<span class="fb-story-bar${i < position ? ' filled' : i === position ? ' active' : ''}"><i></i></span>`
      ).join('');
      headAvatar.textContent = initialOf(item.group.name);
      headName.textContent = item.group.name;
      headTime.textContent = storyAge(item.story.created_at);
      full.src = fbImageUrl(item.story.image, 900);
      const storyDel = el.querySelector('#storyDel');
      if (storyDel && window.AdminModerate) {
        storyDel.innerHTML = AdminModerate.storyButton(item.story.id);
        AdminModerate.wire(storyDel, { story: () => { closeStoryViewer(); loadStories(); } });
      }
      const fill = bars.querySelector('.fb-story-bar.active i');
      if (fill) {
        // the progress bar is the clock: when it finishes, the next story plays
        fill.style.animation = `fbStoryFill ${STORY_MS}ms linear forwards`;
        if (viewer.paused) fill.style.animationPlayState = 'paused';
        fill.addEventListener('animationend', () => step(1));
      }
    }

    function step(direction) {
      const next = viewer.index + direction;
      if (next < 0) return show(0);
      if (next >= items.length) return closeStoryViewer();
      show(next);
    }

    // Play / pause: freezes the progress bar, which is what advances the story
    function setPaused(paused) {
      viewer.paused = paused;
      playBtn.classList.toggle('paused', paused);
      playBtn.setAttribute('aria-label', paused ? 'Play story' : 'Pause story');
      playBtn.setAttribute('aria-pressed', String(paused));
      const fill = bars.querySelector('.fb-story-bar.active i');
      if (fill) fill.style.animationPlayState = paused ? 'paused' : 'running';
    }
    viewer.setPaused = setPaused;

    viewer.step = step;
    viewer.keys = (e) => {
      if (e.key === 'Escape') closeStoryViewer();
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === ' ') { e.preventDefault(); setPaused(!viewer.paused); }
    };
    document.addEventListener('keydown', viewer.keys);
    playBtn.addEventListener('click', () => setPaused(!viewer.paused));
    el.querySelector('.fb-story-close').addEventListener('click', closeStoryViewer);
    el.querySelector('.fb-story-zone-prev').addEventListener('click', () => step(-1));
    el.querySelector('.fb-story-zone-next').addEventListener('click', () => step(1));

    show(Math.max(0, items.findIndex(item => item.gi === startGroup)));
  }

  storyRow.addEventListener('click', (e) => {
    const open = e.target.closest('[data-group]');
    if (open) return openStoryViewer(storyGroups, Number(open.dataset.group));
    if (e.target.closest('#storyCreate')) {
      if (ReadOnlyMode.block('Adding a story')) return;
      storyFile.click();
    }
  });
  storyFile.addEventListener('change', () => {
    const file = storyFile.files && storyFile.files[0];
    storyFile.value = '';
    if (file) addStory(file);
  });

  // ---------- Posts ----------

  // Only the member's friends' posts (and their own) belong on the home page
  const postsFeed = Posts.mount(list, { viewer: user, friendsOnly: true });

  Posts.composer(main.querySelector('#feedComposer'), {
    viewer: user,
    onPosted: () => postsFeed.reload()
  });

  // Announcements from the office are pinned at the top of every member's home feed
  async function loadAnnouncements(query) {
    if (!sb) { announcementsList.innerHTML = ''; announcementsList.hidden = true; return; }
    const q = (query || '').toLowerCase();
    try {
      const { data } = await sb.from('announcements').select('*').eq('is_active', true).order('created_at', { ascending: false });
      const shown = (data || []).filter(p => !q || `${p.title || ''} ${p.content || ''}`.toLowerCase().includes(q));
      announcementsList.hidden = !shown.length;
      announcementsList.innerHTML = shown.map(p => `
        <article class="fb-card fb-post-card">
          <div class="fb-post-head">
            <span class="fb-post-avatar"><span class="fb-avatar">${fbBrandMark()}</span></span>
            <div class="fb-post-id">
              <div class="fb-post-name">${fbEscape(brand.name)}</div>
              <div class="fb-post-time">${fbEscape(fmtDate(p.date || p.created_at))} · 🌐</div>
            </div>
            ${window.AdminModerate ? AdminModerate.postButton(p.id) : ''}
          </div>
          <div class="fb-post-text">${[
            p.priority === 'high' ? '<span class="fb-post-tag">IMPORTANT</span>' : '',
            `<strong>${fbEscape(p.title || 'Post')}</strong>`,
            fbEscape((p.content || '').trim())
          ].filter(Boolean).join('\n')}</div>
        </article>`).join('');
      if (window.AdminModerate) AdminModerate.wire(announcementsList, { post: () => loadAnnouncements(query) });
    } catch {
      announcementsList.innerHTML = '';
      announcementsList.hidden = true;
    }
  }

  window.__appSearchHandler = (q) => {
    postsFeed.setQuery(q);
    loadAnnouncements(q);
  };
  renderStories([]);
  loadStories();
  loadAnnouncements('');
};

window.Pages = Pages;
