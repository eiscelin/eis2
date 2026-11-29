import http.server
import os
import json
import uuid
import datetime
import gzip
import mimetypes
import email.utils
import re
import shutil
import time
import urllib.request
import urllib.parse
import urllib.error

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_VIDEO_BYTES = 100 * 1024 * 1024

# The sandbox preview must always show the file being edited, so there the
# browser revalidates every asset. Anywhere else (a plain server.py deployment)
# static files may be reused for a while — phones on slow networks then skip
# almost every request on the next visit.
PREVIEW_MODE = os.environ.get('BASE44_PREVIEW_MODE') == '1'

WEBP_SOURCE_SUFFIXES = ('.jpg', '.jpeg', '.png')

# The slim image ships a short mime table, so the types this app serves are set
# here — a picture served under the wrong type is re-decoded by the browser
for _ext, _type in (
    ('.webp', 'image/webp'), ('.css', 'text/css'), ('.js', 'text/javascript'),
    ('.svg', 'image/svg+xml'), ('.json', 'application/json'), ('.mp4', 'video/mp4'),
    ('.webmanifest', 'application/manifest+json')
):
    mimetypes.add_type(_type, _ext)
COMPRESSIBLE_TYPES = ('text/', 'application/javascript', 'application/json', 'image/svg+xml')

# Compressed copies are kept in memory so a page's scripts are gzipped once,
# not on every request
_compressed = {}
_COMPRESSED_LIMIT = 8 * 1024 * 1024


def content_type_for(path):
    ctype = mimetypes.guess_type(path)[0] or 'application/octet-stream'
    if ctype in ('application/javascript', 'application/x-javascript'):
        return 'text/javascript; charset=utf-8'
    if ctype.startswith('text/') or ctype in ('application/json', 'image/svg+xml'):
        return ctype + '; charset=utf-8'
    return ctype


def compressed_body(path, mtime, data):
    """Return (bytes, gzipped) for a text asset, remembering the packed copy."""
    key = (path, mtime, len(data))
    cached = _compressed.get(key)
    if cached is not None:
        return cached, True
    packed = gzip.compress(data, 6)
    if len(packed) >= len(data):
        return data, False
    if sum(len(v) for v in _compressed.values()) + len(packed) > _COMPRESSED_LIMIT:
        _compressed.clear()
    _compressed[key] = packed
    return packed, True


def is_video(content_type):
    return (content_type or '').startswith('video/')


def safe_filename(name, content_type):
    """Keep the original name so Drive keeps the real video format."""
    default = 'upload.mp4' if is_video(content_type) else 'upload.jpg'
    name = os.path.basename(urllib.parse.unquote(name or '').strip())
    name = ''.join(c for c in name if c.isalnum() or c in '._-')
    return name if name and '.' in name else default


# ---- Google Drive storage ------------------------------------------------
# Uploads are kept in the owner's own Google Drive. The account is connected
# once from Admin > Settings; the refresh token lives on a writable volume so
# the connection survives a restart.
GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
GOOGLE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
DRIVE_STATE_PATH = os.environ.get('DRIVE_STATE_PATH') or '/data/google-drive.json'
DRIVE_MEDIA_PATH = re.compile(r'^/api/drive/media/([A-Za-z0-9_-]+)$')

# The sandbox preview keeps no Drive connection of its own: it borrows the one
# the live deployment already holds, so a file uploaded in the preview lands in
# the same Drive as the published site.
DRIVE_UPSTREAM = (os.environ.get('DRIVE_UPSTREAM') or '').rstrip('/')


def drive_upstream():
    """True when this server has no Drive connection and must borrow the live one."""
    return bool(DRIVE_UPSTREAM) and not (
        google_oauth_settings() and drive_state().get('refresh_token'))

# Short-lived OAuth attempts, so a stale callback link cannot be replayed
_drive_states = {}

# The Drive access token already fetched, so streaming a video does not wait on
# a fresh token for every range the player asks for
_drive_token_cache = {'token': '', 'refresh': '', 'expires': 0.0}


