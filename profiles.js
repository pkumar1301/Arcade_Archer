// Player accounts: an avatar name and password. The save lives on the server (/api/save) so it follows
// the player to any browser; this browser keeps a copy so the game opens instantly and survives a flaky
// connection. Guests play without saving. Tester mode (?unlock=all) uses a separate local profile that
// never syncs or posts scores.
import { api, getToken, setToken } from './online.js';

const ACCOUNT_KEY = 'jungleSoldier.account.v2', TESTER_KEY = 'jungleSoldier.tester.v2';
const DIFFS = ['easy', 'medium', 'hard'];
// V14: Forest campaign progress, kept per difficulty: unlocked levels, best stars
// and best score per level, banked coins and unlocked weapons. Level 6 is the boss.
// V15: the whole campaign (36 stages), weapons bought or won, weapon tiers, soldier upgrades,
// the loadout, uniforms and New Game+ are kept per difficulty with the coins that pay for them.
const LEVEL_COUNT = 36;
const KNOWN_WEAPONS = ['rifle', 'dual', 'ripper', 'triple', 'scatter', 'marksman', 'lance', 'torch', 'rotary', 'launcher', 'arc', 'seeker', 'orb', 'repulsor', 'mine', 'cannon'];
const BOSS_WEAPONS = ['triple', 'lance', 'launcher', 'orb', 'cannon'];
const KNOWN_UPGRADES = ['hollow', 'trigger', 'barrel', 'weak', 'armour', 'feet', 'belt', 'blast', 'powerup', 'magnet', 'medic', 'startShield'];
const KNOWN_UNIFORMS = ['jungle', 'desert', 'arctic', 'ember', 'void', 'royal'];
const guestProgress = {}; // guests keep progress for this browser session only
const blankProgress = () => ({ unlocked: 1, levels: {}, coins: 0, weapons: ['rifle'], tiers: {}, upgrades: {}, loadout: { primary: 'rifle', secondary: null },
  uniforms: ['jungle'], uniform: 'jungle', finished: false, ng: false, ngOn: false });
