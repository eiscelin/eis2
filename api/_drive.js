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

// The fixed address the app lives at, e.g. https://meday.vercel.app. Setting
// PUBLIC_APP_URL keeps Google's registered callback the same for every deploy,
// instead of following whatever preview host the browser happens to use.
function configuredAppUrl() {
  return (process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
}

export function requestOrigin(req) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  const proto = req.headers['x-forwarded-proto'] || 'https';
  return proto + '://' + host;
}

export function publicOrigin(req) {
  return configuredAppUrl() || requestOrigin(req);
}

// True when sign-in has to begin on the fixed address, because Google will send
// the browser back there and the browser only has its proof-cookie there.
export function needsCanonicalHop(req) {
  const fixed = configuredAppUrl();
  return Boolean(fixed) && fixed !== requestOrigin(req);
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

async function driveError(res) {
  const data = await res.json().catch(() => ({}));
  return (data.error && data.error.message) || 'Google Drive upload failed';
}

// Anyone with the link can open it, so a post keeps showing its media
async function shareWithToken(token, fileId) {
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

// Shares a file the browser uploaded itself, before the app shows it
export async function shareFile(fileId) {
  const token = await accessToken();
  if (!token) return;
  await shareWithToken(token, fileId);
}

// Opens a resumable upload session with Drive and answers its address. The
// browser is handed that address, so a 99 MB video can go straight to Google:
// a serverless function's small request limit never applies, and the bytes
// cross the network once instead of twice. When the browser cannot reach Drive
// itself, the app carries the chunks into this same session.
export async function createUploadSession(contentType, filename, size, origin) {
  const token = await accessToken();
  if (!token) throw new Error('Google Drive is not connected');
  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Type': contentType,
    'X-Upload-Content-Length': String(size)
  };
  // Drive ties the session to the origin that opened it, and answers the
  // browser's own PUT with that origin only — without it the upload is refused
  if (origin) headers.Origin = origin;
  const start = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: safeFilename(filename, contentType), mimeType: contentType })
    }
  );
  if (!start.ok) throw new Error(await driveError(start));
  const uploadUrl = start.headers.get('location');
  if (!uploadUrl) throw new Error('Google Drive did not accept the upload');
  return uploadUrl;
}

// Resumable upload into the connected Drive, then share it by link.
export async function uploadToDrive(buffer, contentType, filename) {
  const token = await accessToken();
  if (!token) throw new Error('Google Drive is not connected');
  const uploadUrl = await createUploadSession(contentType, filename, buffer.length);
  const put = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: buffer
  });
  if (!put.ok) throw new Error(await driveError(put));
  const file = await put.json().catch(() => ({}));
  if (!file.id) throw new Error('Google Drive did not return the file');
  await shareWithToken(token, file.id);
  return drivePublicUrl(file.id, contentType);
}
  const token = await accessToken();
  if (!token) throw new Error('Google Drive is not connected');
  const headers = {
    Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json; charset=UTF-8',
    'X-Upload-Content-Type': contentType
  };
  if (size) headers['X-Upload-Content-Length'] = String(size);
  const start = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: safeFilename(filename, contentType), mimeType: contentType })
    }
  );
  if (!start.ok) throw new Error(await driveError(start));
  const uploadUrl = start.headers.get('location');
  if (!uploadUrl) throw new Error('Google Drive did not accept the upload');
  return { uploadUrl };
}

// Only a Drive session this app opened may be forwarded to.
export function isDriveSession(url) {
  return /^https:\/\/www\.googleapis\.com\/upload\/drive\/v3\/files\?/.test(url || '');
}

// Hands one chunk of the file to the Drive session the browser was given.
// Google refuses an upload straight from the page, so the bytes come through
// here; Drive answers 308 until the last chunk, then the finished file.
export async function forwardChunk(session, body, contentRange) {
  const res = await fetch(session, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': contentRange },
    body
  });
  if (res.status === 200 || res.status === 201) {
    const file = await res.json().catch(() => ({}));
    return { done: true, fileId: file.id || '' };
  }
  if (res.status === 308) {
    const range = /bytes=0-(\d+)/.exec(res.headers.get('range') || '');
    return { done: false, received: range ? Number(range[1]) + 1 : null };
  }
  const data = await res.json().catch(() => ({}));
  throw new Error((data.error && data.error.message) || 'Google Drive upload failed');
}

// Gives up on a session that will not finish, so its bytes stop counting.
export async function cancelSession(session) {
  const token = await accessToken();
  if (!token) return;
  try {
    await fetch(session, { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
  } catch {
    /* a session left to expire is harmless */
  }
}

// Shares the uploaded file by link, so a post keeps showing its picture, and
// answers where the app should show it.
export async function publishUpload(fileId, contentType) {
  const token = await accessToken();
  if (!token) throw new Error('Google Drive is not connected');
  await shareWithToken(token, fileId);
  return drivePublicUrl(fileId, contentType);
}
