import { clipWebUrl } from '../server/clipper.mjs';

export default async function handler(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const clipped = await clipWebUrl(body.url);
    return res.status(200).json(clipped);
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 400;
    return res.status(status).json({ error: err instanceof Error ? err.message : 'Could not clip URL.' });
  }
}
