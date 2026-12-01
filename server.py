import http.server
import os
import json
import uuid
import datetime
import gzip
import mimetypes
import email.utils
import shutil
import re
import threading
import time
import urllib.request
import urllib.parse
import urllib.error

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_VIDEO_BYTES = 100 * 1024 * 1024

# A big phone video goes up in chunks: the browser keeps three in flight, so the
# slow mobile uplink is never idle while the server hands the last chunk to
# Drive, and a connection that drops carries on from what Drive really has
# instead of sending the whole 99 MB again. Drive takes any chunk that is a
# multiple of 256 KB, and the server only holds the chunks still on their way to
# Google, so a 99 MB upload costs a few MB of memory instead of all of it.
UPLOAD_CHUNK_ALIGN = 256 * 1024
UPLOAD_SESSION_TTL = 2 * 60 * 60
_upload_sessions = {}
_upload_sessions_lock = threading.Lock()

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


VIDEO_FILE_NAME = re.compile(r'\.(mp4|mov|m4v|webm|ogv|3gp|mkv|avi)$', re.I)


def is_video(content_type, name=''):
    """A clip picked on a phone can arrive with no type at all, so the name decides too."""
    content_type = content_type or ''
    if content_type.startswith('video/'):
        return True
    if content_type and content_type != 'application/octet-stream':
        return False
    return bool(VIDEO_FILE_NAME.search(urllib.parse.unquote(name or '')))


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
# The preview has no Drive of its own: Google only accepts the sign-in callback
# of the address the account was connected on. When DRIVE_UPSTREAM names that
# address (the live deployment, e.g. https://meday2026.vercel.app), every Drive
# call the page makes is handed to it, so a photo or a 99 MB video uploaded in
# the preview lands in the same Drive as the live site, and the clip plays back
# from there. Unset, this server uses its own connection exactly as before.
DRIVE_UPSTREAM = (os.environ.get('DRIVE_UPSTREAM') or '').strip().rstrip('/')
DRIVE_RELAY_PATHS = ('/api/drive/status', '/api/drive/disconnect')


def configured_app_url():
    """The fixed public address, e.g. https://meday.vercel.app (PUBLIC_APP_URL).

    Set it on a deployment whose host changes, so Google's registered callback
    stays the same address instead of following the deployment host.
    """
    return (os.environ.get('PUBLIC_APP_URL') or '').strip().rstrip('/')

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


def drive_error_message(error):
    try:
        return json.loads(error.read().decode())['error']['message'] or 'Google Drive upload failed'
    except Exception:
        return 'Google Drive upload failed'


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


def _range_end(value):
    match = re.match(r'bytes=(\d+)-(\d+)', value or '')
    return int(match.group(2)) if match else -1


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Look at where Google sends the sign-in instead of following it."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def drive_redirect_accepted(settings, redirect_uri):
    """Whether Google will accept this exact callback address for the OAuth client."""
    query = urllib.parse.urlencode({
        'client_id': settings['client_id'],
        'redirect_uri': redirect_uri,
        'response_type': 'code',
        'scope': GOOGLE_SCOPE,
        'access_type': 'offline',
        'prompt': 'consent',
        'state': 'check'
    })
    opener = urllib.request.build_opener(_NoRedirect)
    try:
        opener.open(GOOGLE_AUTH_URL + '?' + query, timeout=20).read()
        return True
    except urllib.error.HTTPError as e:
        # Google bounces an unregistered callback to its error page
        return 'authError' not in (e.headers.get('Location') or '')
    except Exception:
        return None  # Google was unreachable: say nothing rather than guess


