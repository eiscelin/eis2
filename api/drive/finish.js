// Shares a file the browser just uploaded into Google Drive and returns the URL
// the app stores.
import { settings, canStore, readConnection, finishUpload } from '../_drive.js';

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
  const fileId = String(body.id || '').replace(/[^A-Za-z0-9_-]/g, '');
  if (!fileId) {
    res.status(400).json({ error: 'No file id received' });
    return;
  }

  try {
    const url = await finishUpload(fileId, body.type || '');
    res.status(200).json({ url });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
