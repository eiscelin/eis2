// Every photo, video and file is stored in the owner's own Google Drive
// (Google One) — the app's only storage. The browser hands the file to the app
// server, which uploads it with the connected account, so no storage keys ever
// reach the page.

// The app server's ceilings. A phone records big clips, so a video gets room
// far beyond a photo's.
const UPLOAD_VIDEO_MAX = 250 * 1024 * 1024;
const UPLOAD_IMAGE_MAX = 20 * 1024 * 1024;
const UPLOAD_VIDEO_MAX_MB = UPLOAD_VIDEO_MAX / (1024 * 1024);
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