// Older saves (V7-V13) only know Level 1: a cleared run unlocks Level 2 and keeps its stars and score.
function migrateProgress(best) {
  const pr = blankProgress();
  if (best?.cleared) {
    pr.unlocked = 2;
    pr.levels[1] = { stars: Math.max(1, Math.min(3, +best.stars || 1)), score: +best.score || 0, time: best.time == null ? null : +best.time };
  }
  return pr;
}
function cleanProgress(raw) {
  const pr = blankProgress();
  if (!raw || typeof raw !== 'object') return pr;
  pr.unlocked = Math.max(1, Math.min(LEVEL_COUNT, Math.floor(+raw.unlocked || 1)));
  for (let id = 1; id <= LEVEL_COUNT; id++) {
    const l = raw.levels?.[id];
    if (l) pr.levels[id] = { stars: Math.max(0, Math.min(3, Math.floor(+l.stars || 0))), score: Math.max(0, Math.floor(+l.score || 0)), time: l.time == null ? null : +l.time };
  }
  pr.coins = Math.max(0, Math.floor(+raw.coins || 0));
  pr.weapons = KNOWN_WEAPONS.filter(w => w === 'rifle' || (Array.isArray(raw.weapons) && raw.weapons.includes(w)));
  for (const w of pr.weapons) { const t = Math.floor(+raw.tiers?.[w] || 0); if (t > 0) pr.tiers[w] = Math.min(3, t); }
  for (const w of BOSS_WEAPONS) if (pr.weapons.includes(w)) pr.tiers[w] = Math.max(1, pr.tiers[w] || 0); // won from a boss: tier 1 is free (V14 saves with the Triple Shot too)
  for (const u of KNOWN_UPGRADES) { const n = Math.floor(+raw.upgrades?.[u] || 0); if (n > 0) pr.upgrades[u] = Math.min(3, n); }
  const lo = raw.loadout || {};
  pr.loadout = { primary: pr.weapons.includes(lo.primary) ? lo.primary : 'rifle', secondary: pr.weapons.includes(lo.secondary) && lo.secondary !== lo.primary ? lo.secondary : null };
  if (!raw.loadout && pr.weapons.includes('triple')) pr.loadout.secondary = 'triple'; // V14 saves: the Triple Shot was the Q weapon
  pr.uniforms = KNOWN_UNIFORMS.filter(u => u === 'jungle' || (Array.isArray(raw.uniforms) && raw.uniforms.includes(u)));
  pr.uniform = pr.uniforms.includes(raw.uniform) ? raw.uniform : 'jungle';
  pr.finished = raw.finished === true; pr.ng = raw.ng === true; pr.ngOn = pr.ng && raw.ngOn === true;
  return pr;
}
function ensureProgress(p) {
  p.progress ||= {};
  for (const d of DIFFS) p.progress[d] = p.progress[d] ? cleanProgress(p.progress[d]) : migrateProgress(p.stats?.best?.[d]);
  return p.progress;
}
export function progressFor(difficulty) {
  const d = DIFFS.includes(difficulty) ? difficulty : 'medium';
  const p = activeProfile();
  if (!p) return guestProgress[d] ||= blankProgress();
  return (p.progress && p.progress[d]) || ensureProgress(p)[d];
}
// Records a cleared level. Returns true for a new best (stars or score) on that level.
export function saveProgress() { if (activeProfile()) persist(); render(); }
let lastSubmit = null; // the most recent leaderboard submission, for the results screen // V15: Quartermaster purchases and loadout changes
export function recordLevel({ difficulty, level, score = 0, stars = 0, time = null, coins = 0, weapon = null }) {
  const pr = progressFor(difficulty);
  const prev = pr.levels[level] || { stars: 0, score: 0, time: null };
  const better = stars > prev.stars || score > prev.score;
  pr.levels[level] = { stars: Math.max(prev.stars, stars), score: Math.max(prev.score, score), time: prev.time == null ? time : (time == null ? prev.time : Math.min(prev.time, time)) };
  pr.unlocked = Math.min(LEVEL_COUNT, Math.max(pr.unlocked, level + 1));
  pr.coins += Math.max(0, Math.floor(coins));
  if (weapon && KNOWN_WEAPONS.includes(weapon)) { if (!pr.weapons.includes(weapon)) pr.weapons.push(weapon); pr.tiers[weapon] = Math.max(1, pr.tiers[weapon] || 0); } // boss weapons are free at tier 1
  if (level === LEVEL_COUNT) { pr.finished = true; pr.ng = true; } // beating the Overmind unlocks New Game+
  if (activeProfile()) persist();
  render();
  submitScore({ difficulty, level, score, time });
  return better;
}

let account = null;  // { name, profile, dirty } while signed in
let tester = null;   // the local Tester profile while tester mode is on
let ui, onChange, pushTimer = null;

function blankProfile(name) {
  return {
    id: 'p-' + name.toLowerCase(), name, created: new Date().toISOString(),
    settings: { difficulty: 'medium' },
    stats: { runs: 0, wins: 0, totalCoins: 0, best: {} }
  };
}
// Builds a profile from a stored save, cleaning every field.
function fromSave(name, save, fallbackProgress) {
  const p = blankProfile(name);
  const st = save?.settings || {};
  p.settings = { ...st, difficulty: DIFFS.includes(st.difficulty) ? st.difficulty : 'medium' };
  const s = save?.stats || {};
  p.stats = {
    runs: +s.runs || 0, wins: +s.wins || 0, totalCoins: +s.totalCoins || 0,
    best: Object.fromEntries(DIFFS.filter(d => s.best?.[d]).map(d => [d, {
      distance: +s.best[d].distance || 0, score: +s.best[d].score || 0, cleared: !!s.best[d].cleared,
      time: s.best[d].time == null ? null : +s.best[d].time, stars: Math.max(0, Math.min(3, Math.floor(+s.best[d].stars || 0)))
    }]))
  };
  const src = save?.progress || fallbackProgress;
  if (src) p.progress = Object.fromEntries(DIFFS.map(d => [d, cleanProgress(src[d])]));
  ensureProgress(p);
  return p;
}
const saveOf = p => ({ settings: p.settings, stats: p.stats, progress: p.progress });

