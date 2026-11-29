// Puts one piece of a file into an open Google Drive session. The browser sends
// the file here in pieces smaller than the server's request body cap (4.5 MB on
// Vercel), so a clip anywhere under the app's 100 MB limit uploads.
import { settings, canStore, readConnection, sendChunk, isDriveSessionUrl } from '../_drive.js';

// A piece arrives over a phone's uplink and is passed on to Google, so the
// function is given more than the 10 second default
export const config = { api: { bodyParser: false, sizeLimit: '8mb' }, maxDuration: 30 };

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const connection = settings() && canStore() ? await readConnection() : {};
  if (!connection.refresh_token) {
    res.status(501).json({ error: 'Google Drive is not connected' });
    return;
  }

  const uploadUrl = String(req.headers['x-upload-url'] || '');
  const range = String(req.headers['x-upload-range'] || '');
  if (!isDriveSessionUrl(uploadUrl) || !/^bytes \d+-\d+\/\d+$/.test(range)) {
    res.status(400).json({ error: 'Bad request' });
    return;
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  if (!body.length) {
    res.status(400).json({ error: 'No file received' });
    return;
  }

  try {
    const result = await sendChunk(uploadUrl, body, req.headers['content-type'] || 'application/octet-stream', range);
    res.status(200).json(result);
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