class DriveUpload:
    """One file on its way to Drive, chunk by chunk, in order.

    The browser may have three chunks in flight at once, so they arrive out of
    order. A single worker thread hands them to Drive in order, and a chunk's
    request is answered only once Drive has really committed it — that is what
    lets a dropped connection resume from the right place.
    """

    def __init__(self, url, total, content_type):
        self.url = url
        self.total = total
        self.content_type = content_type
        self.started = time.time()
        self.forwarded = 0
        self.pending = {}
        self.result = None
        self.error = None
        self.cond = threading.Condition()
        threading.Thread(target=self._run, daemon=True).start()

    def _put(self, offset, data):
        """Send one block; returns (bytes Drive has, final JSON on the last one)."""
        end = offset + len(data) - 1
        request = urllib.request.Request(
            self.url,
            data=data,
            method='PUT',
            headers={
                'Content-Type': self.content_type,
                'Content-Length': str(len(data)),
                'Content-Range': 'bytes %d-%d/%d' % (offset, end, self.total)
            }
        )
        try:
            with urllib.request.urlopen(request, timeout=600) as res:
                return end + 1, json.loads(res.read().decode() or '{}')
        except urllib.error.HTTPError as e:
            if e.code == 308:
                # Accepted but not the last block: Range says how far it got
                return _range_end(e.headers.get('Range')) + 1, None
            if e.code >= 500 or e.code == 429:
                raise IOError('Google Drive is busy')
            raise RuntimeError(drive_error_message(e))

    def _committed(self):
        """How far Drive really has the file, asked after a connection dropped."""
        request = urllib.request.Request(
            self.url,
            data=b'',
            method='PUT',
            headers={'Content-Range': 'bytes */%d' % self.total}
        )
        try:
            urllib.request.urlopen(request, timeout=60).read()
            return self.total
        except urllib.error.HTTPError as e:
            if e.code == 308:
                return _range_end(e.headers.get('Range')) + 1
            raise RuntimeError(drive_error_message(e))

    def _forward(self, offset, data):
        for attempt in range(3):
            try:
                return self._put(offset, data)
            except RuntimeError:
                raise
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(0.5 + attempt)
                committed = self._committed()
                if committed > offset:
                    data = data[committed - offset:]
                    offset = committed
                if not data:
                    return offset, None
        raise RuntimeError('Google Drive upload failed')

    def _run(self):
        try:
            while True:
                with self.cond:
                    while (not self.error and self.forwarded < self.total
                           and self.forwarded not in self.pending):
                        if time.time() - self.started > UPLOAD_SESSION_TTL:
                            raise RuntimeError('the upload was abandoned')
                        self.cond.wait(timeout=30)
                    if self.error or self.forwarded >= self.total:
                        return
                    data = self.pending.pop(self.forwarded)
                committed, result = self._forward(self.forwarded, data)
                with self.cond:
                    if committed > self.forwarded:
                        self.forwarded = committed
                    if result and result.get('id'):
                        self.result = result
                    self.cond.notify_all()
        except Exception as e:
            with self.cond:
                self.error = str(e)
                self.cond.notify_all()

    def push(self, start, data):
        """Take one chunk and wait until Drive has it."""
        with self.cond:
            if self.error:
                raise RuntimeError(self.error)
            if start < self.forwarded:
                # A retried chunk Drive already has (or part of it) goes on from there
                data = data[self.forwarded - start:]
                start = self.forwarded
            if not data:
                return self.forwarded
            end = start + len(data)
            self.pending[start] = data
            self.cond.notify_all()
            deadline = time.time() + 600
            while not self.error and self.forwarded < end:
                left = deadline - time.time()
                if left <= 0:
                    raise RuntimeError('Google Drive did not take the upload in time')
                self.cond.wait(timeout=min(left, 30))
            if self.error:
                raise RuntimeError(self.error)
            return self.forwarded

    def finish(self):
        with self.cond:
            deadline = time.time() + 900
            while not self.error and not self.result:
                left = deadline - time.time()
                if left <= 0:
                    raise RuntimeError('Google Drive did not finish the upload in time')
                self.cond.wait(timeout=min(left, 30))
            if self.error:
                raise RuntimeError(self.error)
            return self.result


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
        return configured_app_url() or self.request_origin()

    def request_origin(self):
        """The address this request actually arrived on."""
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

    def serve_drive_redirect_check(self):
        """Tell the admin panel whether Google accepts the callback address yet."""
        settings = google_oauth_settings()
        if not settings:
            return self.send_json(200, {'ok': False, 'reason': 'missing'})
        accepted = drive_redirect_accepted(settings, self.drive_redirect_uri())
        self.send_json(200, {'ok': accepted is not False, 'unknown': accepted is None})

    def start_drive_oauth(self):
        settings = google_oauth_settings()
        if not settings:
            return self.redirect('/?drive=missing#/Admin')
        # Begin on the fixed address Google sends the browser back to, so the
        # callback finds the state this server recorded. `canonical` stops a
        # proxy that rewrites the host from bouncing forever. The Base44
        # preview already serves its public address, so it never hops.
        app_url = configured_app_url()
        asked = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        if (
            app_url
            and not os.environ.get('BASE44_PUBLIC_HOST_SUFFIX')
            and app_url != self.request_origin()
            and 'canonical' not in asked
        ):
            return self.redirect(app_url + '/oauth/google/start?canonical=1')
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
        name = self.headers.get('X-File-Name') or ''
        limit = MAX_VIDEO_BYTES if is_video(content_type, name) else MAX_UPLOAD_BYTES
        length = int(self.headers.get('Content-Length') or 0)
        if length <= 0 or length > limit:
            return self.send_json(413, {'error': 'File must be smaller than %d MB' % (limit // (1024 * 1024))})
        data = self.rfile.read(length)
        try:
            url = drive_upload(data, content_type, name)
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

    def upload_session_id(self):
        query = urllib.parse.urlparse(self.path).query
        return urllib.parse.parse_qs(query).get('id', [''])[0]

    def drive_upload_start(self):
        """Open a resumable upload so the browser can send the file in chunks."""
        if not google_oauth_settings() or not drive_state().get('refresh_token'):
            return self.send_json(501, {'error': 'Google Drive is not connected'})
        content_type = self.headers.get('Content-Type') or 'image/jpeg'
        name = self.headers.get('X-File-Name') or ''
        limit = MAX_VIDEO_BYTES if is_video(content_type, name) else MAX_UPLOAD_BYTES
        try:
            size = int(self.headers.get('X-File-Size') or 0)
        except ValueError:
            size = 0
        if size <= 0 or size > limit:
            return self.send_json(413, {'error': 'File must be smaller than %d MB' % (limit // (1024 * 1024))})
        try:
            upload_url = drive_start_upload(content_type, name, size)
        except urllib.error.HTTPError as e:
            return self.send_json(502, {'error': drive_error_message(e)})
        except Exception as e:
            return self.send_json(502, {'error': str(e)})
        session_id = uuid.uuid4().hex
        with _upload_sessions_lock:
            cutoff = time.time() - UPLOAD_SESSION_TTL
            for key, old in list(_upload_sessions.items()):
                if old.started < cutoff:
                    old.error = old.error or 'the upload was abandoned'
                    del _upload_sessions[key]
            _upload_sessions[session_id] = DriveUpload(upload_url, size, content_type)
        return self.send_json(200, {'id': session_id, 'size': size})

    def drive_upload_chunk(self):
        """One chunk of the file; answers once Drive has committed it."""
        # An answer given before the body is read leaves bytes in the pipe, so
        # the connection is closed rather than reused for the next chunk
        self.close_connection = True
        with _upload_sessions_lock:
            session = _upload_sessions.get(self.upload_session_id())
        if not session:
            return self.send_json(404, {'error': 'That upload has expired — please try again'})
        match = re.match(r'bytes (\d+)-(\d+)/(\d+)', self.headers.get('Content-Range') or '')
        if not match:
            return self.send_json(400, {'error': 'A chunk needs a Content-Range'})
        start, end, total = (int(match.group(i)) for i in (1, 2, 3))
        if (total != session.total or end < start or end >= total
                or start % UPLOAD_CHUNK_ALIGN):
            return self.send_json(400, {'error': 'That chunk does not fit the upload'})
        data = self.rfile.read(end - start + 1)
        self.close_connection = len(data) != end - start + 1
        if self.close_connection:
            return self.send_json(400, {'error': 'The chunk did not arrive in full'})
        try:
            received = session.push(start, data)
        except Exception as e:
            return self.send_json(502, {'error': str(e)})
        return self.send_json(200, {'received': received})

    def drive_upload_finish(self):
        session_id = self.upload_session_id()
        with _upload_sessions_lock:
            session = _upload_sessions.get(session_id)
        if not session:
            return self.send_json(404, {'error': 'That upload has expired — please try again'})
        try:
            result = session.finish()
        except Exception as e:
            with _upload_sessions_lock:
                _upload_sessions.pop(session_id, None)
            return self.send_json(502, {'error': str(e)})
        with _upload_sessions_lock:
            _upload_sessions.pop(session_id, None)
        file_id = (result or {}).get('id')
        if not file_id:
            return self.send_json(502, {'error': 'Google Drive did not return the file'})
        share_drive_file(file_id)
        return self.send_json(200, {'url': drive_public_url(file_id, session.content_type)})

    def drive_upload_abort(self):
        session_id = self.upload_session_id()
        with _upload_sessions_lock:
            session = _upload_sessions.pop(session_id, None)
        if session:
            with session.cond:
                session.error = session.error or 'the upload was cancelled'
                session.cond.notify_all()
        return self.send_json(200, {'ok': True})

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
        if self.command in ('POST', 'PUT'):
            length = int(self.headers.get('Content-Length') or 0)
            if length > MAX_VIDEO_BYTES:
                return self.send_json(413, {'error': 'File is too large'})
            body = self.rfile.read(length) if length else b''
        headers = {}
        for name in ('Content-Type', 'Content-Range', 'Range', 'Accept',
                     'X-File-Name', 'X-File-Size', 'X-File-Id', 'X-Drive-Upload',
                     'Origin'):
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
            upstream = urllib.request.urlopen(request, timeout=180)
        except urllib.error.HTTPError as error:
            upstream = error  # its own answer, with the reason the page shows
        except Exception:
            return self.send_json(502, {'error': 'The live site could not be reached'})
        with upstream:
            status = getattr(upstream, 'status', None) or upstream.code
            content_type = upstream.headers.get('Content-Type') or 'application/json'
            if 'json' in content_type:
                payload = upstream.read()
                # A stored clip keeps its own address: this server hands the
                # player to Google itself, so no clip is ever fetched from the
                # live deployment (a byte served there is Fast Origin Transfer)
                self.send_response(status)
                self.send_header('Content-Type', content_type)
                self.send_header('Content-Length', str(len(payload)))
                self.send_header('Cache-Control', 'no-store')
                self.end_headers()
                if self.command != 'HEAD':
                    self.wfile.write(payload)
                return
            # A video streams straight through, Range requests and all
            self.send_response(status)
            self.send_header('Content-Type', content_type)
            for name in ('Content-Length', 'Content-Range', 'Accept-Ranges', 'Cache-Control'):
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
        """Stream a stored clip back, passing the browser's Range requests along.

        A redirect to Drive cannot play: Google answers a cross-site media
        request (Sec-Fetch-Site: cross-site, which every browser sends) with a
        403, so the player has to be handed the bytes from this address.
        """
        try:
            token = drive_access_token()
        except Exception:
            token = None
        # A clip is shared anyone-with-the-link, so Drive's own download can serve
        # it when the app has no connection of its own (the preview) — the
        # connected account's copy is still tried first when there is one
        if not token:
            return self.serve_public_drive_media(file_id)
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
        self.stream_drive_media(upstream)

    def serve_public_drive_media(self, file_id):
        """Drive's own copy for a file shared with anyone who has the link.

        Every file the app stores is shared that way, so a clip still plays when
        the app has no connected account of its own — the preview keeps its own
        callback and has none. Range requests pass straight through, so a phone
        starts the clip at once instead of waiting for the whole file.

        The player is never handed this address itself: Google answers a
        cross-site media request from a browser with a 403, so the bytes come
        through here instead.
        """
        headers = {}
        if self.headers.get('Range'):
            headers['Range'] = self.headers.get('Range')
        request = urllib.request.Request(
            'https://drive.usercontent.google.com/download?id=%s&export=view'
            % urllib.parse.quote(file_id),
            headers=headers
        )
        try:
            upstream = urllib.request.urlopen(request, timeout=60)
        except urllib.error.HTTPError as e:
            return self.send_error(e.code if e.code in (403, 404) else 502)
        except Exception:
            return self.send_error(502)
        self.stream_drive_media(upstream)

    def stream_drive_media(self, upstream):
        with upstream:
            self.send_response(upstream.status)
            self.send_header('Content-Type', upstream.headers.get('Content-Type') or 'application/octet-stream')
            for name in ('Content-Length', 'Content-Range'):
                value = upstream.headers.get(name)
                if value:
                    self.send_header(name, value)
            self.send_header('Accept-Ranges', 'bytes')
            # A Drive file never changes, so a clip a member has already watched
            # replays from the phone's own cache instead of coming down again
            self.send_header('Cache-Control', 'public, max-age=31536000, immutable')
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
            'SUPABASE_ANON_KEY': os.environ.get('SUPABASE_ANON_KEY', '')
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
        if drive_upstream() and (path.startswith('/api/drive/') or path in DRIVE_RELAY_PATHS):
            return self.proxy_drive()
        if path == '/api/drive/upload':
            return self.drive_upload_request()
        if path == '/api/drive/upload/start':
            return self.drive_upload_start()
        if path == '/api/drive/upload/finish':
            return self.drive_upload_finish()
        if path == '/api/drive/upload/abort':
            return self.drive_upload_abort()
        if path == '/api/drive/session':
            return self.drive_session_request()
        if path == '/api/drive/finish':
            return self.drive_finish_request()
        if path == '/api/drive/disconnect':
            return self.drive_disconnect()
        return self.send_error(404)

    def do_PUT(self):
        path = self.path.split('?')[0]
        if drive_upstream() and path == '/api/drive/upload/chunk':
            return self.proxy_drive()
        if path == '/api/drive/upload/chunk':
            return self.drive_upload_chunk()
        return self.send_error(404)

    def do_HEAD(self):
        path = self.path.split('?')[0]
        if path == '/config.js':
            return self.serve_config(head=True)
        media = DRIVE_MEDIA_PATH.match(path)
        if media:
            return self.serve_drive_media(media.group(1))
        return self.serve_static(head=True)

    def do_GET(self):
        if self.path == '/config.js' or self.path.startswith('/config.js?'):
            return self.serve_config()
        path = self.path.split('?')[0]
        if drive_upstream() and path in DRIVE_RELAY_PATHS:
            return self.proxy_drive()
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
        if path == '/api/drive/redirect-check':
            return self.serve_drive_redirect_check()
        media = DRIVE_MEDIA_PATH.match(path)
        if media:
            return self.serve_drive_media(media.group(1))
        return self.serve_static()


if __name__ == '__main__':
    # The folder this file sits in is the site, wherever it is deployed
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    # A host that hands the app its port (Render, Railway, Fly) keeps it; the
    # sandbox container listens on 80
    port = int(os.environ.get('PORT') or 80)
    # Threaded so an upload never blocks page loads
    http.server.ThreadingHTTPServer(('0.0.0.0', port), Handler).serve_forever()
