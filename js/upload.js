// Every photo, video and file is stored in the owner's own Google Drive
// (Google One) — the app's only storage. The browser uploads straight into it
// with the connected account, so no storage keys ever reach the page. A clip
// plays back from Google's own address (see fbVideoUrl), so it starts at once
// without the app server streaming the bytes.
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

// The one way the app stores a file: the owner's Drive first, Cloudinary as the
// fallback when Drive is not connected or refuses the file. Throws when neither
// can take it, so the form can say so instead of pretending the file was saved.
async function uploadMedia(blob, onProgress) {
  let driveError = null;
  try {
    const url = await gdriveUpload(blob, onProgress);
    if (url) return url;
  } catch (e) {
    driveError = e;
  }
  try {
    return await cloudinaryUpload(blob, onProgress);
  } catch (e) {
    throw driveError || e;
  }
}
