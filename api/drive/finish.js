// Shares a file the browser uploaded straight into Drive, and gives back the
// address the app shows it from.
import { settings, canStore, readConnection, shareFile, drivePublicUrl } from '../../lib/drive.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const fileId = String(req.headers['x-file-id'] || '');
  if (!/^[A-Za-z0-9_-]+$/.test(fileId)) {
    res.status(400).json({ error: 'Unknown file' });
    return;
  }
  const contentType = req.headers['content-type'] || 'video/mp4';
  const connection = settings() && canStore() ? await readConnection() : {};
  if (!connection.refresh_token) {
    res.status(501).json({ error: 'Google Drive is not connected' });
    return;
  }
  await shareFile(fileId);
  res.status(200).json({ url: drivePublicUrl(fileId, contentType) });
}