function readLocal(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }
function writeLocal(key, value) {
  try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

function persist() {
  if (tester) return writeLocal(TESTER_KEY, saveOf(tester));
  if (!account) return false;
  account.dirty = true;
  writeLocal(ACCOUNT_KEY, { name: account.name, save: saveOf(account.profile), dirty: true, meta });
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, 1500);
  return true;
}
async function push(keepalive = false) {
  clearTimeout(pushTimer);
  if (!account || !account.dirty || !getToken()) return;
  const sent = JSON.stringify(saveOf(account.profile));
  try {
    await api('save', { method: 'PUT', body: { save: saveOf(account.profile) }, keepalive });
    if (account && JSON.stringify(saveOf(account.profile)) === sent) {
      account.dirty = false;
      writeLocal(ACCOUNT_KEY, { name: account.name, save: saveOf(account.profile), dirty: false, meta });
    }
  } catch (err) {
    if (err.status === 401) expire();
    else { clearTimeout(pushTimer); pushTimer = setTimeout(push, 15000); } // offline: retry later, the local copy is safe
  }
}
function submitScore({ difficulty, level, score, time }) {
  lastSubmit = null;
  if (!account || tester || !getToken() || time == null) return;
  const mine = lastSubmit = { level, difficulty };
  api('score', { method: 'POST', body: { difficulty, level, score, time } }).then(r => {
    if (lastSubmit !== mine || !r?.rank || !ui.resultsBest || ui.results.hidden) return;
    const bits = [];
    if (r.rank.week) bits.push('#' + r.rank.week + ' this week');
    if (r.rank.all) bits.push('#' + r.rank.all + ' all time');
    if (bits.length) ui.resultsBest.textContent = (ui.resultsBest.textContent.trim() ? ui.resultsBest.textContent.trim() + ' · ' : '') + 'Leaderboard: ' + bits.join(', ');
  }).catch(() => {});
}

export function activeProfile() {
  return tester || account?.profile || null;
}
export function accountName() { return tester ? null : account?.name || null; }
export function saveSetting(key, value) {
  const p = activeProfile();
  if (!p) return;
  p.settings[key] = value;
  persist();
}

// Returns true when the run set a new best distance or score for that difficulty.
// V14: the per-difficulty best line is Level 1 (Overgrown Trail); other levels only count runs, wins and coins.
export function recordRun({ won, score, coins, distance, time, difficulty, stars = 0, level = 1 }) {
  const p = activeProfile();
  if (!p) return false;
  const s = p.stats;
  s.runs++;
  if (won) s.wins++;
  s.totalCoins += coins;
  if (level !== 1) { p.lastPlayed = new Date().toISOString(); persist(); render(); return false; }
  const prev = s.best[difficulty] || { distance: 0, score: 0, time: null, cleared: false };
  const better = distance > prev.distance || score > prev.score || stars > (prev.stars || 0);
  s.best[difficulty] = {
    distance: Math.max(prev.distance, distance),
    score: Math.max(prev.score, score),
    cleared: prev.cleared || won,
    stars: Math.max(prev.stars || 0, stars),
    time: won ? (prev.time == null ? time : Math.min(prev.time, time)) : prev.time
  };
  p.lastPlayed = new Date().toISOString();
  persist();
  render();
  return better;
}

function render() {
  const p = activeProfile();
  ui.acctOut.hidden = !!(account || tester);
  ui.acctIn.hidden = !(account || tester);
  ui.acctLabel.textContent = tester ? 'Tester (local only)' : account?.name || '';
  ui.acctSignout.hidden = !!tester;
  renderAccount();
  if (!p) {
    ui.profileStats.textContent = 'Playing as a guest: progress lasts until you close this tab. Create an account to save it and join the leaderboards.';
    return;
  }
  ensureProgress(p);
  const rows = DIFFS.map(d => {
    const pr = p.progress[d];
    const label = d[0].toUpperCase() + d.slice(1);
    const stars = Object.values(pr.levels).reduce((n, l) => n + l.stars, 0);
    const zone = ['Forest', 'Desert', 'Tundra', 'Volcano', 'Space', 'Alien City'][Math.floor((pr.unlocked - 1) / 6)];
    const open = pr.finished ? 'Campaign complete' + (pr.ng ? ' · NG+' : '') : zone + ' ' + (pr.unlocked % 6 === 0 ? 'boss' : 'L' + (((pr.unlocked - 1) % 6) + 1)) + ' open';
    return label + ' · ' + open + ' · ★' + stars + ' · ' + pr.coins + ' coins';
  });
  ui.profileStats.textContent = rows.join('\n') + '\nRuns ' + p.stats.runs;
}
function flash(text, keep = 5000) {
  ui.profileNote.textContent = text;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { ui.profileNote.textContent = ''; }, keep);
}

