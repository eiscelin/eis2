// Opens a Google Drive upload session the browser can send a big video to
// directly, because a serverless function refuses a request body over 4.5 MB.
import { settings, canStore, readConnection, createUploadSession, publicOrigin } from '../../lib/drive.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const contentType = req.headers['content-type'] || 'video/mp4';
  const connection = settings() && canStore() ? await readConnection() : {};
  if (!connection.refresh_token) {
    res.status(501).json({ error: 'Google Drive is not connected' });
    return;
  }
  const size = Number(req.headers['x-file-size'] || 0);
  if (!size) {
    res.status(400).json({ error: 'No file size received' });
    return;
  }
  try {
    const origin = req.headers.origin || publicOrigin(req);
    const uploadUrl = await createUploadSession(contentType, req.headers['x-file-name'] || '', size, origin);
    res.status(200).json({ uploadUrl });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
