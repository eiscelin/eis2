// Every photo, video and file is stored in the owner's own Google Drive
// (Google One) — the app's only storage. The browser hands the file to the app
// server, which uploads it with the connected account, so no storage keys ever
// reach the page.

// A video is limited by how long it runs, not how big it is: 3 minutes. The
// clip's own length is read before it is handed to Drive, so a long recording
// is refused and a heavy-but-short one is let through.
const UPLOAD_VIDEO_MAX_SECONDS = 180;
const UPLOAD_VIDEO_MAX_LABEL = '3 minutes';
// A photo keeps a size ceiling; it has no meaningful length.
const UPLOAD_IMAGE_MAX = 20 * 1024 * 1024;
const UPLOAD_IMAGE_MAX_MB = UPLOAD_IMAGE_MAX / (1024 * 1024);
// A phone's picker does not always say what it picked: a gallery video can
// come back with no type at all or as application/octet-stream. The name's
// extension is the second answer, so a phone video is never measured against
// the photo limit, never saved as a picture, and Drive is told the real type.
const UPLOAD_VIDEO_TYPES = {
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  '3gp': 'video/3gpp',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo'
};
const UPLOAD_IMAGE_TYPES = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
  avif: 'image/avif'
};

// The type a picker stated, unless it is the vague one phones fall back to
function uploadStatedType(file) {
  const type = String((file && file.type) || '').toLowerCase();
  return type === 'application/octet-stream' || type === 'binary/octet-stream' ? '' : type;
}

function uploadExtension(file) {
  const match = /\.([a-z0-9]+)$/i.exec(String((file && file.name) || ''));
  return match ? match[1].toLowerCase() : '';
}

// 'video', 'image', or '' when nothing about the file says which it is
function uploadKind(file) {
  const stated = uploadStatedType(file);
  if (stated.indexOf('video/') === 0) return 'video';
  if (stated.indexOf('image/') === 0) return 'image';
  if (stated) return '';
  const ext = uploadExtension(file);
  if (UPLOAD_VIDEO_TYPES[ext]) return 'video';
  return UPLOAD_IMAGE_TYPES[ext] ? 'image' : '';
}

function uploadIsVideo(file) {
  return uploadKind(file) === 'video';
}

// How long the picked clip runs, in seconds. iOS answers a bogus duration until
// the clip is seeked past its end, so an unusable answer is re-read that way. A
// clip the browser still cannot measure answers 0 and is uploaded rather than
// blocked on a guess.
function uploadVideoSeconds(file) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    probe.playsInline = true;
    let settled = false;
    let timer = null;
    const usable = seconds => Number.isFinite(seconds) && seconds > 0 && seconds < 1e7;
    const done = seconds => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      probe.onloadedmetadata = probe.ontimeupdate = probe.onerror = null;
      probe.removeAttribute('src');
      try { probe.load(); } catch { /* the probe is thrown away anyway */ }
      URL.revokeObjectURL(url);
      resolve(usable(seconds) ? seconds : 0);
    };
    probe.onloadedmetadata = () => {
      if (usable(probe.duration)) return done(probe.duration);
      // Seeking past the end makes the real length available
      try { probe.currentTime = 1e101; } catch { done(0); }
    };
    probe.ontimeupdate = () => done(probe.duration);
    probe.onerror = () => done(0);
    // A clip whose metadata never arrives is not held hostage
    timer = setTimeout(() => done(0), 15000);
    probe.src = url;
  });
}

// True when the picked video runs past the 3-minute limit
async function uploadVideoTooLong(file) {
  return (await uploadVideoSeconds(file)) > UPLOAD_VIDEO_MAX_SECONDS + 0.5;
}

// What the app server and Drive are told the file is
function uploadContentType(file) {
  const stated = uploadStatedType(file);
  if (stated) return stated;
  const ext = uploadExtension(file);
  return UPLOAD_VIDEO_TYPES[ext] || UPLOAD_IMAGE_TYPES[ext] || 'image/jpeg';
}

function uploadFileName(blob) {
  if (blob.name) return blob.name;
  const type = uploadContentType(blob);
  const ext = Object.keys(UPLOAD_VIDEO_TYPES).find(key => UPLOAD_VIDEO_TYPES[key] === type)
    || Object.keys(UPLOAD_IMAGE_TYPES).find(key => UPLOAD_IMAGE_TYPES[key] === type)
    || 'jpg';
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

// The one way the app stores a file. Throws when Drive is not connected, so the
// form can say so instead of pretending the file was saved.
async function uploadMedia(blob, onProgress) {
  const url = await gdriveUpload(blob, onProgress);
  if (!url) throw new Error('Google Drive is not connected — connect it in Admin > Storage');
  return url;
}
