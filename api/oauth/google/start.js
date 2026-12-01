// Sends the admin to Google to approve Drive access.
import { randomUUID } from 'crypto';
import {
  settings,
  canStore,
  redirectUri,
  publicOrigin,
  needsCanonicalHop,
  SCOPE,
  AUTH_ENDPOINT
} from '../../../lib/drive.js';

export default function handler(req, res) {
  const cfg = settings();
  if (!cfg || !canStore()) {
    res.redirect(302, '/?drive=missing#/Admin');
    return;
  }
  // Start on the address Google sends the browser back to, so the callback
  // finds the state cookie. `canonical` stops a proxy that rewrites the host
  // from bouncing forever.
  const here = new URL(req.url, 'http://localhost');
  if (needsCanonicalHop(req) && !here.searchParams.has('canonical')) {
    res.redirect(302, publicOrigin(req) + '/oauth/google/start?canonical=1');
    return;
  }
  const state = randomUUID().replace(/-/g, '');
  // A short-lived cookie proves the callback belongs to this browser
  res.setHeader(
    'Set-Cookie',
    'gdrive_state=' + state + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=900; Secure'
  );
  const query = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri(req),
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state
  });
  res.redirect(302, AUTH_ENDPOINT + '?' + query.toString());
}