def google_oauth_settings():
    """Client id and secret of the Google Cloud OAuth client, once configured."""
    client_id = os.environ.get('GOOGLE_CLIENT_ID', '')
    client_secret = os.environ.get('GOOGLE_CLIENT_SECRET', '')
    if not client_id or not client_secret:
        return None
    return {'client_id': client_id, 'client_secret': client_secret}


def drive_state():
    try:
        with open(DRIVE_STATE_PATH, encoding='utf-8') as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def save_drive_state(state):
    folder = os.path.dirname(DRIVE_STATE_PATH)
    if folder:
        os.makedirs(folder, exist_ok=True)
    tmp = DRIVE_STATE_PATH + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        json.dump(state, fh)
    os.replace(tmp, DRIVE_STATE_PATH)


def clear_drive_state():
    try:
        os.remove(DRIVE_STATE_PATH)
    except OSError:
        pass
    _drive_token_cache.update(token='', refresh='', expires=0.0)


def google_token_request(payload):
    body = urllib.parse.urlencode(payload).encode()
    req = urllib.request.Request(
        GOOGLE_TOKEN_URL,
        data=body,
        headers={'Content-Type': 'application/x-www-form-urlencoded'}
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.loads(res.read().decode())


def drive_access_token(force=False):
    """An access token from the stored refresh token, or None when not connected.

    A token lasts an hour, and a video player asks for a new range every few
    seconds: asking Google for a token on each of those would delay the first
    frame, so the token is reused until shortly before it expires.
    """
    settings = google_oauth_settings()
    state = drive_state()
    refresh = state.get('refresh_token')
    if not settings or not refresh:
        return None
    cached = _drive_token_cache
    if not force and cached['token'] and cached['refresh'] == refresh and cached['expires'] > time.time():
        return cached['token']
    try:
        data = google_token_request({
            'client_id': settings['client_id'],
            'client_secret': settings['client_secret'],
            'refresh_token': refresh,
            'grant_type': 'refresh_token'
        })
        token = data.get('access_token')
        if token:
            cached.update(token=token, refresh=refresh,
                          expires=time.time() + max(60, int(data.get('expires_in') or 3600) - 120))
        return token
    except urllib.error.HTTPError as e:
        cached.update(token='', refresh='', expires=0.0)
        if e.code in (400, 401):
            # Revoked or expired: forget the dead connection so the UI can offer a new one
            clear_drive_state()
        raise


def drive_public_url(file_id, content_type):
    # A picture renders straight from Google's image CDN. Videos stream back
    # through this server, because Drive's own download links refuse playback.
    if is_video(content_type):
        return '/api/drive/media/' + file_id
    return 'https://lh3.googleusercontent.com/d/' + file_id


def drive_start_upload(content_type, filename, length, origin=''):
    """Open a resumable upload session, so a big video can go straight to Drive."""
    token = drive_access_token()
    if not token:
        raise RuntimeError('Google Drive is not connected')
    headers = {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': content_type,
        'X-Upload-Content-Length': str(length)
    }
    # Drive ties the session to the origin that opened it, and answers the
    # browser's own PUT with that origin only — without it the upload is refused
    if origin:
        headers['Origin'] = origin
    start = urllib.request.Request(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id',
        data=json.dumps({
            'name': safe_filename(filename, content_type),
            'mimeType': content_type
        }).encode(),
        headers=headers,
        method='POST'
    )
    with urllib.request.urlopen(start, timeout=60) as res:
        upload_url = res.headers.get('Location')
    if not upload_url:
        raise RuntimeError('Google Drive did not accept the upload')
    return upload_url


def share_drive_file(file_id):
    """Anyone with the link can open it, so a post keeps showing its media."""
    token = drive_access_token()
    if not token:
        return
    try:
        share = urllib.request.Request(
            'https://www.googleapis.com/drive/v3/files/%s/permissions' % file_id,
            data=json.dumps({'role': 'reader', 'type': 'anyone'}).encode(),
            headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'},
            method='POST'
        )
        urllib.request.urlopen(share, timeout=30).read()
    except Exception:
        pass


def drive_error_message(error):
    """Google's own words about a refused upload, when it sends them."""
    message = 'Google Drive upload failed'
    try:
        message = json.loads(error.read().decode())['error']['message'] or message
    except Exception:
        pass
    return message


def drive_upload(data, content_type, filename):
    """Resumable upload into the connected Drive, then share it by link."""
    upload_url = drive_start_upload(content_type, filename, len(data))
    put = urllib.request.Request(
        upload_url,
        data=data,
        headers={'Content-Type': content_type, 'Content-Length': str(len(data))},
        method='PUT'
    )
    with urllib.request.urlopen(put, timeout=600) as res:
        file_id = json.loads(res.read().decode()).get('id')
    if not file_id:
        raise RuntimeError('Google Drive did not return the file')
    share_drive_file(file_id)
    return drive_public_url(file_id, content_type)


class Handler(http.server.SimpleHTTPRequestHandler):
    # HTTP/1.1 keeps the connection open for every script, style and picture, so
    # a phone on a slow network opens one connection instead of dozens
    protocol_version = 'HTTP/1.1'

    def send_json(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def redirect(self, location):
        self.send_response(302)
        self.send_header('Location', location)
        self.send_header('Content-Length', '0')
        self.end_headers()

    def public_origin(self):
        """The address the browser sees, which the Google callback must match."""
        suffix = os.environ.get('BASE44_PUBLIC_HOST_SUFFIX', '')
        if suffix:
            return 'https://3000-' + suffix
        proto = self.headers.get('X-Forwarded-Proto') or 'https'
        host = self.headers.get('X-Forwarded-Host') or self.headers.get('Host') or 'localhost'
        return proto + '://' + host

    def drive_redirect_uri(self):
        return self.public_origin() + '/oauth/google/callback'

    def serve_drive_status(self):
        settings = google_oauth_settings()
        state = drive_state()
        self.send_json(200, {
            'configured': bool(settings),
            'connected': bool(settings and state.get('refresh_token')),
            'email': state.get('email', ''),
            'redirectUri': self.drive_redirect_uri()
        })

    def start_drive_oauth(self):
        settings = google_oauth_settings()
        if not settings:
            return self.redirect('/?drive=missing#/Admin')
        state = uuid.uuid4().hex
        now = time.time()
        for key, started in list(_drive_states.items()):
            if now - started > 900:
                _drive_states.pop(key, None)
        _drive_states[state] = now
        query = urllib.parse.urlencode({
            'client_id': settings['client_id'],
            'redirect_uri': self.drive_redirect_uri(),
            'response_type': 'code',
            'scope': GOOGLE_SCOPE,
            'access_type': 'offline',
            'prompt': 'consent',
            'include_granted_scopes': 'true',
            'state': state
        })
        return self.redirect(GOOGLE_AUTH_URL + '?' + query)

    def finish_drive_oauth(self):
        query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        code = (query.get('code') or [''])[0]
        state = (query.get('state') or [''])[0]
        settings = google_oauth_settings()
        if not settings or not code or not _drive_states.pop(state, None):
            return self.redirect('/?drive=error#/Admin')
        try:
            tokens = google_token_request({
                'client_id': settings['client_id'],
                'client_secret': settings['client_secret'],
                'code': code,
                'grant_type': 'authorization_code',
                'redirect_uri': self.drive_redirect_uri()
            })
        except Exception:
            return self.redirect('/?drive=error#/Admin')
        refresh = tokens.get('refresh_token') or drive_state().get('refresh_token')
        if not refresh:
            return self.redirect('/?drive=error#/Admin')
        email = ''
        access = tokens.get('access_token')
        if access:
            try:
                info = urllib.request.Request(
                    'https://www.googleapis.com/oauth2/v3/userinfo',
                    headers={'Authorization': 'Bearer ' + access}
                )
                with urllib.request.urlopen(info, timeout=20) as res:
                    email = json.loads(res.read().decode()).get('email', '')
            except Exception:
                pass
        save_drive_state({
            'refresh_token': refresh,
            'email': email,
            'connected_at': datetime.datetime.now(datetime.timezone.utc).isoformat()
        })
        return self.redirect('/?drive=connected#/Admin')

    def drive_upload_request(self):
        if not google_oauth_settings() or not drive_state().get('refresh_token'):
            return self.send_json(501, {'error': 'Google Drive is not connected'})
        content_type = self.headers.get('Content-Type') or 'image/jpeg'
        limit = MAX_VIDEO_BYTES if is_video(content_type) else MAX_UPLOAD_BYTES
        length = int(self.headers.get('Content-Length') or 0)
        if length <= 0 or length > limit:
            return self.send_json(413, {'error': 'File must be smaller than %d MB' % (limit // (1024 * 1024))})
        data = self.rfile.read(length)
        try:
            url = drive_upload(data, content_type, self.headers.get('X-File-Name') or '')
        except urllib.error.HTTPError as e:
            return self.send_json(502, {'error': drive_error_message(e)})
        except Exception as e:
            return self.send_json(502, {'error': str(e)})
        return self.send_json(200, {'url': url})

    def drive_session_request(self):
        """Opens the Drive upload a big video is sent to, since a hosted server
        refuses a request body over 4.5 MB."""
        if not google_oauth_settings() or not drive_state().get('refresh_token'):
            return self.send_json(501, {'error': 'Google Drive is not connected'})
        content_type = self.headers.get('Content-Type') or 'video/mp4'
        try:
            length = int(self.headers.get('X-File-Size') or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return self.send_json(400, {'error': 'No file size received'})
        try:
            upload_url = drive_start_upload(
                content_type, self.headers.get('X-File-Name') or '', length,
                self.public_origin())
        except urllib.error.HTTPError as e:
            return self.send_json(502, {'error': drive_error_message(e)})
        except Exception as e:
            return self.send_json(502, {'error': str(e)})
        return self.send_json(200, {'uploadUrl': upload_url})

    def drive_finish_request(self):
        """Shares a file the browser uploaded itself, and gives back its address."""
        file_id = self.headers.get('X-File-Id') or ''
        if not DRIVE_MEDIA_PATH.match('/api/drive/media/' + file_id):
            return self.send_json(400, {'error': 'Unknown file'})
        if not google_oauth_settings() or not drive_state().get('refresh_token'):
            return self.send_json(501, {'error': 'Google Drive is not connected'})
        share_drive_file(file_id)
        content_type = self.headers.get('Content-Type') or 'video/mp4'
        return self.send_json(200, {'url': drive_public_url(file_id, content_type)})

    def proxy_drive(self):
        """Hands a storage request to the live deployment that holds the Drive
        account, and streams its answer back."""
        body = b''
        if self.command == 'POST':
            length = int(self.headers.get('Content-Length') or 0)
            if length > MAX_VIDEO_BYTES:
                return self.send_json(413, {'error': 'File is too large'})
            body = self.rfile.read(length) if length else b''
        headers = {}
        for name in ('Content-Type', 'X-File-Name', 'X-File-Size', 'X-File-Id',
                     'Origin', 'Range', 'Accept'):
            value = self.headers.get(name)
            if value:
                headers[name] = value
        if self.path.split('?')[0] == '/api/drive/session':
            # Drive binds the upload session to the browser's origin, so the
            # deployment must be told it even when this proxy makes the call
            headers['Origin'] = self.headers.get('Origin') or self.public_origin()
        request = urllib.request.Request(
            DRIVE_UPSTREAM + self.path,
            data=body or None,
            headers=headers,
            method=self.command
        )
        try:
            upstream = urllib.request.urlopen(request, timeout=120)
        except urllib.error.HTTPError as error:
            upstream = error
        except Exception:
            return self.send_json(502, {'error': 'The live site could not be reached'})
        with upstream:
            self.send_response(getattr(upstream, 'status', None) or upstream.code)
            for name in ('Content-Type', 'Content-Length', 'Content-Range',
                         'Accept-Ranges', 'Cache-Control'):
                value = upstream.headers.get(name)
                if value:
                    self.send_header(name, value)
            if not upstream.headers.get('Content-Length'):
                # Without a length the browser waits for the close to end the body
                self.send_header('Connection', 'close')
                self.close_connection = True
            self.end_headers()
            if self.command == 'HEAD':
                return
            try:
                shutil.copyfileobj(upstream, self.wfile)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def drive_disconnect(self):
        token = drive_state().get('refresh_token')
        if token:
            try:
                revoke = urllib.request.Request(
                    'https://oauth2.googleapis.com/revoke?token=' + urllib.parse.quote(token),
                    data=b'',
                    method='POST'
                )
                urllib.request.urlopen(revoke, timeout=15).read()
            except Exception:
                pass
        clear_drive_state()
        return self.send_json(200, {'ok': True})

    def serve_drive_media(self, file_id):
        """Stream a stored video back, passing the browser's Range requests along."""
        try:
            token = drive_access_token()
        except Exception:
            return self.send_error(502)
        if not token:
            return self.send_error(404)
        for attempt in (0, 1):
            headers = {'Authorization': 'Bearer ' + token}
            if self.headers.get('Range'):
                headers['Range'] = self.headers.get('Range')
            request = urllib.request.Request(
                'https://www.googleapis.com/drive/v3/files/%s?alt=media' % file_id,
                headers=headers
            )
            try:
                upstream = urllib.request.urlopen(request, timeout=60)
                break
            except urllib.error.HTTPError as e:
                # A reused token can be revoked early: fetch a new one and retry once
                if e.code == 401 and not attempt:
                    try:
                        token = drive_access_token(force=True)
                    except Exception:
                        token = None
                    if token:
                        continue
                return self.send_error(e.code if e.code in (401, 403, 404) else 502)
            except Exception:
                return self.send_error(502)
        with upstream:
            self.send_response(upstream.status)
            self.send_header('Content-Type', upstream.headers.get('Content-Type') or 'application/octet-stream')
            for name in ('Content-Length', 'Content-Range'):
                value = upstream.headers.get(name)
                if value:
                    self.send_header(name, value)
            self.send_header('Accept-Ranges', 'bytes')
            # A stored file never changes, so the ranges the player already has are kept
            self.send_header('Cache-Control', 'public, max-age=86400, immutable')
            self.end_headers()
            if self.command == 'HEAD':
                return
            try:
                shutil.copyfileobj(upstream, self.wfile)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def serve_config(self, head=False):
        config = {
            'SUPABASE_URL': os.environ.get('SUPABASE_URL', ''),
            'SUPABASE_ANON_KEY': os.environ.get('SUPABASE_ANON_KEY', ''),
            # Unsigned upload preset: public by design, so the browser can upload
            # straight to Cloudinary when Drive is not connected
            'CLOUDINARY_CLOUD_NAME': os.environ.get('CLOUDINARY_CLOUD_NAME', ''),
            'CLOUDINARY_UPLOAD_PRESET': os.environ.get('CLOUDINARY_UPLOAD_PRESET', ''),
            'CLOUDINARY_CLOUD_NAME_BACKUP': os.environ.get('CLOUDINARY_CLOUD_NAME_BACKUP', ''),
            'CLOUDINARY_UPLOAD_PRESET_BACKUP': os.environ.get('CLOUDINARY_UPLOAD_PRESET_BACKUP', '')
        }
        body = f'window.APP_CONFIG = {json.dumps(config)};'.encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/javascript; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-cache')
        self.end_headers()
        if not head:
            self.wfile.write(body)

    def serve_static(self, head=False):
        request_path = self.path.split('?')[0]
        target = self.translate_path(request_path)
        if os.path.isdir(target):
            index = os.path.join(target, 'index.html')
            if os.path.isfile(index):
                target = index
        if not os.path.isfile(target):
            # Single-page app: a route without a file extension still loads the
            # app shell, everything else is a genuine missing file
            if '.' in os.path.basename(request_path):
                return self.send_error(404, 'Not found')
            target = os.path.join(os.getcwd(), 'index.html')

        serve_path = target
        accept = (self.headers.get('Accept') or '').lower()
        wants_webp = 'image/webp' in accept
        if wants_webp and target.lower().endswith(WEBP_SOURCE_SUFFIXES):
            # Phone-friendly copy of the picture: same image, a fraction of the bytes
            candidate = os.path.splitext(target)[0] + '.webp'
            if os.path.isfile(candidate):
                serve_path = candidate

        try:
            stat = os.stat(serve_path)
            with open(serve_path, 'rb') as fh:
                data = fh.read()
        except OSError:
            return self.send_error(404, 'Not found')

        ctype = content_type_for(serve_path)
        compressible = any(t in ctype for t in COMPRESSIBLE_TYPES)
        accept_encoding = self.headers.get('Accept-Encoding') or ''
        use_gzip = compressible and 'gzip' in accept_encoding and len(data) > 1200
        if use_gzip:
            data, use_gzip = compressed_body(serve_path, int(stat.st_mtime), data)

        etag = 'W/"%x-%x%s"' % (int(stat.st_mtime), stat.st_size, '-gz' if use_gzip else '')

        def not_modified():
            self.send_response(304)
            self.send_header('ETag', etag)
            self.send_header('Cache-Control', cache_control)
            self.end_headers()

        if PREVIEW_MODE or 'text/html' in ctype:
            cache_control = 'no-cache'
        else:
            cache_control = 'public, max-age=3600, must-revalidate'

        if self.headers.get('If-None-Match') == etag:
            return not_modified()
        if not self.headers.get('If-None-Match'):
            since = self.headers.get('If-Modified-Since')
            if since:
                try:
                    if int(stat.st_mtime) <= email.utils.parsedate_to_datetime(since).timestamp():
                        return not_modified()
                except (TypeError, ValueError):
                    pass

        self.send_response(200)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(data)))
        if use_gzip:
            self.send_header('Content-Encoding', 'gzip')
        if compressible or wants_webp:
            self.send_header('Vary', 'Accept-Encoding, Accept' if wants_webp else 'Accept-Encoding')
        self.send_header('Cache-Control', cache_control)
        self.send_header('ETag', etag)
        self.send_header('Last-Modified', email.utils.formatdate(stat.st_mtime, usegmt=True))
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def do_POST(self):
        path = self.path.split('?')[0]
        if path in ('/api/drive/upload', '/api/drive/session',
                    '/api/drive/finish', '/api/drive/disconnect'):
            if drive_upstream():
                return self.proxy_drive()
            if path == '/api/drive/upload':
                return self.drive_upload_request()
            if path == '/api/drive/session':
                return self.drive_session_request()
            if path == '/api/drive/finish':
                return self.drive_finish_request()
            return self.drive_disconnect()
        return self.send_error(404)

    def do_HEAD(self):
        path = self.path.split('?')[0]
        if path == '/config.js':
            return self.serve_config(head=True)
        media = DRIVE_MEDIA_PATH.match(path)
        if media:
            if drive_upstream():
                return self.proxy_drive()
            return self.serve_drive_media(media.group(1))
        return self.serve_static(head=True)

    def do_GET(self):
        if self.path == '/config.js' or self.path.startswith('/config.js?'):
            return self.serve_config()
        path = self.path.split('?')[0]
        if path == '/oauth/google/start':
            if drive_upstream():
                return self.redirect(DRIVE_UPSTREAM + '/oauth/google/start')
            return self.start_drive_oauth()
        if path == '/oauth/google/callback':
            return self.finish_drive_oauth()
        if path == '/api/drive/status':
            if drive_upstream():
                return self.proxy_drive()
            return self.serve_drive_status()
        media = DRIVE_MEDIA_PATH.match(path)
        if media:
            if drive_upstream():
                return self.proxy_drive()
            return self.serve_drive_media(media.group(1))
        return self.serve_static()


if __name__ == '__main__':
    os.chdir('/app')
    # Threaded so an upload never blocks page loads
    http.server.ThreadingHTTPServer(('0.0.0.0', 80), Handler).serve_forever()
