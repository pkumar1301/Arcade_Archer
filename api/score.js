// POST /api/score { difficulty, level, score, time }  (signed in; sent when a level is cleared)
// Updates every leaderboard the run counts toward, for this week, month, year and all time:
//   lb:level:<diff>:<level>:<period>   best score on the level (higher is better)
//   lb:fast:<diff>:<level>:<period>    fastest clear in ms (lower is better)
//   lb:biome:<diff>:<biome>:<period>   sum of the player's best level scores in that biome
//   lb:campaign:<diff>:<period>        sum of the player's best level scores across all 36 levels
// pb:<player>:<diff>:<period> keeps the player's best score per level for that period.
import { handler, body, pipeline, auth, rateLimit, HttpError, DIFFS, LEVEL_COUNT, PERIODS, PERIOD_TTL, periodId, biomeOfLevel } from './_lib.js';

export default handler(['POST'], async req => {
  const key = auth(req);
  const b = body(req);
  const diff = String(b.difficulty), level = Math.floor(+b.level), score = Math.floor(+b.score), time = +b.time;
  if (!DIFFS.includes(diff) || !(level >= 1 && level <= LEVEL_COUNT)) throw new HttpError(400, 'Bad level');
  if (!(score >= 0 && score <= 1_000_000)) throw new HttpError(400, 'Bad score');
  if (!(time >= 5 && time <= 7200)) throw new HttpError(400, 'Bad time');
  await rateLimit('score:' + key, 20, 60);

  const now = new Date(), biome = biomeOfLevel(level), ms = Math.round(time * 1000);
  const pids = PERIODS.map(p => [p, periodId(p, now)]);
  const bests = await pipeline(pids.map(([, pid]) => ['HGETALL', `pb:${key}:${diff}:${pid}`]));

  const cmds = [];
  pids.forEach(([period, pid], i) => {
    const flat = bests[i] || [], pb = {};
    for (let j = 0; j < flat.length; j += 2) pb[+flat[j]] = +flat[j + 1];
    const ttl = PERIOD_TTL[period];
    const keep = k => { if (ttl) cmds.push(['EXPIRE', k, ttl, 'NX']); };
    cmds.push(['ZADD', `lb:fast:${diff}:${level}:${pid}`, 'LT', ms, key]); keep(`lb:fast:${diff}:${level}:${pid}`);
    if (pb[level] != null && pb[level] >= score) return; // not a new best for this period: totals unchanged
    pb[level] = score;
    const pbKey = `pb:${key}:${diff}:${pid}`;
    cmds.push(['HSET', pbKey, level, score]); keep(pbKey);
    cmds.push(['ZADD', `lb:level:${diff}:${level}:${pid}`, 'GT', score, key]); keep(`lb:level:${diff}:${level}:${pid}`);
    let biomeSum = 0, total = 0;
    for (const [l, s] of Object.entries(pb)) { total += s; if (biomeOfLevel(+l) === biome) biomeSum += s; }
    cmds.push(['ZADD', `lb:biome:${diff}:${biome}:${pid}`, biomeSum, key]); keep(`lb:biome:${diff}:${biome}:${pid}`);
    cmds.push(['ZADD', `lb:campaign:${diff}:${pid}`, total, key]); keep(`lb:campaign:${diff}:${pid}`);
  });
  const week = periodId('week', now);
  cmds.push(['ZREVRANK', `lb:level:${diff}:${level}:${week}`, key], ['ZREVRANK', `lb:level:${diff}:${level}:all`, key]);
  const out = await pipeline(cmds);
  const [wk, all] = out.slice(-2);
  return { ok: true, rank: { week: wk == null ? null : wk + 1, all: all == null ? null : all + 1 } };
});