// The sign-in token ran out. This browser keeps the unsent save; signing in again as the same avatar sends it.
function expire() {
  account = null; setToken(null);
  render(); onChange(null);
  flash('Your sign-in expired. Sign in again to keep saving online.', 10000);
}
// ---------- Account panel ----------
// Signed out: three modes. 'signin' (name + password), 'signup' (name + password and/or email),
// 'code' (email -> 6-digit code; used for code sign-in, forgotten passwords and email-only sign-ups).
let mode = 'signin', codeStep = null; // codeStep: { email, signup } once a code has been sent
let meta = { email: null, hasPassword: true }, linkStep = null; // signed in: recovery email and password state
const PROMPT_KEY = 'jungleSoldier.emailPromptLater';

function setMode(m) {
  mode = m; codeStep = null;
  ui.codeInput.value = ''; ui.acctHint.textContent = '';
  renderAccount();
  (m === 'code' ? ui.codeEmail : ui.acctName).focus();
}
function link(text, fn) { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.onclick = fn; return b; }
function renderAccount() {
  // signed out
  ui.acctForm.hidden = mode === 'code';
  ui.codeForm.hidden = mode !== 'code';
  ui.acctEmail.hidden = mode !== 'signup';
  ui.acctPass.placeholder = mode === 'signup' ? 'Password (or skip and use email)' : 'Password';
  ui.acctPass.autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
  ui.acctSubmit.textContent = mode === 'signup' ? 'Create account' : 'Sign in';
  ui.codeEmail.hidden = !!codeStep; ui.codeInput.hidden = !codeStep;
  ui.codeSubmit.textContent = codeStep ? (codeStep.signup ? 'Create account' : 'Sign in') : 'Email me a code';
  if (mode === 'signup' && !ui.acctHint.textContent) ui.acctHint.textContent = 'Add an email to recover your account if you forget your password, or skip the password and sign in with emailed codes.';
  ui.acctLinks.replaceChildren(...(
    mode === 'signin' ? [link('New here? Create an account', () => setMode('signup')), link('Forgot password? Email me a code', () => setMode('code'))]
    : mode === 'signup' ? [link('Already have an account? Sign in', () => setMode('signin'))]
    : [codeStep ? link('Send a new code', () => { codeStep = null; ui.codeInput.value = ''; renderAccount(); }) : null,
       link('Sign in with a password', () => setMode('signin')), link('Create an account', () => setMode('signup'))].filter(Boolean)));
  // signed in
  if (!account) return;
  const later = readLocal(PROMPT_KEY) === account.name;
  ui.emailForm.hidden = !!meta.email || (later && !linkStep);
  ui.emailAskText.textContent = linkStep ? 'We sent a code to ' + linkStep.masked + '. Enter it to finish.'
    : meta.hasPassword ? 'Add an email so you can get back in if you forget your password.' : 'Add an email to sign in with codes.';
  ui.emailNew.hidden = !!linkStep; ui.emailCode.hidden = !linkStep;
  ui.emailSubmit.textContent = linkStep ? 'Verify' : 'Send code';
  ui.emailLater.hidden = !!linkStep;
  ui.acctEmailLine.textContent = meta.email ? 'Recovery email: ' + meta.email + ' · you can also sign in with an emailed code.'
    : later ? 'No recovery email. ' : '';
  if (!meta.email && later) ui.acctEmailLine.append(link('Add one', () => { writeLocal(PROMPT_KEY, null); renderAccount(); }));
  ui.pwSummary.textContent = meta.hasPassword ? 'Change password' : 'Set a password (optional)';
}
const busy = (form, on) => form.querySelectorAll('button,input').forEach(el => { el.disabled = on; });

