// Carries one chunk of a file to the Drive session the browser was handed.
// A serverless function cannot take a 99 MB body, so the browser sends 4 MB at
// a time and this passes each one straight on to Drive.
import { isDriveSession, forwardChunk } from '../../../lib/drive.js';

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  if (req.method !== 'PUT') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const session = String(req.headers['x-drive-upload'] || '');
  if (!isDriveSession(session)) {
    res.status(400).json({ error: 'Unknown upload' });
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
    const result = await forwardChunk(
      session,
      body,
      String(req.headers['content-range'] || '')
    );
    res.status(200).json(result);
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
