// Photos and files are stored in the owner's own Google Drive (Google One).
// A clip goes to Cloudinary instead: Drive hands back the untouched original
// (a 36 s phone clip is 76 MB), while Cloudinary re-encodes it to a few MB and
// serves it from its CDN, which is what makes it start playing at once.
// The browser uploads straight to whichever one is used, so no storage keys
// ever reach the page.
function uploadFileName(blob) {
  if (blob.name) return blob.name;
  const type = String(blob.type || '');
  const ext = {
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'video/x-m4v': 'm4v',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'image/heic': 'heic'
  }[type] || (type.indexOf('video/') === 0 ? 'mp4' : 'jpg');
  return 'upload.' + ext;
}

// An upload that reports how much of the file has gone out — a plain fetch
// cannot say, and a big video with no answer looks frozen
function uploadRequest({ url, method, headers, body, onProgress }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method || 'POST', url);
    Object.keys(headers || {}).forEach(name => xhr.setRequestHeader(name, headers[name]));
    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = e => {
        if (e.lengthComputable && e.total) onProgress(e.loaded / e.total);
      };
    }
    xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text: xhr.responseText });
    xhr.onerror = () => reject(new Error('The upload connection dropped'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    xhr.send(body);
  });
}

// The one way the app stores a file. A clip goes to Cloudinary first (small,
// re-encoded, CDN-served) and Drive takes it only if Cloudinary refuses; a
// photo or file goes to the owner's Drive first, with Cloudinary as the fallback
// when Drive is not connected or refuses it. Throws when neither can take it, so
// the form can say so instead of pretending the file was saved.
async function uploadMedia(blob, onProgress) {
  const isVideo = String(blob.type || '').indexOf('video/') === 0;
  const order = isVideo ? [cloudinaryUpload, gdriveUpload] : [gdriveUpload, cloudinaryUpload];
  let lastError = null;
  for (const upload of order) {
    try {
      const url = await upload(blob, onProgress);
      if (url) return url;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error('Google Drive is not connected — connect it in Admin > Storage');
}
