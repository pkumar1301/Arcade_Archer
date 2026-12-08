// GET /api/save -> { save }       PUT /api/save { save } -> { ok }
// The whole game save for a signed-in player (settings, stats, campaign progress per difficulty).
import { handler, body, redis, auth, rateLimit, HttpError } from './_lib.js';

const MAX_BYTES = 100_000;

export default handler(['GET', 'PUT'], async req => {
  const key = auth(req);
  if (req.method === 'GET') {
    const raw = await redis('GET', 'save:' + key);
    try { return { save: raw ? JSON.parse(raw) : null }; } catch { return { save: null }; }
  }
  const { save } = body(req);
  if (!save || typeof save !== 'object') throw new HttpError(400, 'Bad save');
  const text = JSON.stringify({ settings: save.settings, stats: save.stats, progress: save.progress, saved: new Date().toISOString() });
  if (text.length > MAX_BYTES) throw new HttpError(413, 'Save is too large');
  await rateLimit('save:' + key, 60, 60);
  await redis('SET', 'save:' + key, text);
  return { ok: true };
});
