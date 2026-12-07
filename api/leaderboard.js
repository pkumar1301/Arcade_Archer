// GET /api/leaderboard?board=level|fast|biome|campaign&difficulty=easy|medium|hard&level=1..36&biome=forest..city&period=week|month|year|all
// -> { board, period, periodId, top: [{ rank, name, value }], me: { rank, value } | null }
// Values: points for level/biome/campaign, seconds for fast.
import { handler, pipeline, redis, auth, HttpError, DIFFS, BIOMES, LEVEL_COUNT, PERIODS, periodId } from './_lib.js';

const SIZE = 25;

export default handler(['GET'], async (req, res) => {
  const q = req.query || {};
  const board = String(q.board || 'level'), diff = String(q.difficulty || 'medium'), period = String(q.period || 'all');
  if (!['level', 'fast', 'biome', 'campaign'].includes(board) || !DIFFS.includes(diff) || !PERIODS.includes(period)) throw new HttpError(400, 'Bad board');
  const pid = periodId(period);
  let key;
  if (board === 'level' || board === 'fast') {
    const level = Math.floor(+q.level);
    if (!(level >= 1 && level <= LEVEL_COUNT)) throw new HttpError(400, 'Bad level');
    key = `lb:${board}:${diff}:${level}:${pid}`;
  } else if (board === 'biome') {
    if (!BIOMES.includes(String(q.biome))) throw new HttpError(400, 'Bad biome');
    key = `lb:biome:${diff}:${q.biome}:${pid}`;
  } else key = `lb:campaign:${diff}:${pid}`;

  const asc = board === 'fast';
  let me = null;
  try { me = req.headers.authorization ? auth(req) : null; } catch { me = null; }
  const cmds = [asc ? ['ZRANGE', key, 0, SIZE - 1, 'WITHSCORES'] : ['ZRANGE', key, 0, SIZE - 1, 'REV', 'WITHSCORES']];
  if (me) cmds.push([asc ? 'ZRANK' : 'ZREVRANK', key, me], ['ZSCORE', key, me]);
  const [flat, myRank, myScore] = await pipeline(cmds);
  const keys = [], values = [];
  for (let i = 0; i < (flat || []).length; i += 2) { keys.push(flat[i]); values.push(+flat[i + 1]); }
  const names = keys.length ? await redis('HMGET', 'names', ...keys) : [];
  const fmt = v => asc ? Math.round(v) / 1000 : v;
  res.setHeader('Cache-Control', 'no-store');
  return {
    board, period, periodId: pid,
    top: keys.map((k, i) => ({ rank: i + 1, name: names[i] || k, value: fmt(values[i]), you: k === me })),
    me: me && myRank != null ? { rank: myRank + 1, value: fmt(+myScore) } : null
  };
});
