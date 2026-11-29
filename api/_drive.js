// Google Drive storage for the Vercel deployment.
// The connected account is kept in Supabase, because a serverless function has
// no disk that survives between requests. Only the service role key can reach
// that table, so the refresh token never leaves the server.
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const AUTH_ENDPOINT = AUTH_URL;

export function settings() {
  const clientId = process.env.GOOGLE_CLIENT_ID || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

// The service role key is what lets the functions save the connection.
export function canStore() {
  return Boolean((process.env.SUPABASE_URL || '') && (process.env.SUPABASE_SERVICE_ROLE_KEY || ''));
}

export function publicOrigin(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return proto + '://' + host;
}

// Must match the address the browser sees, or Google refuses the callback.
export function redirectUri(req) {
  return publicOrigin(req) + '/oauth/google/callback';
}

function supabase() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) return null;
  return { url, key };
}

async function supabaseRequest(path, init = {}) {
  const db = supabase();
  if (!db) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set');
  const res = await fetch(db.url + '/rest/v1/' + path, {
    ...init,
    headers: {
      apikey: db.key,
      Authorization: 'Bearer ' + db.key,
      'Content-Type': 'application/json',
      ...(init.headers || {})
    }
  });
  if (!res.ok) throw new Error('Supabase request failed (' + res.status + ')');
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

export async function readConnection() {
  if (!canStore()) return {};
  try {
    const rows = await supabaseRequest(
      'storage_connections?provider=eq.google&select=refresh_token,email'
    );
    return rows && rows[0] ? rows[0] : {};
  } catch {
    return {};
  }
}

export async function saveConnection(connection) {
  await supabaseRequest('storage_connections?on_conflict=provider', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ provider: 'google', ...connection })
  });
}

export async function clearConnection() {
  if (!canStore()) return;
  try {
    await supabaseRequest('storage_connections?provider=eq.google', { method: 'DELETE' });
  } catch {
    /* a missing row is the same as a cleared connection */
  }
}

export async function tokenRequest(payload) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(payload).toString()
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error_description || data.error || 'Google sign-in failed');
    error.status = res.status;
    throw error;
  }
  return data;
}

// A fresh access token from the stored refresh token, or null when not connected.
export async function accessToken() {
  const cfg = settings();
  if (!cfg) return null;
  const { refresh_token: refreshToken } = await readConnection();
  if (!refreshToken) return null;
  try {
    const data = await tokenRequest({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    });
    return data.access_token || null;
  } catch (error) {
    // Revoked or expired: forget the dead connection so the card offers a new one
    if (error.status === 400 || error.status === 401) await clearConnection();
    throw error;
  }
}

export function isVideo(contentType) {
  return (contentType || '').startsWith('video/');
}

// A picture renders straight from Google's image CDN. Videos stream back
// through this app, because Drive's own download links refuse playback.
export function drivePublicUrl(fileId, contentType) {
  if (isVideo(contentType)) return '/api/drive/media/' + fileId;
  return 'https://lh3.googleusercontent.com/d/' + fileId;
}

export function safeFilename(name, contentType) {
  const fallback = isVideo(contentType) ? 'upload.mp4' : 'upload.jpg';
  let decoded = '';
  try {
    decoded = decodeURIComponent(name || '');
  } catch {
    decoded = name || '';
  }
  const cleaned = decoded.split('/').pop().split('\\').pop().trim().replace(/[^\w.-]/g, '');
  return cleaned && cleaned.includes('.') ? cleaned : fallback;
}

// The Drive API answers {error: {message}}, the token endpoint answers
// {error: 'invalid_grant', error_description} — a dead connection has to say so.
async function driveError(res) {
  const data = await res.json().catch(() => ({}));
  if (data.error && data.error.message) return data.error.message;
  if (data.error === 'invalid_grant') {
    return 'The Google Drive connection has expired — reconnect it in Admin > Storage';
  }
  return data.error_description || 'Google Drive upload failed';
}

// Ask Drive for a resumable session the browser finishes itself. The file never
// passes through this function, so the host's small request body limit no
// longer caps a video's size.
export async function createUploadSession(filename, contentType, length) {
  const token = await accessToken();
  if (!token) throw new Error('Google Drive is not connected');
  const type = contentType || 'image/jpeg';
  const start = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': type,
        'X-Upload-Content-Length': String(Number(length) || 0)
      },
      body: JSON.stringify({ name: safeFilename(filename, type), mimeType: type })
    }
  );
  if (!start.ok) throw new Error(await driveError(start));
  const session = start.headers.get('location');
  if (!session) throw new Error('Google Drive did not accept the upload');
  return { session, type };
}

// One slice of a file, passed on to the upload session Drive handed out. 308 is
// Drive saying "send the next slice", not a failure.
// How many bytes Drive already holds for a session. A slice the browser sent
// straight to Drive can land while its answer is lost on the way back, and
// sending it again would be refused.
export async function uploadOffset(session, total) {
  try {
    const res = await fetch(session, {
      method: 'PUT',
      headers: { 'Content-Range': 'bytes */' + (Number(total) || 0) }
    });
    if (res.ok) return Number(total) || 0;
    const match = /bytes=0-(\d+)/.exec(res.headers.get('range') || '');
    return match ? Number(match[1]) + 1 : 0;
  } catch {
    return 0;
  }
}

export async function uploadChunk(session, contentType, contentRange, buffer) {
  const headers = { 'Content-Type': contentType || 'application/octet-stream' };
  if (contentRange) headers['Content-Range'] = contentRange;
  const put = await fetch(session, { method: 'PUT', headers, body: buffer, redirect: 'manual' });
  if (put.status === 308) return { ok: true };
  if (!put.ok) {
    const match = /bytes (\d+)-\d+\/(\d+)/.exec(contentRange || '');
    if (match) {
      const held = await uploadOffset(session, match[2]);
      if (held > Number(match[1])) return { offset: held };
    }
    throw new Error(await driveError(put));
  }
  const file = await put.json().catch(() => ({}));
  return file.id ? { id: file.id } : { ok: true };
}

// Share an uploaded file by link, then hand back the URL the app stores.
export async function finishUpload(fileId, contentType) {
  const token = await accessToken();
  if (!token) throw new Error('Google Drive is not connected');
  try {
    await fetch(
      'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) + '/permissions',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'reader', type: 'anyone' })
      }
    );
  } catch {
    /* the file still uploads; only the public link is missing */
  }
  return drivePublicUrl(fileId, contentType);
}

// Resumable upload into the connected Drive, then share it by link.
export async function uploadToDrive(buffer, contentType, filename) {
  const { session, type } = await createUploadSession(filename, contentType, buffer.length);
  const put = await fetch(session, {
    method: 'PUT',
    headers: { 'Content-Type': type },
    body: buffer
  });
  if (!put.ok) throw new Error(await driveError(put));
  const file = await put.json().catch(() => ({}));
  if (!file.id) throw new Error('Google Drive did not return the file');
  return finishUpload(file.id, type);
}
