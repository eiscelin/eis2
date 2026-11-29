// Cloudinary is the fallback when Google Drive is not connected or refuses a
// file. The browser uploads straight to Cloudinary with the app's unsigned
// preset (public by design), so a big video never travels through the app
// server, and the finished clip is re-encoded and served from Cloudinary's CDN,
// which starts playing far sooner than the original Drive file.
// A backup account takes over automatically when the primary one stops working.
function cloudinaryAccounts() {
  const cfg = window.APP_CONFIG || {};
  return [
    [cfg.CLOUDINARY_CLOUD_NAME, cfg.CLOUDINARY_UPLOAD_PRESET],
    [cfg.CLOUDINARY_CLOUD_NAME_BACKUP, cfg.CLOUDINARY_UPLOAD_PRESET_BACKUP]
  ]
    .filter((pair) => pair[0] && pair[1])
    .map((pair) => ({ cloud: pair[0], preset: pair[1] }));
}

function cloudinaryDirectUpload(blob, account, onProgress) {
  const kind = String(blob.type || '').indexOf('video/') === 0 ? 'video' : 'image';
  const form = new FormData();
  form.append('upload_preset', account.preset);
  form.append('file', blob, uploadFileName(blob));
  return uploadRequest({
    url: 'https://api.cloudinary.com/v1_1/' + account.cloud + '/' + kind + '/upload',
    body: form,
    onProgress
  }).then(res => {
    let data = {};
    try { data = JSON.parse(res.text || '{}'); } catch { data = {}; }
    if (!res.ok || !data.secure_url) {
      throw new Error((data.error && data.error.message) || 'Cloudinary upload failed');
    }
    return data.secure_url;
  });
}

// Throws when no preset is configured or every account refuses, so the form can
// show the real reason instead of pretending the file was saved.
async function cloudinaryUpload(blob, onProgress) {
  const accounts = cloudinaryAccounts();
  if (!accounts.length) throw new Error('Cloudinary is not connected');
  let lastError = null;
  for (const account of accounts) {
    try {
      return await cloudinaryDirectUpload(blob, account, onProgress);
    } catch (e) {
      // Account unreachable or refusing uploads (disabled, quota, bad preset):
      // try the next one.
      lastError = e;
    }
  }
  throw lastError || new Error('Cloudinary upload failed');
}
