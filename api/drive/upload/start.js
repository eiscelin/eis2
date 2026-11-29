// Opens the upload, then hands the browser Drive's own session address so the
// file goes straight to Google. Returns 501 when Drive is not connected.
import { settings, canStore, readConnection, createUploadSession } from '../../_drive.js';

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
  try {
    const session = await createUploadSession(
      req.headers['content-type'] || 'image/jpeg',
      req.headers['x-file-name'] || '',
      Number(req.headers['x-file-size'] || 0)
    );
    res.status(200).json(session);
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
