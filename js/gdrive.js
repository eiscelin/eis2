// Google Drive storage. The app server holds the connected account, so the
// browser only hands the file to the server. A video is far bigger than the
// 4.5 MB a hosted serverless function accepts, so anything over
// GDRIVE_DIRECT_MAX goes straight from the browser into Drive: the server only
// opens the upload session, then shares the finished file. Returns '' when
// Google Drive is not connected, so the caller can say so.
const GDRIVE_DIRECT_MAX = 4 * 1024 * 1024;

// The bytes of a big file go to Drive itself, which answers with the new file
function drivePut(uploadUrl, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = e => {
        if (e.lengthComputable && e.total) onProgress(e.loaded / e.total);
      };
    }
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch { data = {}; }
      if (xhr.status < 200 || xhr.status >= 300) return reject(new Error('Google Drive upload failed'));
      resolve(data);
    };
    xhr.onerror = () => reject(new Error('The upload connection dropped'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));
    xhr.send(blob);
  });
}

// Returns null when this server has no session endpoint, so the caller can fall
// back to the single request that carries the whole file.
async function gdriveDirectUpload(blob, onProgress) {
  const type = blob.type || 'application/octet-stream';
  const session = await uploadRequest({
    url: '/api/drive/session',
    headers: {
      'Content-Type': type,
      'X-File-Name': encodeURIComponent(uploadFileName(blob)),
      'X-File-Size': String(blob.size)
    }
  });
  if (session.status === 404) return null;
  if (session.status === 501) return '';
  let info = {};
  try { info = JSON.parse(session.text || '{}'); } catch { info = {}; }
  if (!session.ok || !info.uploadUrl) throw new Error(info.error || 'Google Drive upload failed');

  const file = await drivePut(info.uploadUrl, blob, onProgress);
  if (!file.id) throw new Error('Google Drive did not return the file');

  const done = await uploadRequest({
    url: '/api/drive/finish',
    headers: { 'Content-Type': type, 'X-File-Id': file.id }
  });
  let saved = {};
  try { saved = JSON.parse(done.text || '{}'); } catch { saved = {}; }
  if (done.ok && saved.url) return saved.url;
  return (type.startsWith('video/') ? '/api/drive/media/' : 'https://lh3.googleusercontent.com/d/') + file.id;
}

async function gdriveUpload(blob, onProgress) {
  if (blob.size > GDRIVE_DIRECT_MAX) {
    const direct = await gdriveDirectUpload(blob, onProgress);
    if (direct !== null) return direct;
  }
  const res = await uploadRequest({
    url: '/api/drive/upload',
    headers: {
      'Content-Type': blob.type || 'image/jpeg',
      'X-File-Name': encodeURIComponent(uploadFileName(blob))
    },
    body: blob,
    onProgress
  });
  if (res.status === 404 || res.status === 501) return '';
  let data = {};
  try { data = JSON.parse(res.text || '{}'); } catch { data = {}; }
  if (!res.ok || !data.url) throw new Error(data.error || 'Google Drive upload failed');
  return data.url;
}
