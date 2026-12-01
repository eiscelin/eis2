# Deploying the app

The whole site is one process: `server.py` serves `index.html`, `css/`, `js/` and
the `/api/drive/...` endpoints, and talks to Google Drive. It uses the Python
standard library only — no build step, no dependencies.

## Why host it off Vercel

On Vercel every uploaded byte crosses the CDN↔function boundary and is billed as
Fast Origin Transfer (10 GB free, then $0.06/GB), so roughly a hundred 99 MB
uploads exhaust the allowance — and one proxied play of the same clip costs the
same again. On Render the process receives the upload directly: no CDN↔origin
split, and the free workspace includes 100 GB of egress a month. Photos and clips
are still served by Google itself, so the host carries uploads and pages only.

## Render (blueprint)

1. Push this repository, then in Render choose **New > Blueprint** and pick the
   repo. `render.yaml` creates one web service that runs `python server.py`.
2. Fill the values marked `sync: false` in the blueprint:
   - `PUBLIC_APP_URL` — the service's own address, e.g. `https://meday.onrender.com`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` — the OAuth client used for Drive
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY` — served to the page by `/config.js`
3. In Google Cloud Console add the callback
   `https://<service>.onrender.com/oauth/google/callback` to the OAuth client's
   authorised redirect URIs.
4. Open the site, sign in, and connect Drive in **Admin > Storage**.
5. Confirm with `https://<service>.onrender.com/api/drive/status`: it should answer
   `"connected": true` and show the same callback you registered in step 3.

The service needs a disk (`/data` in `render.yaml`) because `server.py` keeps the
Drive connection in a file at `DRIVE_STATE_PATH`. Without it the connection is
lost on every deploy; a disk requires the Starter plan.

## Any other host

```
PORT=8080 DRIVE_STATE_PATH=/var/lib/meday/google-drive.json python server.py
```

The server listens on `PORT` (80 when unset) and binds `0.0.0.0`. It needs one
persistent directory for `DRIVE_STATE_PATH`, and `PUBLIC_APP_URL` set to the
address users visit so the Drive callback stops changing between deploys.

## Notes

- Photos are shown through Google's image CDN and clips play from Google's own
  download address, so the host carries almost none of the media bytes. Uploads
  still pass through the host in 4 MB chunks.
- `DRIVE_UPSTREAM` is only for the Base44 preview: it hands Drive calls to a
  deployment that holds the connection. Leave it unset on a real deployment.
