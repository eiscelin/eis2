// Google Drive storage. The app server holds the connected account, so the
// browser only hands the file to the server. Returns '' when Google Drive is
// not connected, so callers fall back to the other storage providers.
// The app server runs as a serverless function, which refuses a body over a few
// megabytes: a bigger video could never get through it. It goes straight to the
// host that takes the file directly instead of failing here first and sending
// the whole thing a second time, which is what made a video feel slow
const GDRIVE_SERVER_MAX = 4 * 1024 * 1024;

async function gdriveUpload(blob, onProgress) {
  if (blob.size > GDRIVE_SERVER_MAX) return '';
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
