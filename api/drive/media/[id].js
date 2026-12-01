// Streams a video stored in the connected Google Drive back to the browser.
//
// A player cannot be handed Drive's own address: Google answers a cross-site
// media request (Sec-Fetch-Site: cross-site, which every browser sends) with a
// 403, so a clip pointed straight at Drive never starts. The bytes pass through
// here instead, with the browser's Range requests intact, so the clip plays at
// once. A clip already watched replays from the phone's own cache — the answer
// is public and immutable — so a repeat does not come back through here.
import { accessToken } from '../../../lib/drive.js';

// The file is shared anyone-with-the-link, so Drive's public copy answers when
// the app has no connected account of its own
const publicUrl = id =>
  'https://drive.usercontent.google.com/download?id=' + id + '&export=view';

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const id = String(req.query.id || '');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: 'Unknown file' });
    return;
  }

  let token = null;
  try {
    token = await accessToken();
  } catch {
    token = null;
  }

  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (req.headers.range) headers.Range = req.headers.range;

  const upstream = await fetch(
    token
      ? 'https://www.googleapis.com/drive/v3/files/' + id + '?alt=media'
      : publicUrl(id),
    { headers }
  );
  if (!upstream.ok) {
    res.status(upstream.status === 404 ? 404 : 502).json({ error: 'Google Drive could not serve the video' });
    return;
  }

  res.status(upstream.status);
  res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
  ['content-length', 'content-range'].forEach(name => {
    const value = upstream.headers.get(name);
    if (value) res.setHeader(name, value);
  });
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  if (req.method === 'HEAD' || !upstream.body) {
    res.end();
    return;
  }

  const reader = upstream.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    res.write(Buffer.from(value));
  }
  res.end();
}
