// POST /api/account  { action: 'signup' | 'login', name, password }
// -> { token, name, save }   (save is the stored game save, or null for a new account)
import { handler, body, redis, pipeline, rateLimit, clientIp, cleanName, nameKey, hashPassword, checkPassword, makeToken, HttpError } from './_lib.js';

const RESERVED = new Set(['tester', 'guest', 'admin', 'administrator', 'moderator', 'system', 'claude']);

export default handler(['POST'], async req => {
  const { action, name, password } = body(req);
  const display = cleanName(name), key = nameKey(name), pw = String(password || ''), ip = clientIp(req);

  if (action === 'signup') {
    if (display.length < 3) throw new HttpError(400, 'Avatar names need 3 to 18 letters, numbers or spaces.');
    if (RESERVED.has(key)) throw new HttpError(400, 'That avatar name is reserved. Pick another.');
    if (pw.length < 6 || pw.length > 100) throw new HttpError(400, 'Passwords need at least 6 characters.');
    await rateLimit('signup:' + ip, 10, 3600, 'Too many new accounts from this network. Try again later.');
    const { salt, hash } = hashPassword(pw);
    const created = await redis('HSETNX', 'user:' + key, 'name', display);
    if (!created) throw new HttpError(409, 'That avatar name is taken. Pick another.');
    await pipeline([['HSET', 'user:' + key, 'salt', salt, 'hash', hash, 'created', new Date().toISOString()], ['HSET', 'names', key, display], ['INCR', 'stats:accounts']]);
    return { token: makeToken(key), name: display, save: null };
  }

  if (action === 'login') {
    if (!key || !pw) throw new HttpError(400, 'Enter your avatar name and password.');
    await rateLimit('login-ip:' + ip, 40, 900);
    await rateLimit('login:' + key, 10, 900, 'Too many tries for this avatar. Wait 15 minutes.');
    const [user, save] = await pipeline([['HGETALL', 'user:' + key], ['GET', 'save:' + key]]);
    const u = {};
    for (let i = 0; i < (user || []).length; i += 2) u[user[i]] = user[i + 1];
    if (!u.hash || !checkPassword(pw, u.salt, u.hash)) throw new HttpError(401, 'Avatar name or password is wrong.');
    await redis('DEL', 'rl:login:' + key);
    let parsed = null;
    try { parsed = save ? JSON.parse(save) : null; } catch { parsed = null; }
    return { token: makeToken(key), name: u.name, save: parsed };
  }

  throw new HttpError(400, 'Unknown action');
});
