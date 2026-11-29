// Hands the browser a Google Drive upload session. The file itself goes
// straight from the browser to Google, so a video never hits the small request
// body limit a serverless host puts on this function.
import { settings, canStore, readConnection, createUploadSession } from '../_drive.js';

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

  const body = req.body || {};
  try {
    const session = await createUploadSession(body.name || '', body.type || '', body.size || 0);
    // The browser sends the slices straight to Drive; a slice that has to come
    // through this function instead must stay under the host's request body cap
    res.status(200).json({ ...session, chunk: 4 * 1024 * 1024 });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
