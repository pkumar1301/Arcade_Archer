// Online features: the API client, the leaderboard screen and the feedback form.
import { CAMPAIGN, BIOMES, BIOME_ORDER } from './campaign.js';

const TOKEN_KEY = 'jungleSoldier.token.v2';
let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch { token = null; }
export const getToken = () => token;
export function setToken(t) {
  token = t || null;
  try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch { /* blocked storage */ }
}

export async function api(path, { method = 'GET', body, auth = true, keepalive = false } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (auth && token) headers.Authorization = 'Bearer ' + token;
  let r;
  try { r = await fetch('/api/' + path, { method, headers, body: body ? JSON.stringify(body) : undefined, keepalive }); }
  catch { const e = new Error('Could not reach the server. Check your connection.'); e.status = 0; throw e; }
  const data = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(data?.error || 'Something went wrong (' + r.status + ').'); e.status = r.status; throw e; }
  return data;
}

// ---------- Leaderboards ----------
const BOARDS = { level: 'Level score', fast: 'Fastest clear', biome: 'Zone total', campaign: 'Campaign total' };
const PERIOD_NAMES = { week: 'This week', month: 'This month', year: 'This year', all: 'All time' };
const levelLabel = l => BIOMES[l.biome].name + ' ' + (l.boss ? 'Boss' : 'L' + (((l.id - 1) % 6) + 1)) + ' · ' + l.name;
const fmtTime = s => Math.floor(s / 60) + ':' + (s % 60).toFixed(2).padStart(5, '0');
let ui, state = { board: 'level', period: 'week', level: 1, biome: 'forest', difficulty: 'medium' }, req = 0;

function fill(select, entries, value) {
  select.replaceChildren(...entries.map(([v, t]) => new Option(t, v, false, String(v) === String(value))));
}
async function loadBoard() {
  const s = state, n = ++req;
  ui.lbLevelWrap.hidden = !(s.board === 'level' || s.board === 'fast');
  ui.lbBiomeWrap.hidden = s.board !== 'biome';
  ui.lbPeriods.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.period === s.period)));
  ui.lbTabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.board === s.board)));
  ui.lbNote.textContent = 'Loading…';
  const q = new URLSearchParams({ board: s.board, difficulty: s.difficulty, period: s.period, level: s.level, biome: s.biome });
  try {
    const r = await api('leaderboard?' + q);
    if (n !== req) return;
    const fmt = v => s.board === 'fast' ? fmtTime(v) : v.toLocaleString();
    ui.lbRows.replaceChildren(...r.top.map(row => {
      const tr = document.createElement('tr');
      if (row.you) tr.className = 'you';
      for (const text of ['#' + row.rank, row.name, fmt(row.value)]) { const td = document.createElement('td'); td.textContent = text; tr.append(td); }
      return tr;
    }));
    const label = PERIOD_NAMES[s.period] + (s.period === 'all' ? '' : ' (' + r.periodId + ', UTC)');
    ui.lbNote.textContent = !r.top.length ? 'No scores yet for ' + PERIOD_NAMES[s.period].toLowerCase() + '. Clear the level to take first place.'
      : label + (r.me ? ' · You are #' + r.me.rank + ' with ' + fmt(r.me.value) : token ? ' · You are not on this board yet' : ' · Sign in to post your scores');
  } catch (err) {
    if (n !== req) return;
    ui.lbRows.replaceChildren();
    ui.lbNote.textContent = err.message;
  }
}
export function openLeaderboard({ difficulty, level } = {}) {
  if (difficulty) state.difficulty = difficulty;
  if (level) { state.level = level; state.biome = CAMPAIGN[level - 1]?.biome || state.biome; }
  ui.lbDifficulty.value = state.difficulty;
  ui.lbLevel.value = state.level;
  ui.lbBiome.value = state.biome;
  ui.leaderboard.hidden = false;
  ui.lbClose.focus();
  loadBoard();
}

// ---------- Feedback ----------
let feedbackContext = '';
export function openFeedback(context = '') {
  feedbackContext = context;
  ui.fbNote.textContent = '';
  ui.feedback.hidden = false;
  ui.fbMessage.focus();
}
async function sendFeedback(e) {
  e.preventDefault();
  const message = ui.fbMessage.value.trim();
  if (message.length < 3) { ui.fbNote.textContent = 'Write a few words first.'; return; }
  const rating = ui.fbForm.querySelector('input[name=fbRating]:checked')?.value;
  ui.fbSend.disabled = true;
  ui.fbNote.textContent = 'Sending…';
  try {
    await api('feedback', { method: 'POST', body: { message, rating, contact: ui.fbContact.value, context: feedbackContext } });
    ui.fbForm.reset();
    ui.fbNote.textContent = 'Thank you! Your feedback was sent.';
    setTimeout(() => { if (ui.fbNote.textContent.startsWith('Thank')) ui.feedback.hidden = true; }, 1800);
  } catch (err) { ui.fbNote.textContent = err.message; }
  finally { ui.fbSend.disabled = false; }
}

export function initOnline(uiRefs, { currentDifficulty, currentLevel, context }) {
  ui = uiRefs;
  fill(ui.lbLevel, CAMPAIGN.map(l => [l.id, levelLabel(l)]), state.level);
  fill(ui.lbBiome, BIOME_ORDER.map(b => [b, BIOMES[b].name]), state.biome);
  ui.lbTabs.replaceChildren(...Object.entries(BOARDS).map(([k, t]) => {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.board = k; b.textContent = t; return b;
  }));
  ui.lbPeriods.replaceChildren(...Object.entries(PERIOD_NAMES).map(([k, t]) => {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.period = k; b.textContent = t; return b;
  }));
  ui.lbTabs.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { state.board = b.dataset.board; loadBoard(); } });
  ui.lbPeriods.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { state.period = b.dataset.period; loadBoard(); } });
  ui.lbDifficulty.addEventListener('change', () => { state.difficulty = ui.lbDifficulty.value; loadBoard(); });
  ui.lbLevel.addEventListener('change', () => { state.level = +ui.lbLevel.value; loadBoard(); });
  ui.lbBiome.addEventListener('change', () => { state.biome = ui.lbBiome.value; loadBoard(); });
  ui.lbClose.addEventListener('click', () => { ui.leaderboard.hidden = true; });
  for (const id of ['menuBoards', 'mapBoards', 'resultsBoards']) ui[id]?.addEventListener('click', () => openLeaderboard({ difficulty: currentDifficulty(), level: currentLevel() }));

  ui.fbForm.addEventListener('submit', sendFeedback);
  ui.fbClose.addEventListener('click', () => { ui.feedback.hidden = true; });
  ui.menuFeedback.addEventListener('click', () => openFeedback(context()));
  addEventListener('keydown', e => {
    if (e.code !== 'Escape') return;
    if (!ui.feedback.hidden) { ui.feedback.hidden = true; e.stopImmediatePropagation(); }
    else if (!ui.leaderboard.hidden) { ui.leaderboard.hidden = true; e.stopImmediatePropagation(); }
  }, true);
}
