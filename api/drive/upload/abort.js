// Gives up on an upload that will not finish.
import { isDriveSession, cancelSession } from '../../../lib/drive.js';

export default async function handler(req, res) {
  const session = String(req.headers['x-drive-upload'] || '');
  if (!isDriveSession(session)) {
    res.status(400).json({ error: 'Unknown upload' });
    return;
  }
  await cancelSession(session);
  res.status(204).end();
}
