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

// A warm function keeps what it just looked up. A playing clip asks for a new
// range every few seconds and an upload sends a piece every few megabytes, so a
// database lookup and an OAuth round trip before each of those is what made
// both feel slow.
let connectionCache = { row: null, at: 0 };
let tokenCache = { token: '', refresh: '', expires: 0 };
const CONNECTION_TTL_MS = 60000;

export async function readConnection() {
  if (!canStore()) return {};
  if (connectionCache.row && Date.now() - connectionCache.at < CONNECTION_TTL_MS) {
    return connectionCache.row;
  }
  try {
    const rows = await supabaseRequest(
      'storage_connections?provider=eq.google&select=refresh_token,email'
    );
    const row = rows && rows[0] ? rows[0] : {};
    connectionCache = { row, at: Date.now() };
    return row;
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
  connectionCache = { row: null, at: 0 };
  tokenCache = { token: '', refresh: '', expires: 0 };
}

export async function clearConnection() {
  connectionCache = { row: null, at: 0 };
  tokenCache = { token: '', refresh: '', expires: 0 };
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
  if (tokenCache.token && tokenCache.refresh === refreshToken && tokenCache.expires > Date.now()) {
    return tokenCache.token;
  }
  try {
    const data = await tokenRequest({
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    });
    const token = data.access_token || null;
    if (token) {
      const seconds = Math.max(60, (Number(data.expires_in) || 3600) - 120);
      tokenCache = { token, refresh: refreshToken, expires: Date.now() + seconds * 1000 };
    }
    return token;
  } catch (error) {
    tokenCache = { token: '', refresh: '', expires: 0 };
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

async function driveError(res) {
  const data = await res.json().catch(() => ({}));
  return (data.error && data.error.message) || 'Google Drive upload failed';
}

// A resumable session the browser can PUT the file to itself. A phone's photo or
// clip is then never handed to this app's server, whose request body stops at a
// few megabytes (4.5 MB on Vercel), which is why anything past that failed.
export async function startUploadSession(contentType, filename, size) {
  const token = await accessToken();
  if (!token) throw new Error('Google Drive is not connected');
  const start = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': contentType,
        ...(size > 0 ? { 'X-Upload-Content-Length': String(size) } : {})
      },
      body: JSON.stringify({ name: safeFilename(filename, contentType), mimeType: contentType })
    }
  );
  if (!start.ok) throw new Error(await driveError(start));
  const uploadUrl = start.headers.get('location');
  if (!uploadUrl) throw new Error('Google Drive did not accept the upload');
  return uploadUrl;
}

// The session address is the only thing that may be put to, so a request can
// never be pointed at another host
export function isDriveSessionUrl(url) {
  return /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?[^#]*upload_id=/.test(String(url || ''));
}

// One piece of the file into the open session. A piece stays under the app
// server's request body cap (4.5 MB on Vercel), which is what lets a 100 MB clip
// upload at all: Google's own endpoint refuses the browser's preflight, so the
// pieces go through the app instead of straight to Google.
export async function sendChunk(uploadUrl, chunk, contentType, range) {
  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType, 'Content-Range': range },
    body: chunk
  });
  if (put.status === 308) return { done: false };
  if (!put.ok) throw new Error(await driveError(put));
  const file = await put.json().catch(() => ({}));
  if (!file.id) throw new Error('Google Drive did not return the file');
  return { done: true, id: file.id };
}

// Anyone with the link can open it, so a post keeps showing its picture
export async function shareFile(fileId) {
  const token = await accessToken();
  if (!token) throw new Error('Google Drive is not connected');
  try {
    await fetch('https://www.googleapis.com/drive/v3/files/' + fileId + '/permissions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'reader', type: 'anyone' })
    });
  } catch {
    /* the file still uploads; only the public link is missing */
  }
}

// Resumable upload into the connected Drive, then share it by link.
export async function uploadToDrive(buffer, contentType, filename) {
  const uploadUrl = await startUploadSession(contentType, filename, buffer.length);
  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: buffer
  });
  if (!put.ok) throw new Error(await driveError(put));
  const file = await put.json().catch(() => ({}));
  if (!file.id) throw new Error('Google Drive did not return the file');
  await shareFile(file.id);
  return drivePublicUrl(file.id, contentType);
}
