// The bytes went straight to Drive; this shares the finished file by link and
// answers where the app should show it.
import { publishUpload } from '../../../lib/drive.js';

export default async function handler(req, res) {
  const id = String((req.query && req.query.id) || '');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: 'Unknown file' });
    return;
  }
  try {
    const url = await publishUpload(id, String((req.query && req.query.type) || ''));
    res.status(200).json({ url });
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
