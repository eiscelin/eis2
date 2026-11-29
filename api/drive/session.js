// Hands the browser a Google Drive resumable session so a phone's photo or clip
// goes straight into Drive instead of through this server, whose request body
// stops at 4.5 MB — under the 100 MB the app allows. Returns 501 when Drive is
// not connected.
import { settings, canStore, readConnection, startUploadSession } from '../_drive.js';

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
  const contentType = String(body.contentType || 'image/jpeg');
  try {
    const uploadUrl = await startUploadSession(contentType, String(body.name || ''), Number(body.size) || 0);
    res.status(200).json({ uploadUrl });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
