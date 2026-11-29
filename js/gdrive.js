// Google Drive storage. The app server holds the connected account and asks
// Drive for a resumable upload session; the file's bytes then go straight from
// the browser to Drive. A video used to travel through the app server as well,
// so it could never go faster than the slower of the two links — now it makes
// one trip, at the speed of the member's own connection.
//
// A host caps one request body at a few megabytes, so the file still goes up in
// slices. A slice that cannot go straight (a blocked cross-site request, a
// dropped connection) is handed to the app server instead, and a slice Drive
// already holds is never sent twice.
const GDRIVE_CHUNK = 4 * 1024 * 1024;

function gdriveJson(res) {
  try { return JSON.parse(res.text || '{}'); } catch { return {}; }
}

// One slice, straight to the upload session Drive handed out
function gdrivePut(session, type, blob, start, end, total, onProgress) {
  return uploadRequest({
    url: session,
    method: 'PUT',
    headers: {
      'Content-Type': type,
      'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + total
    },
    body: blob.slice(start, end),
    onProgress: onProgress
      ? fraction => onProgress((start + (end - start) * fraction) / total)
      : null
  });
}

// The same slice through the app server, which passes it on to Drive
function gdriveRelay(session, type, blob, start, end, total, onProgress) {
  return uploadRequest({
    url: '/api/drive/chunk',
    method: 'POST',
    headers: {
      'Content-Type': type,
      'X-Upload-Url': encodeURIComponent(session),
      'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + total
    },
    body: blob.slice(start, end),
    onProgress: onProgress
      ? fraction => onProgress((start + (end - start) * fraction) / total)
      : null
  });
}

async function gdriveUpload(blob, onProgress) {
  const type = uploadContentType(blob);
  const total = blob.size;
  const started = await uploadRequest({
    url: '/api/drive/session',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: uploadFileName(blob), type: type, size: total })
  });
  if (started.status === 501) return '';
  const session = gdriveJson(started);
  if (!started.ok || !session.session) throw new Error(session.error || 'Google Drive upload failed');
  const chunkType = session.type || type;
  const slice = Number(session.chunk) > 0 ? Number(session.chunk) : GDRIVE_CHUNK;

  let direct = true;
  let offset = 0;
  let fileId = '';
  let url = '';
  while (offset < total) {
    const end = Math.min(offset + slice, total);
    let data = null;
    if (direct) {
      try {
        const res = await gdrivePut(session.session, chunkType, blob, offset, end, total, onProgress);
        // 308 is Drive saying "slice taken, send the next one"
        if (res.ok || res.status === 308) data = gdriveJson(res);
        else direct = false;
      } catch {
        direct = false;
      }
    }
    if (!data) {
      const res = await gdriveRelay(session.session, chunkType, blob, offset, end, total, onProgress);
      data = gdriveJson(res);
      // Drive may already hold this slice, from an answer that never came back:
      // carry on from where the upload really stands instead of failing it
      const held = Number(data.offset);
      if (res.status === 409 && held > offset) {
        offset = held;
        continue;
      }
      if (!res.ok) throw new Error(data.error || 'Google Drive upload failed');
    }
    if (data.id) fileId = data.id;
    // The slice that completed the file shares it, so no extra round trip
    if (data.url) url = data.url;
    offset = end;
  }
  if (url) return url;
  if (!fileId) throw new Error('Google Drive did not return the file');

  const done = await uploadRequest({
    url: '/api/drive/finish',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: fileId, type: chunkType })
  });
  const result = gdriveJson(done);
  if (!done.ok || !result.url) throw new Error(result.error || 'Google Drive upload failed');
  return result.url;
}
