// Google Drive storage. The app server holds the connected account, so the
// browser only hands the file to the server.
//
// A phone video is far bigger than a serverless host lets one request body be
// (Vercel caps it at about 4.5 MB), so the file is cut into chunks: the app asks
// Drive for a resumable session, sends each chunk through the server, and Drive
// stitches them back together. A photo or a short clip is a single chunk.
const GDRIVE_CHUNK = 4 * 1024 * 1024;

function gdriveJson(res) {
  try { return JSON.parse(res.text || '{}'); } catch { return {}; }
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

  let fileId = '';
  for (let start = 0; start < total; start += GDRIVE_CHUNK) {
    const end = Math.min(start + GDRIVE_CHUNK, total);
    const res = await uploadRequest({
      url: '/api/drive/chunk',
      method: 'POST',
      headers: {
        'Content-Type': chunkType,
        'X-Upload-Url': encodeURIComponent(session.session),
        'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + total
      },
      body: blob.slice(start, end),
      onProgress: onProgress
        ? fraction => onProgress((start + (end - start) * fraction) / total)
        : null
    });
    const data = gdriveJson(res);
    if (!res.ok) throw new Error(data.error || 'Google Drive upload failed');
    if (data.id) fileId = data.id;
  }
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
