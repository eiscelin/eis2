// Views on posted videos: every time a member watches a posted video to the end
// it counts one view. A member's own video never counts for them.
window.PostViews = (function () {
  const VIDEO_SELECTOR = 'video.fb-post-media-el';

  function viewerId() {
    const user = window.Auth && Auth.currentUser;
    return user && user.id != null ? user.id : null;
  }

  // One row per finished view, so a member who watches a clip again adds
  // another one. The table appears once 031_add_post_views.sql has run
  async function record(postId, ownerId) {
    const me = viewerId();
    if (!sb || me == null || postId == null) return;
    if (ownerId != null && String(ownerId) === String(me)) return;
    try {
      await sb.from('post_views').insert({ post_id: Number(postId), viewer_id: Number(me) });
    } catch { /* views start counting once 031_add_post_views.sql has run */ }
  }

  // Every finished view across the videos this member posted
  async function count(userId) {
    if (!sb || userId == null) return 0;
    const { data: posts, error } = await sb.from('posts').select('id').eq('user_id', userId);
    if (error || !posts || !posts.length) return 0;
    const { count: total, error: viewsError } = await sb.from('post_views')
      .select('id', { count: 'exact', head: true })
      .in('post_id', posts.map(post => post.id));
    return viewsError ? 0 : (total || 0);
  }

  // 'ended' does not bubble, so this listens in the capture phase and catches
  // every post video, including the ones painted after this script loaded
  document.addEventListener('ended', event => {
    const video = event.target;
    if (!video || !video.matches || !video.matches(VIDEO_SELECTOR)) return;
    record(video.dataset.postId, video.dataset.postUser);
  }, true);

  return { record, count };
})();
