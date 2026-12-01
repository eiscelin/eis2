// Hands the browser Google's own copy of a stored clip instead of streaming it.
//
// Every stored file is shared with anyone who has the link, so Drive serves it
// straight to the player, Range requests and all. The bytes used to pass through
// this function, and a byte served by a function is Fast Origin Transfer — the
// one thing that runs up the Vercel bill. The answer here is now a redirect of a
// few hundred bytes, so a play of a clip costs the deployment nothing.
export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const id = String(req.query.id || '');
  if (!/^[A-Za-z0-9_-]+$/.test(id)) {
    res.status(400).json({ error: 'Unknown file' });
    return;
  }
  // A Drive file never changes, so the browser may keep this hop for a day
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.redirect(
    302,
    'https://drive.usercontent.google.com/download?id=' + id + '&export=download&confirm=t'
  );
}
