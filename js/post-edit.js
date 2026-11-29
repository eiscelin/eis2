// Changing or deleting a post — the member who wrote it, or an admin, can
// reword it, swap its photo or video, or take it down entirely
var Posts = window.Posts || {};

function postEditErrorText(message) {
  const text = String(message || 'Something went wrong');
  return /relation|Could not find the table/i.test(text)
    ? 'Run supabase/migrations/012_create_posts.sql in Supabase first'
    : text;
}

// Opens the edit dialog for one post. onDone gets the fields that changed, so
// the card on screen repaints without reloading the whole feed
Posts.editPost = function (post, opts) {
  const options = opts || {};
  const viewer = options.viewer || {};
  const name = viewer.full_name || viewer.username || 'Member';
  let file = null;
  let removed = !post.media_url;
  let busy = false;

  const overlay = document.createElement('div');
  overlay.className = 'fb-share-overlay';
  overlay.innerHTML = `<div class="fb-share-modal fb-edit-modal" role="dialog" aria-modal="true" aria-label="Edit post">
    <div class="fb-share-head">
      <h3>Edit post</h3>
      <button class="fb-share-close" type="button" data-edit-close aria-label="Close">✕</button>
    </div>
    <div class="fb-share-main">
      <div class="fb-edit-user">
        ${postAvatar(viewer, name, 'fb-avatar-sm')}
        <span class="fb-edit-name">${fbEscape(name)}</span>
      </div>
      <textarea class="fb-edit-text" data-edit-text rows="3" placeholder="What's on your mind?" aria-label="Post text"></textarea>
      <div class="fb-edit-media" data-edit-media hidden></div>
      <div class="fb-composer-upload" data-edit-upload hidden>
        <div class="fb-composer-upload-track"><i data-edit-bar></i></div>
        <span class="fb-composer-upload-label" data-edit-label></span>
      </div>
      <div class="fb-edit-tools">
        <button class="fb-btn fb-btn-secondary" type="button" data-edit-pick="image"><span aria-hidden="true">🖼️</span> Change photo</button>
        <button class="fb-btn fb-btn-secondary" type="button" data-edit-pick="video"><span aria-hidden="true">🎬</span> Change video</button>
        <button class="fb-btn fb-btn-secondary fb-edit-remove" type="button" data-edit-remove hidden>Remove media</button>
      </div>
    </div>
    <div class="fb-share-foot">
      <button class="fb-btn fb-btn-secondary" type="button" data-edit-cancel>Cancel</button>
      <button class="fb-share-now" type="button" data-edit-save>Save</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);

  const textEl = overlay.querySelector('[data-edit-text]');
  const mediaEl = overlay.querySelector('[data-edit-media]');
  const removeBtn = overlay.querySelector('[data-edit-remove]');
  const saveBtn = overlay.querySelector('[data-edit-save]');
  const uploadEl = overlay.querySelector('[data-edit-upload]');
  const uploadBar = overlay.querySelector('[data-edit-bar]');
  const uploadLabel = overlay.querySelector('[data-edit-label]');
  textEl.value = post.content || '';

  function close() {
    overlay.remove();
  }

  // What the post would carry right now: the newly picked file wins, then the
  // saved media, unless the member took it out
  function currentMedia() {
    if (file) {
      return {
        url: URL.createObjectURL(file),
        type: String(file.type || '').startsWith('video/') ? 'video' : 'image'
      };
    }
    if (removed || !post.media_url) return null;
    return { url: post.media_url, type: post.media_type === 'video' ? 'video' : 'image' };
  }

  function paintMedia() {
    const media = currentMedia();
    removeBtn.hidden = !media;
    if (!media) {
      mediaEl.hidden = true;
      mediaEl.innerHTML = '';
      return;
    }
    mediaEl.hidden = false;
    const poster = media.type === 'video' ? fbVideoPoster(media.url, 720) : '';
    mediaEl.innerHTML = media.type === 'video'
      ? `<video src="${fbEscape(fbVideoUrl(media.url, 960))}"${poster ? ` poster="${fbEscape(poster)}"` : ''} controls playsinline preload="metadata"></video>`
      : `<img src="${fbEscape(fbImageUrl(media.url, 720))}" alt="">`;
  }
  paintMedia();

  // One forward-only line while the new photo or video travels, like the composer
  function beginUpload(kind) {
    const noun = kind === 'video' ? 'video' : 'photo';
    uploadEl.hidden = false;
    uploadBar.style.width = '0%';
    uploadLabel.textContent = 'Uploading ' + noun + '…';
    saveBtn.textContent = 'Uploading…';
    let shown = 0;
    return {
      progress(fraction) {
        const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
        if (pct < shown) return;
        shown = pct;
        uploadBar.style.width = pct + '%';
        if (pct >= 100) {
          uploadLabel.textContent = 'Finishing ' + noun + '…';
          saveBtn.textContent = 'Saving…';
          return;
        }
        uploadLabel.textContent = 'Uploading ' + noun + ' ' + pct + '%';
        saveBtn.textContent = pct + '%';
      },
      done() {
        uploadEl.hidden = true;
        saveBtn.textContent = 'Save';
      }
    };
  }

  overlay.querySelectorAll('[data-edit-pick]').forEach(button => {
    const kind = button.dataset.editPick;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = kind === 'video' ? 'video/*' : 'image/*';
    input.hidden = true;
    overlay.appendChild(input);
    button.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const picked = input.files && input.files[0];
      input.value = '';
      if (!picked) return;
      const isVideo = uploadIsVideo(picked);
      if (isVideo && await uploadVideoTooLong(picked)) return showToast('Videos must be ' + UPLOAD_VIDEO_MAX_LABEL + ' or shorter', 'error', 5000);
      if (!isVideo && picked.size > POST_IMAGE_MAX) return showToast('Photos must be ' + UPLOAD_IMAGE_MAX_MB + ' MB or smaller', 'error', 5000);
      file = picked;
      removed = false;
      paintMedia();
    });
  });

  overlay.addEventListener('click', e => {
    if (e.target === overlay || e.target.closest('[data-edit-close], [data-edit-cancel]')) return close();
    if (e.target.closest('[data-edit-remove]')) {
      file = null;
      removed = true;
      paintMedia();
    }
  });

  document.addEventListener('keydown', function onKey(e) {
    if (!overlay.isConnected) return document.removeEventListener('keydown', onKey);
    if (e.key === 'Escape') close();
  });

  saveBtn.addEventListener('click', async () => {
    if (busy) return;
    const content = textEl.value.trim();
    const media = currentMedia();
    if (!content && !media) return showToast('Write something or add a photo or video', 'error');
    if (!sb) return showToast('Saving needs a connected database', 'error');
    busy = true;
    saveBtn.disabled = true;
    let upload = null;
    try {
      let mediaUrl = removed ? '' : (post.media_url || '');
      let mediaType = removed ? '' : (post.media_type || '');
      if (file) {
        const isVideo = String(file.type || '').startsWith('video/');
        upload = beginUpload(isVideo ? 'video' : 'photo');
        const payload = isVideo ? file : await shrinkImage(file, 1600).catch(() => file);
        mediaUrl = await uploadMedia(payload, fraction => upload.progress(fraction));
        if (!mediaUrl) throw new Error('image hosting is not connected');
        mediaType = isVideo ? 'video' : 'image';
      }
      const changes = {
        content,
        media_url: mediaUrl || null,
        media_type: mediaType || null
      };
      const { error } = await sb.from('posts').update(changes).eq('id', post.id);
      if (error) throw error;
      showToast('Post updated', 'success');
      close();
      if (options.onDone) options.onDone(changes);
    } catch (err) {
      showToast('Could not update the post: ' + postEditErrorText(err && err.message), 'error', 6000);
    } finally {
      if (upload) upload.done();
      busy = false;
      saveBtn.disabled = false;
    }
  });
};

// Takes a post down for everyone, with the comments and reactions that belong
// to it. Resolves true once it is gone, so the caller can drop the card.
Posts.deletePost = async function (post, opts) {
  const options = opts || {};
  if (!post) return false;
  if (!confirm('Delete this post? This cannot be undone.')) return false;
  if (!sb) {
    showToast('Deleting needs a connected database', 'error');
    return false;
  }
  try {
    const commentIds = (options.commentIds || []).filter(Boolean);
    if (commentIds.length) await sb.from('comment_reactions').delete().in('comment_id', commentIds);
    await sb.from('post_comments').delete().eq('post_id', post.id);
    await sb.from('post_reactions').delete().eq('post_id', post.id);
    const { error } = await sb.from('posts').delete().eq('id', post.id);
    if (error) throw error;
    showToast('Post deleted', 'success');
    return true;
  } catch (err) {
    showToast('Could not delete the post: ' + postEditErrorText(err && err.message), 'error', 6000);
    return false;
  }
};
