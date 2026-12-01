// Google Drive storage. The app server holds the connected account, so the
// browser only hands the file to the server. Returns '' when Google Drive is
// not connected, so the caller can say so.
//
// A phone video can be 99 MB, and it goes up the fastest way the browser
// allows: the bytes are offered straight to the member's Drive, so they cross
// the network once. A hosted serverless function refuses a request body over
// 4.5 MB, so anything over GDRIVE_DIRECT_MAX only asks the app to open the
// session and to share the finished file. When the browser cannot reach Drive
// itself, the same file goes up through the app in 4 MB chunks with three in
// flight, so the slow mobile uplink is never idle while the last chunk is
// handed over, and a dropped connection carries on from the chunk Drive really
// has instead of sending 99 MB again.
const UPLOAD_CHUNK = 4 * 1024 * 1024; // a multiple of 256 KB, so Drive takes it whole
const UPLOAD_PARALLEL = 3;
const UPLOAD_TRIES = 3;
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

// Returns null when this deployment has no session endpoint, so the caller can
// send the file through the app instead.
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

function uploadReply(res) {
  let data = {};
  try { data = JSON.parse(res.text || '{}'); } catch { data = {}; }
  return data;
}

async function uploadCall(url, headers, body, method) {
  const res = await uploadRequest({ url, method: method || 'POST', headers, body });
  return { ok: res.ok, status: res.status, data: uploadReply(res) };
}

// One chunk, retried: the same range may be sent again safely, because the
// server answers from what Drive has really committed
async function sendChunk(id, body, at, end, total) {
  let lastError = new Error('Google Drive upload failed');
  for (let attempt = 0; attempt < UPLOAD_TRIES; attempt++) {
    let res = null;
    try {
      res = await uploadRequest({
        url: '/api/drive/upload/chunk?id=' + encodeURIComponent(id),
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Range': 'bytes ' + at + '-' + end + '/' + total
        },
        body
      });
    } catch (err) {
      lastError = err; // the connection dropped: send this chunk again
    }
    if (res) {
      const data = uploadReply(res);
      if (res.ok && data.received) return data.received;
      lastError = new Error(data.error || 'Google Drive upload failed');
      // A chunk the server refuses outright will not go through on a retry
      if (res.status >= 400 && res.status < 500 && res.status !== 408) throw lastError;
    }
    await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
  }
  throw lastError;
}

// ---- A deployment that opens the session itself (Vercel) -----------------
// Google refuses an upload straight from the page, so the session address the
// browser was handed comes back with each chunk and the bytes pass through the
// app, 4 MB at a time — a serverless function cannot take a 99 MB body. Drive
// wants the chunks in order, one after the other.
async function driveSessionUpload(blob, uploadUrl, onProgress) {
  const total = blob.size;
  const type = blob.type || 'application/octet-stream';
  let sent = 0;
  let misses = 0;
  try {
    while (sent < total) {
      const end = Math.min(sent + UPLOAD_CHUNK, total) - 1;
      let res = null;
      try {
        res = await uploadRequest({
          url: '/api/drive/upload/chunk',
          method: 'PUT',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-Drive-Upload': uploadUrl,
            'Content-Range': 'bytes ' + sent + '-' + end + '/' + total
          },
          body: blob.slice(sent, end + 1)
        });
      } catch (err) {
        // The connection dropped: the same range goes again, and the server
        // answers from what Drive really holds
        if (++misses > UPLOAD_TRIES) throw err;
        continue;
      }
      const data = uploadReply(res);
      if (!res.ok) throw new Error(data.error || 'Google Drive upload failed');
      // The last chunk finishes the file on Drive
      if (data.fileId) {
        if (onProgress && total) onProgress(1);
        const finish = await uploadCall(
          '/api/drive/upload/finish?id=' + encodeURIComponent(data.fileId) +
            '&type=' + encodeURIComponent(type),
          {}
        );
        if (!finish.ok || !finish.data.url) throw new Error(finish.data.error || 'Google Drive upload failed');
        return finish.data.url;
      }
      sent = data.received > sent ? data.received : end + 1;
      misses = 0;
      if (onProgress && total) onProgress(Math.min(sent, total) / total);
    }
    throw new Error('Google Drive upload failed');
  } catch (err) {
    uploadCall('/api/drive/upload/abort', { 'X-Drive-Upload': uploadUrl }, '').catch(() => {});
    throw err;
  }
}

// The same file through the app: 4 MB chunks with three in flight, so a slow
// mobile uplink never waits on the server, and Drive's own answer says where a
// dropped connection resumes.
async function gdriveProxiedUpload(blob, onProgress) {
  const total = blob.size;
  const start = await uploadCall('/api/drive/upload/start', {
    'Content-Type': blob.type || (fbFileIsVideo(blob) ? 'video/mp4' : 'image/jpeg'),
    'X-File-Name': encodeURIComponent(uploadFileName(blob)),
    'X-File-Size': String(total)
  });
  if (start.status === 404 || start.status === 501) return '';
  if (!start.ok) throw new Error(start.data.error || 'Google Drive upload failed');
  if (start.data.uploadUrl) return driveSessionUpload(blob, start.data.uploadUrl, onProgress);
  if (!start.data.id) throw new Error(start.data.error || 'Google Drive upload failed');

  const id = start.data.id;
  const offsets = [];
  for (let at = 0; at < total; at += UPLOAD_CHUNK) offsets.push(at);

  let next = 0;
  let sent = 0;
  const send = async () => {
    while (next < offsets.length) {
      const at = offsets[next++];
      const end = Math.min(at + UPLOAD_CHUNK, total) - 1;
      const received = await sendChunk(id, blob.slice(at, end + 1), at, end, total);
      // The server answers with the total Drive holds, which only moves forward
      if (received > sent) {
        sent = received;
        if (onProgress && total) onProgress(sent / total);
      }
    }
  };

  try {
    const lanes = Math.min(UPLOAD_PARALLEL, offsets.length);
    await Promise.all(Array.from({ length: lanes }, send));
    const finish = await uploadCall('/api/drive/upload/finish?id=' + encodeURIComponent(id), {});
    if (!finish.ok || !finish.data.url) throw new Error(finish.data.error || 'Google Drive upload failed');
    if (onProgress && total) onProgress(1);
    return finish.data.url;
  } catch (err) {
    uploadCall('/api/drive/upload/abort?id=' + encodeURIComponent(id), {}).catch(() => {});
    throw err;
  }
}

// A file goes up the fastest way the browser allows: straight into the
// member's Drive when the browser can reach it, through the app's chunks when
// it cannot.
async function gdriveUpload(blob, onProgress) {
  if (blob.size > GDRIVE_DIRECT_MAX) {
    let direct = null;
    try {
      direct = await gdriveDirectUpload(blob, onProgress);
    } catch (err) {
      direct = null; // Drive refused the browser's own PUT: send it through the app
    }
    if (direct !== null) return direct;
  }
  return gdriveProxiedUpload(blob, onProgress);
}