function signedIn(r, profile, dirty = false) {
  account = { name: r.name, profile, dirty };
  meta = { email: r.email || null, hasPassword: r.hasPassword !== false };
  linkStep = null;
  writeLocal(ACCOUNT_KEY, { name: r.name, save: saveOf(profile), dirty, meta });
  ui.acctPass.value = ''; ui.codeInput.value = ''; codeStep = null; mode = 'signin';
  render(); onChange(profile);
  if (dirty) push();
}
// A brand-new account starts from what the guest earned this session.
function newAccountProfile(name) {
  const guest = Object.keys(guestProgress).length ? guestProgress : null;
  return fromSave(name, { settings: { difficulty: ui.difficulty.value } }, guest);
}
function returningProfile(r) {
  const cached = readLocal(ACCOUNT_KEY); // changes made here that never reached the server win
  return cached?.dirty && String(cached.name).toLowerCase() === r.name.toLowerCase()
    ? [fromSave(r.name, cached.save), true] : [fromSave(r.name, r.save), false];
}

async function submitAccount(e) {
  e.preventDefault();
  const name = ui.acctName.value.trim(), password = ui.acctPass.value, email = ui.acctEmail.value.trim();
  if (mode === 'signin' && (!name || !password)) { flash('Enter your avatar name and password.'); return; }
  if (mode === 'signup' && !name) { flash('Pick an avatar name.'); return; }
  if (mode === 'signup' && !password && !email) { flash('Choose a password, or give an email to sign in with codes.'); return; }
  busy(ui.acctForm, true);
  try {
    if (mode === 'signin') {
      const r = await api('account', { method: 'POST', body: { action: 'login', name, password }, auth: false });
      setToken(r.token);
      const [p, dirty] = returningProfile(r);
      signedIn(r, p, dirty);
      flash('Welcome back, ' + r.name + '.');
    } else {
      const r = await api('account', { method: 'POST', body: { action: 'signup', name, password, email }, auth: false });
      if (r.codeSent) { // email-only account: finish with the code
        mode = 'code'; codeStep = { email, signup: true };
        ui.codeEmail.value = email; ui.acctHint.textContent = 'We sent a 6-digit code to ' + r.email + '. Enter it to create ' + name + '. Check spam too.';
        renderAccount(); ui.codeInput.focus();
        return;
      }
      setToken(r.token);
      signedIn(r, newAccountProfile(r.name), true);
      if (email && r.emailSent) { linkStep = { email, masked: r.email || email }; renderAccount(); ui.emailCode.focus(); }
      flash(r.emailError ? 'Account created. ' + r.emailError : 'Account created. Your progress now saves online.', 8000);
      ui.acctEmail.value = '';
    }
  } catch (err) {
    flash(err.message || 'Could not reach the server. Check your connection.', 8000);
  } finally { busy(ui.acctForm, false); }
}
async function submitCode(e) {
  e.preventDefault();
  busy(ui.codeForm, true);
  try {
    if (!codeStep) {
      const email = ui.codeEmail.value.trim();
      if (!email) { flash('Enter the email linked to your avatar.'); return; }
      const r = await api('account', { method: 'POST', body: { action: 'code-send', email }, auth: false });
      codeStep = { email, signup: false };
      ui.acctHint.textContent = r.message;
      renderAccount(); ui.codeInput.focus();
      return;
    }
    const r = await api('account', { method: 'POST', body: { action: 'code-verify', email: codeStep.email, code: ui.codeInput.value }, auth: false });
    setToken(r.token);
    const wasSignup = codeStep.signup;
    if (wasSignup) { signedIn(r, newAccountProfile(r.name), true); flash('Account created. Next time, sign in with an emailed code.', 8000); }
    else {
      const [p, dirty] = returningProfile(r);
      signedIn(r, p, dirty);
      flash('Welcome back, ' + r.name + '.' + (r.hasPassword ? ' Forgot your password? Set a new one below.' : ''), 8000);
      if (r.hasPassword) ui.pwBox.open = true;
    }
  } catch (err) {
    flash(err.message || 'Could not reach the server. Check your connection.', 8000);
  } finally { busy(ui.codeForm, false); }
}
async function submitEmail(e) {
  e.preventDefault();
  busy(ui.emailForm, true);
  try {
    if (!linkStep) {
      const email = ui.emailNew.value.trim();
      if (!email) { flash('Enter an email address.'); return; }
      const r = await api('account', { method: 'POST', body: { action: 'email-add', email } });
      linkStep = { email, masked: r.email };
      renderAccount(); ui.emailCode.focus();
      return;
    }
    const r = await api('account', { method: 'POST', body: { action: 'code-verify', email: linkStep.email, code: ui.emailCode.value } });
    meta.email = r.email; linkStep = null; ui.emailNew.value = ''; ui.emailCode.value = '';
    writeLocal(ACCOUNT_KEY, { ...readLocal(ACCOUNT_KEY), meta });
    renderAccount();
    flash('Email added. You can now sign in with a code if you forget your password.', 8000);
  } catch (err) {
    if (err.status === 401) expire(); else flash(err.message, 8000);
  } finally { busy(ui.emailForm, false); }
}
async function submitPassword(e) {
  e.preventDefault();
  try {
    await api('account', { method: 'POST', body: { action: 'password', password: ui.pwNew.value } });
    meta.hasPassword = true; ui.pwNew.value = ''; ui.pwBox.open = false;
    writeLocal(ACCOUNT_KEY, { ...readLocal(ACCOUNT_KEY), meta });
    renderAccount(); flash('Password saved.');
  } catch (err) { if (err.status === 401) expire(); else flash(err.message, 8000); }
}
async function signOut() {
  await push();
  account = null; linkStep = null; setToken(null); writeLocal(ACCOUNT_KEY, null);
  for (const d of Object.keys(guestProgress)) delete guestProgress[d];
  render(); onChange(null);
  flash('Signed out.');
}

