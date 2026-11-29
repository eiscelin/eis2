// Passes one slice of a file to its Google Drive upload session. A serverless
// host caps a request body at about 4.5 MB, so the browser sends a video in
// chunks that are small enough to pass.
import { settings, canStore, readConnection, uploadChunk, finishUpload } from '../_drive.js';

export const config = { api: { bodyParser: false } };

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

  const session = decodeURIComponent(req.headers['x-upload-url'] || '');
  if (!session.startsWith('https://www.googleapis.com/')) {
    res.status(400).json({ error: 'Unknown upload session' });
    return;
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const file = Buffer.concat(chunks);
  if (!file.length) {
    res.status(400).json({ error: 'No file received' });
    return;
  }

  try {
    const result = await uploadChunk(
      session,
      req.headers['content-type'],
      req.headers['content-range'],
      file
    );
    if (result.id) {
      // The slice that completed the file shares it, so the browser does not
      // wait on another function call to hear where the file lives
      const url = await finishUpload(result.id, req.headers['content-type'] || '');
      res.status(200).json({ ...result, url });
      return;
    }
    res.status(200).json(result);
  } catch (error) {
    res.status(502).json({ error: error.message || 'Google Drive upload failed' });
  }
}
