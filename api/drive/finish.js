// Called once the browser has put the bytes into Drive itself: shares the new
// file so a post can show it, and answers with the address the app stores.
import { settings, canStore, readConnection, shareFile, drivePublicUrl } from '../_drive.js';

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
  const id = String(body.id || '');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: 'Unknown file' });
    return;
  }
  const contentType = String(body.contentType || 'image/jpeg');
  try {
    await shareFile(id);
    res.status(200).json({ url: drivePublicUrl(id, contentType) });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