// V17: tester mode (?unlock=all). A separate local 'Tester' profile, so a player's own save is untouched,
// with every level and weapon open on every difficulty and coins for tiers and upgrades. Never posts scores.
export function unlockAll() {
  tester = fromSave('Tester', readLocal(TESTER_KEY));
  for (const d of DIFFS) {
    const pr = tester.progress[d];
    pr.unlocked = LEVEL_COUNT; pr.weapons = [...KNOWN_WEAPONS];
    for (const w of BOSS_WEAPONS) pr.tiers[w] = Math.max(1, pr.tiers[w] || 0);
    pr.uniforms = [...KNOWN_UNIFORMS]; pr.coins = Math.max(pr.coins, 50000);
  }
  persist(); render(); onChange(tester);
  flash('Tester mode: every level and weapon is open, with 50,000 coins. Nothing here is saved online.', 8000);
  return tester;
}

export function initProfiles(uiRefs, changed) {
  ui = uiRefs; onChange = changed;
  const cached = readLocal(ACCOUNT_KEY);
  if (cached?.name && getToken()) {
    account = { name: cached.name, profile: fromSave(cached.name, cached.save), dirty: !!cached.dirty };
    meta = cached.meta || meta;
    api('account', { method: 'POST', body: { action: 'me' } }).then(r => {
      if (!account) return;
      meta = { email: r.email, hasPassword: r.hasPassword };
      writeLocal(ACCOUNT_KEY, { ...readLocal(ACCOUNT_KEY), meta });
      renderAccount();
    }).catch(() => {});
    // Bring in the server copy unless this browser has changes the server has not seen yet.
    if (account.dirty) push();
    else api('save').then(r => {
      if (!account || account.dirty || !r?.save) return;
      account.profile = fromSave(account.name, r.save);
      writeLocal(ACCOUNT_KEY, { name: account.name, save: r.save, dirty: false, meta });
      render(); onChange(account.profile);
    }).catch(err => { if (err.status === 401) expire(); });
  }
  render();
  onChange(activeProfile());

  ui.acctForm.addEventListener('submit', submitAccount);
  ui.codeForm.addEventListener('submit', submitCode);
  ui.emailForm.addEventListener('submit', submitEmail);
  ui.emailLater.addEventListener('click', () => { writeLocal(PROMPT_KEY, account?.name); renderAccount(); });
  ui.pwForm.addEventListener('submit', submitPassword);
  ui.acctSignout.addEventListener('click', signOut);
  addEventListener('pagehide', () => push(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') push(true); });
}
