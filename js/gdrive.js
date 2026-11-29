// Google Drive storage. The app server holds the connected account, so the
// browser asks it for a resumable session and then hands it the file in pieces:
// a phone photo or clip under the app's 100 MB limit then never has to fit in a
// single request body, which stops at a few megabytes. Returns '' when Google
// Drive is not connected, so the caller can say so.
var GDRIVE_CHUNK = 4 * 1024 * 1024;   // under the server's 4.5 MB request body cap

function gdriveJson(text) {
  try { return JSON.parse(text || '{}'); } catch { return {}; }
}

async function gdriveUpload(blob, onProgress) {
  const contentType = blob.type || 'image/jpeg';
  const name = uploadFileName(blob);

  const session = await uploadRequest({
    url: '/api/drive/session',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contentType, name, size: blob.size })
  });
  if (session.status === 404 || session.status === 501) return '';
  const uploadUrl = session.ok ? gdriveJson(session.text).uploadUrl || '' : '';
  if (!uploadUrl) throw new Error(gdriveJson(session.text).error || 'Google Drive upload failed');

  // Each piece reports its own share of the whole, so the form's bar still
  // moves once across the entire file
  let id = '';
  for (let start = 0; start < blob.size; start += GDRIVE_CHUNK) {
    const end = Math.min(start + GDRIVE_CHUNK, blob.size);
    const res = await uploadRequest({
      url: '/api/drive/chunk',
      headers: {
        'Content-Type': contentType,
        'X-Upload-Url': uploadUrl,
        'X-Upload-Range': 'bytes ' + start + '-' + (end - 1) + '/' + blob.size
      },
      body: blob.slice(start, end),
      onProgress: onProgress
        ? sent => onProgress((start + sent * (end - start)) / blob.size)
        : null
    });
    const data = gdriveJson(res.text);
    if (!res.ok) throw new Error(data.error || 'Google Drive upload failed');
    if (data.id) { id = data.id; break; }
  }
  if (!id) throw new Error('Google Drive did not return the file');

  const done = await uploadRequest({
    url: '/api/drive/finish',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, contentType })
  });
  const data = gdriveJson(done.text);
  if (!done.ok || !data.url) throw new Error(data.error || 'Google Drive upload failed');
  return data.url;
}
