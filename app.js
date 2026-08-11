'use strict';
/* =====================================================================
   33 Days of Becoming Better — app logic
   Offline-first. localStorage is the source of truth; Supabase (when
   configured below) mirrors it for cross-device sync + auto-backup.
   ===================================================================== */

/* ---------- deployment config (filled in during setup milestones) ---------- */
const SB = {
  url: 'https://lfwbzlhhsstgqjsexpif.supabase.co',
  anon: 'sb_publishable_GK_lsyWtDJ3uUt8dNEaxLw_AXcbmyqy' /* public by design; RLS protects the data */
};
const VAPID_PUBLIC = 'BEudZxsNZFEP76sGdYjWTOQoICMDchBh3GMFlqxO7MYu1Jr2K1qftpy_Gh1annY6TERvEs20p_zFPbXMJp4kBbk';
const EMAIL_DOMAIN = '33.fazol.skin';

/* ---------- storage ---------- */
const KEY = 'days33-v2';
const LEGACY_KEY = 'becoming-better-v1';
const Store = {
  get() { try { const s = localStorage.getItem(KEY); return s ? JSON.parse(s) : null; } catch (e) { return null; } },
  set(o) { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} }
};

/* ---------- default task list (27 points, matching the sheet) ---------- */
const PRAYERS = ['Fajr', 'Zuhr', 'Asr', 'Maghrib', 'Isha', 'Witr'];
const AFTER = ['Fajr', 'Zuhr', 'Asr', 'Maghrib', 'Isha'];
function defaultTasks() { return [
  { id: 'tahajjud', name: 'Tahajjud', type: 'tick', pts: 1, info: 'tahajjud' },
  { id: 'prayers', name: 'Daily Prayers & Witr', type: 'slots', slots: PRAYERS.slice() },
  { id: 'm_adhkar', name: 'Morning Adhkar', type: 'tick', pts: 1, info: 'morning' },
  { id: 'a_salah', name: 'Adhkar After Salah', type: 'slots', slots: AFTER.slice(), info: 'after' },
  { id: 'quran', name: 'Memorize Quran (1 Ayah)', type: 'tick', pts: 1 },
  { id: 'bed', name: 'Make Bed', type: 'tick', pts: 1 },
  { id: 'intent', name: 'Intentions / Reflections', type: 'text', pts: 1 },
  { id: 'work', name: 'Work (focus)', type: 'tick', pts: 1 },
  { id: 'chores', name: 'Chores', type: 'tick', pts: 1 },
  { id: 'selfcare', name: 'Selfcare', type: 'tick', pts: 1 },
  { id: 'workout', name: 'Workout', type: 'tick', pts: 1 },
  { id: 'water', name: 'Water 2L', type: 'counter', pts: 1, target: 8, step: 1, unit: 'glasses' },
  { id: 'e_adhkar', name: 'Evening Adhkar', type: 'tick', pts: 1, info: 'evening' },
  { id: 's_adhkar', name: 'Adhkar Before Sleep', type: 'tick', pts: 1, info: 'sleep' },
  { id: 'salawat', name: 'Salawat', type: 'counter', pts: 1, target: 200, step: 10, unit: '', info: 'salawat' },
  { id: 'istighfar', name: 'Istighfar', type: 'counter', pts: 1, target: 300, step: 10, unit: '', info: 'istighfar' },
  { id: 'gratitude', name: 'Gratitude', type: 'text', pts: 1 },
  { id: 'journal', name: 'Journal', type: 'text', pts: 1 }
]; }

/* ---------- state ---------- */
let S = null, PID = null, viewDate = null, unlocked = false, writeTarget = null, hiddenAt = 0;

function iso(d) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 6e4); return z.toISOString().slice(0, 10); }
function parseISO(s) { const [a, b, c] = s.split('-').map(Number); return new Date(a, b - 1, c); }
function addDays(s, n) { const d = parseISO(s); d.setDate(d.getDate() + n); return iso(d); }
function today() { return iso(new Date()); }
function nowTime() { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
function pretty(s) { const d = parseISO(s); return d.toLocaleDateString(undefined, { day: '2-digit', month: 'long', year: 'numeric' }); }
function hijri(s) {
  try {
    return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { day: 'numeric', month: 'long', year: 'numeric' }).format(parseISO(s)) ;
  } catch (e) { return ''; }
}
function uid() { return 't' + Math.random().toString(36).slice(2, 8); }

function newProfile(name) { return {
  name: name || 'Me', pin: '', start: today(), len: 33,
  tasks: defaultTasks(), days: {}, theme: 'light', lines: false,
  rem: { morning: '07:00', evening: '18:00', ending: '21:30' },
  acct: null, sess: null, syncQ: { days: {}, state: false }, lastPull: 0, su: 0
}; }
function fixProfile(p) { /* fill fields missing on profiles from older versions/backups */
  const d = newProfile(p.name);
  for (const k of Object.keys(d)) if (p[k] === undefined) p[k] = d[k];
  if (!p.syncQ.days) p.syncQ = { days: {}, state: false };
  return p;
}
function P() { return S.profiles[PID]; }
function taskPoints(t) { return t.type === 'slots' ? (t.slots ? t.slots.length : 1) : (Number(t.pts) || 1); }
function totalPoints() { return P().tasks.reduce((a, t) => a + taskPoints(t), 0); }

function day(dateStr) {
  const p = P();
  if (!p.days[dateStr]) p.days[dateStr] = { v: {}, t: {}, d: {}, note: '', rest: false, u: 0 };
  const r = p.days[dateStr];
  if (!r.d) r.d = {}; if (r.note === undefined) r.note = ''; if (r.rest === undefined) r.rest = false; if (!r.u) r.u = 0;
  return r;
}
function touch(dateStr) { const r = day(dateStr); r.u = Date.now(); queueDay(dateStr); }
function earned(dateStr) {
  const p = P(), rec = p.days[dateStr]; if (!rec) return 0;
  let e = 0;
  p.tasks.forEach(t => {
    const v = rec.v[t.id];
    if (t.type === 'slots') { if (Array.isArray(v)) e += Math.min(v.filter(Boolean).length, t.slots.length); }
    else if (t.type === 'counter') { if (Number(v) >= Number(t.target || 1)) e += taskPoints(t); }
    else if (t.type === 'text') { if (v && String(v).trim()) e += taskPoints(t); }
    else { if (v) e += taskPoints(t); }
  });
  return e;
}
function pctOf(dateStr) { const tp = totalPoints(); return tp ? Math.round(earned(dateStr) / tp * 100) : 0; }

/* ---------- the earned-day engine ----------
   Walk every calendar day from start to yesterday:
   ≥70% → day earned (+1); every 7th earned day banks a freeze (stock max 3).
   1–69% → holds (no change).  Rest day → protected.
   0% → a freeze is spent if available, else −1 (day number never below 1). */
function engine() {
  const p = P(), t = today();
  let earnedN = 0, penalty = 0, stock = 0, frozen = 0;
  const status = {};
  if (parseISO(p.start) <= parseISO(t)) {
    let d = p.start, guard = 0;
    while (d < t && guard++ < 1500) {
      const rec = p.days[d], pct = pctOf(d);
      if (rec && rec.rest) status[d] = 'rest';
      else if (pct >= 70) { earnedN++; status[d] = 'earned'; if (earnedN % 7 === 0) stock = Math.min(3, stock + 1); }
      else if (pct > 0) status[d] = 'held';
      else if (stock > 0) { stock--; frozen++; status[d] = 'frozen'; }
      else { penalty++; status[d] = 'lost'; }
      d = addDays(d, 1);
    }
  }
  const dayNum = Math.max(1, 1 + earnedN - penalty);
  return { earnedN, penalty, stock, frozen, status, dayNum };
}
function streakOf(eng) {
  let n = 0, d = addDays(today(), -1);
  if (pctOf(today()) >= 70) n++;
  while (['earned', 'frozen', 'rest'].includes(eng.status[d])) { if (eng.status[d] === 'earned') n++; d = addDays(d, -1); }
  return n;
}

/* ---------- save + sync scheduling ---------- */
let saveTimer = null, syncTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => Store.set(S), 200);
  syncSoon();
}
function toast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('on'); setTimeout(() => t.classList.remove('on'), 1900); }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

/* =====================================================================
   SYNC — raw fetch against Supabase Auth + REST (no SDK, stays tiny)
   ===================================================================== */
function sbOK() { return SB.url.startsWith('https'); }
function queueDay(d) { if (P().acct) { P().syncQ.days[d] = 1; } }
function queueState() { P().su = Date.now(); if (P().acct) P().syncQ.state = true; }
function syncSoon() { if (!sbOK() || !P().acct) return; clearTimeout(syncTimer); syncTimer = setTimeout(flush, 2500); }

async function derivePw(username, pin) {
  const data = new TextEncoder().encode('days33:' + username.toLowerCase() + ':' + pin);
  const h = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function setDot(cls, txt) {
  const d = document.getElementById('syncDot'), s = document.getElementById('syncStatus');
  if (d) { d.className = 'syncdot ' + cls; } if (s) s.textContent = txt;
}
async function ensureSession() {
  const p = P();
  if (!p.sess) return null;
  if (p.sess.exp * 1000 - Date.now() > 90e3) return p.sess;
  try {
    const r = await fetch(SB.url + '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', headers: { apikey: SB.anon, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: p.sess.rt })
    });
    if (!r.ok) throw 0;
    const j = await r.json();
    p.sess = { at: j.access_token, rt: j.refresh_token, exp: j.expires_at || (Math.floor(Date.now() / 1000) + j.expires_in) };
    save();
    return p.sess;
  } catch (e) { setDot('err', 'Session expired — sign in again'); return null; }
}
async function rest(path, opts = {}) {
  const sess = await ensureSession(); if (!sess) throw new Error('no-session');
  opts.headers = Object.assign({ apikey: SB.anon, Authorization: 'Bearer ' + sess.at, 'Content-Type': 'application/json' }, opts.headers || {});
  const r = await fetch(SB.url + '/rest/v1/' + path, opts);
  if (!r.ok) throw new Error('rest-' + r.status);
  const txt = await r.text();
  return txt ? JSON.parse(txt) : null;
}

let flushing = false;
async function flush() {
  const p = P();
  if (!sbOK() || !p.acct || flushing) return;
  if (!navigator.onLine) { setDot('off', 'Offline — will sync when back'); return; }
  flushing = true;
  try {
    /* push queued days */
    const dates = Object.keys(p.syncQ.days);
    if (dates.length) {
      const rows = dates.map(d => ({ user_id: p.acct.uid, date: d, data: p.days[d] || { v: {}, t: {}, d: {}, note: '', rest: false, u: Date.now() }, updated_at: new Date((p.days[d] && p.days[d].u) || Date.now()).toISOString() }));
      await rest('days', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(rows) });
      dates.forEach(d => delete p.syncQ.days[d]);
    }
    /* push settings/tasks */
    if (p.syncQ.state) {
      const data = { name: p.name, start: p.start, len: p.len, tasks: p.tasks, rem: p.rem, theme: p.theme, lines: p.lines, su: p.su, tz: Intl.DateTimeFormat().resolvedOptions().timeZone };
      await rest('state', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify([{ user_id: p.acct.uid, data, updated_at: new Date(p.su).toISOString() }]) });
      p.syncQ.state = false;
    }
    /* pull anything newer */
    await pull();
    setDot('ok', 'Synced'); save();
  } catch (e) {
    if (String(e.message).includes('no-session')) setDot('err', 'Signed out — sign in again');
    else setDot('err', 'Sync paused — will retry');
  }
  flushing = false;
}
async function pull() {
  const p = P();
  const since = new Date(p.lastPull || 0).toISOString();
  const rows = await rest(`days?select=date,data,updated_at&updated_at=gt.${encodeURIComponent(since)}&order=updated_at.asc`);
  let maxTs = p.lastPull || 0, changed = false;
  (rows || []).forEach(row => {
    const rd = row.data || {}; const ts = new Date(row.updated_at).getTime();
    if (ts > maxTs) maxTs = ts;
    if (!p.days[row.date] || (rd.u || 0) > (p.days[row.date].u || 0)) { p.days[row.date] = rd; changed = true; }
  });
  const st = await rest('state?select=data,updated_at');
  if (st && st[0] && st[0].data && (st[0].data.su || 0) > (p.su || 0)) {
    const d = st[0].data;
    p.name = d.name || p.name; p.start = d.start || p.start; p.len = d.len || p.len;
    if (Array.isArray(d.tasks) && d.tasks.length) p.tasks = d.tasks;
    p.rem = d.rem || p.rem; p.theme = d.theme || p.theme; p.lines = d.lines !== undefined ? d.lines : p.lines;
    p.su = d.su; changed = true; applyTheme();
  }
  if (maxTs > (p.lastPull || 0)) p.lastPull = maxTs;
  if (changed) { save(); renderAll(); }
}

async function signUpOrIn(mode, username, pin) {
  username = (username || '').trim().toLowerCase();
  if (!/^[a-z0-9_]{3,20}$/.test(username)) { toast('Username: 3–20 letters, numbers or _'); return; }
  if (!/^\d{4,10}$/.test(pin)) { toast('Code: 4–10 digits'); return; }
  const email = username + '@' + EMAIL_DOMAIN;
  const password = await derivePw(username, pin);
  const path = mode === 'up' ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password';
  setDot('pending', mode === 'up' ? 'Creating account…' : 'Signing in…');
  try {
    const r = await fetch(SB.url + path, {
      method: 'POST', headers: { apikey: SB.anon, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password })
    });
    const j = await r.json();
    if (!r.ok) {
      const msg = (j.msg || j.error_description || j.message || '').toLowerCase();
      if (mode === 'up' && msg.includes('registered')) toast('That username is taken — sign in instead, or pick another');
      else if (mode === 'in') toast('Wrong username or code');
      else toast('Could not connect — try again');
      setDot('err', 'Not signed in'); return;
    }
    const sess = j.access_token ? j : j.session;
    const user = j.user || (sess && sess.user);
    if (!sess || !sess.access_token) { toast('Account created — now tap Sign in'); setDot('off', 'Not signed in'); return; }
    const p = P();
    p.acct = { username, uid: user.id, email };
    p.sess = { at: sess.access_token, rt: sess.refresh_token, exp: sess.expires_at || (Math.floor(Date.now() / 1000) + sess.expires_in) };
    p.pin = p.pin || pin;              /* same code locks the device profile */
    p.lastPull = 0;
    /* first sync: queue everything local, then pull remote (newer wins per day) */
    Object.keys(p.days).forEach(d => p.syncQ.days[d] = 1);
    p.syncQ.state = true; if (!p.su) p.su = Date.now();
    save(); renderSettings();
    await flush();
    toast(mode === 'up' ? 'Account created — sync is on' : 'Signed in — sync is on');
  } catch (e) { setDot('err', 'Could not reach sync server'); toast('Could not reach the sync server'); }
}
function signOut() {
  const p = P(); p.acct = null; p.sess = null; p.syncQ = { days: {}, state: false };
  save(); renderSettings(); setDot('off', 'Not signed in');
}

/* ---------- push notifications ---------- */
function urlB64ToU8(s) {
  const pad = '='.repeat((4 - s.length % 4) % 4);
  const b = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...b].map(c => c.charCodeAt(0)));
}
async function enableNotifications() {
  if (!sbOK() || !VAPID_PUBLIC) { toast('The reminder server is being set up — this button comes alive soon'); return; }
  if (!P().acct) { toast('Sign in first (Sync section) so reminders can find you'); return; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) { toast('This browser cannot do web push. On iPhone: add to Home Screen first.'); return; }
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { toast('Notifications were not allowed'); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToU8(VAPID_PUBLIC) });
    await rest('push_subs', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify([{ user_id: P().acct.uid, endpoint: sub.endpoint, sub: sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone }])
    });
    queueState(); save();
    toast('Reminders are on for this device');
  } catch (e) { toast('Could not enable notifications on this device'); }
}

/* =====================================================================
   BOOT
   ===================================================================== */
(function boot() {
  S = Store.get();
  /* migrate from the old single-file app if present */
  if (!S) {
    try {
      const old = localStorage.getItem(LEGACY_KEY);
      if (old) { const o = JSON.parse(old); if (o && o.profiles) { S = { v: 2, profiles: o.profiles, active: o.active, opens: 0 }; } }
    } catch (e) {}
  }
  if (!S || !S.profiles || !Object.keys(S.profiles).length) {
    const id = 'p' + Date.now();
    S = { v: 2, profiles: { [id]: newProfile('Me') }, active: id, opens: 0 };
  }
  S.v = 2; S.opens = (S.opens || 0) + 1;
  Object.values(S.profiles).forEach(fixProfile);
  /* one-time: paper lines default switched to off (kept as a Settings toggle) */
  if (!S.nolines1) { Object.values(S.profiles).forEach(p => p.lines = false); S.nolines1 = 1; }
  PID = S.active && S.profiles[S.active] ? S.active : Object.keys(S.profiles)[0];
  S.active = PID;
  viewDate = today();
  Store.set(S);
  applyTheme();
  document.getElementById('rotNote').textContent = '"' + NOTES[S.opens % NOTES.length] + '"';
  if (P().pin) showLock(); else { unlocked = true; renderAll(); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (sbOK() && P().acct) { setDot('pending', 'Syncing…'); flush(); }
  else if (P().acct) setDot('off', 'Sync server not connected yet');
})();

function applyTheme() {
  document.documentElement.dataset.theme = P().theme === 'dark' ? 'dark' : 'light';
  document.body.classList.toggle('nolines', !P().lines);
}

/* ---------- lock ---------- */
function showLock() {
  unlocked = false;
  document.getElementById('lockName').textContent = P().name;
  document.getElementById('lockPin').value = '';
  document.getElementById('lock').classList.add('on');
  setTimeout(() => document.getElementById('lockPin').focus(), 150);
}
document.getElementById('lockGo').onclick = () => {
  if (document.getElementById('lockPin').value === P().pin) {
    unlocked = true; document.getElementById('lock').classList.remove('on'); renderAll();
  } else toast('Wrong code');
};
document.getElementById('lockPin').addEventListener('keydown', e => { if (e.key === 'Enter') document.getElementById('lockGo').click(); });
document.getElementById('lockSwitch').onclick = () => {
  const names = Object.entries(S.profiles).map(([id, p], i) => `${i + 1}. ${p.name}`).join('\n');
  const pick = prompt('Which profile?\n' + names);
  const idx = Number(pick) - 1, ids = Object.keys(S.profiles);
  if (ids[idx]) { PID = S.active = ids[idx]; save(); applyTheme(); P().pin ? showLock() : (unlocked = true, document.getElementById('lock').classList.remove('on'), renderAll()); }
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (P().pin && unlocked && Date.now() - hiddenAt > 5 * 60e3) showLock();
  else if (unlocked) { if (viewDate > today()) viewDate = today(); renderAll(); flush(); }
});
window.addEventListener('online', () => flush());

/* =====================================================================
   RENDER — Today
   ===================================================================== */
function renderHeader(eng) {
  const p = P();
  document.getElementById('dayNum').textContent = String(eng.dayNum).padStart(2, '0') + '/' + p.len;
  document.getElementById('dayDate').textContent = pretty(viewDate);
  document.getElementById('hijriDate').textContent = hijri(viewDate);
  const chip = document.getElementById('dateChip');
  if (viewDate === today()) { chip.textContent = 'Today'; chip.classList.remove('backfill'); }
  else { chip.textContent = (parseISO(viewDate) < parseISO(today()) ? 'Filling in ' : 'Ahead: ') + pretty(viewDate) + ' · tap for today'; chip.classList.add('backfill'); }
}
function renderScore(eng) {
  const tp = totalPoints(), e = earned(viewDate), pct = tp ? Math.round(e / tp * 100) : 0;
  document.getElementById('pctTxt').innerHTML = pct + '<span>%</span>';
  document.getElementById('fracTxt').innerHTML = e + '<small>of ' + tp + '</small>';
  document.getElementById('ringArc').style.strokeDashoffset = 264 - (264 * pct / 100);
  document.getElementById('ringArc').style.stroke = pct >= 70 ? 'var(--done)' : pct >= 40 ? 'var(--accent)' : 'var(--gold)';
  const left = tp - e;
  document.getElementById('scoreMeta').textContent =
    e === 0 ? 'Nothing marked yet' :
    pct >= 70 ? (left === 0 ? 'Full day. All of it done.' : 'Day earned ✓ — ' + left + ' point' + (left > 1 ? 's' : '') + ' still open') :
    Math.ceil(tp * 0.7) - e + ' more point' + (Math.ceil(tp * 0.7) - e > 1 ? 's' : '') + ' to earn the day';
  const rec = P().days[viewDate];
  document.getElementById('btnRest').classList.toggle('on', !!(rec && rec.rest));
  /* state line */
  const line = document.getElementById('dayStateLine');
  const st = viewDate === today() ? (pct >= 70 ? 'earned' : (rec && rec.rest ? 'rest' : (pct > 0 ? 'held' : null))) : eng.status[viewDate];
  const label = { earned: '✓ day earned', held: '~ under 70% — day holds', lost: '✕ lost (−1)', frozen: '❄ freeze used', rest: '☾ rest day' };
  line.innerHTML =
    (st ? `<span class="badge ${st}">${label[st]}</span>` : (viewDate === today() ? '<span class="badge held">in progress</span>' : '')) +
    `<span class="badge freezes">❄ ${eng.stock} freeze${eng.stock === 1 ? '' : 's'} saved</span>` +
    (eng.penalty ? `<span class="badge lost">−${eng.penalty} lost so far</span>` : '');
}
function recentDetails(taskId) {
  const p = P(), out = [], seen = {};
  const keys = Object.keys(p.days).sort().reverse().slice(0, 21);
  for (const k of keys) {
    const d = p.days[k].d && p.days[k].d[taskId];
    if (d && !seen[d]) { seen[d] = 1; out.push(d); if (out.length >= 3) break; }
  }
  return out;
}
function renderTasks() {
  const p = P(), rec = day(viewDate), box = document.getElementById('taskList');
  box.innerHTML = '';
  p.tasks.forEach(t => {
    const v = rec.v[t.id];
    const el = document.createElement('div');
    el.className = 'task';
    const infoBtn = t.info && ADHKAR[t.info] ? `<button class="infobtn" data-info="${t.info}" aria-label="What to say">i</button>` : '';
    const det = rec.d[t.id] ? ` · ${esc(rec.d[t.id])}` : '';

    if (t.type === 'tick') {
      const on = !!v; if (on) el.classList.add('done');
      el.innerHTML = `<div class="taskhead">
        <div class="tasklabel"><div class="tname">${esc(t.name)}</div><div class="tmeta">${on && rec.t[t.id] ? 'marked ' + rec.t[t.id] : ''}${det}</div></div>
        ${infoBtn}<div class="tpts">${taskPoints(t)}</div>
        <button class="detailtoggle" data-det aria-label="Add note">✎</button>
        <div class="check ${on ? 'on' : ''}">✓</div></div>`;
      el.querySelector('.check').parentElement.onclick = (ev) => {
        if (ev.target.closest('.infobtn') || ev.target.closest('[data-det]')) return;
        if (rec.v[t.id]) { delete rec.v[t.id]; delete rec.t[t.id]; }
        else { rec.v[t.id] = true; rec.t[t.id] = viewDate === today() ? nowTime() : '—'; }
        touch(viewDate); save(); renderToday();
      };
    }
    else if (t.type === 'slots') {
      const arr = Array.isArray(v) ? v : new Array(t.slots.length).fill(false);
      const doneN = arr.filter(Boolean).length;
      if (doneN === t.slots.length) el.classList.add('done');
      el.innerHTML = `<div class="taskhead">
        <div class="tasklabel"><div class="tname">${esc(t.name)}</div><div class="tmeta">${doneN} / ${t.slots.length}${det}</div></div>
        ${infoBtn}<div class="tpts">${taskPoints(t)}</div>
        <button class="detailtoggle" data-det aria-label="Add note">✎</button></div>
        <div class="slots">${t.slots.map((s, i) => `<button class="slot ${arr[i] ? 'on' : ''}" data-i="${i}">${arr[i] ? '<span class="tick">✓</span>' : ''}${esc(s)}</button>`).join('')}</div>`;
      el.querySelectorAll('.slot').forEach(b => b.onclick = () => {
        const i = +b.dataset.i, cur = Array.isArray(rec.v[t.id]) ? rec.v[t.id].slice() : new Array(t.slots.length).fill(false);
        cur.length = t.slots.length;
        cur[i] = !cur[i]; rec.v[t.id] = cur;
        if (typeof rec.t[t.id] !== 'object' || !rec.t[t.id]) rec.t[t.id] = {};
        if (cur[i] && viewDate === today()) rec.t[t.id][i] = nowTime();
        touch(viewDate); save(); renderToday();
      });
    }
    else if (t.type === 'counter') {
      const c = Number(v) || 0, target = Number(t.target) || 1, hit = c >= target;
      if (hit) el.classList.add('done');
      const step = Number(t.step) || 1;
      el.innerHTML = `<div class="taskhead">
        <div class="tasklabel"><div class="tname">${esc(t.name)}</div><div class="tmeta">target ${target}${t.unit ? ' ' + esc(t.unit) : ''}${det}</div></div>
        ${infoBtn}<div class="tpts">${taskPoints(t)}</div>
        <button class="detailtoggle" data-det aria-label="Add note">✎</button>
        <div class="check ${hit ? 'on' : ''}">✓</div></div>
        <div class="counter">
          <button class="cbtn" data-d="${-step}">−${step}</button>
          <div class="cval">${c} / ${target}</div>
          <button class="cbtn plus" data-d="${step}">+${step}</button>
          ${step > 1 ? `<button class="cbtn plus" data-d="1">+1</button>` : ''}
          ${target >= 100 ? `<button class="cbtn plus" data-d="50">+50</button>` : ''}
          <button class="cbtn" data-set="${target}">Done</button>
        </div>
        <div class="bar ${hit ? 'full' : ''}"><i style="width:${Math.min(100, c / target * 100)}%"></i></div>`;
      el.querySelectorAll('.cbtn').forEach(b => b.onclick = () => {
        let c2 = Number(rec.v[t.id]) || 0;
        if (b.dataset.set !== undefined) c2 = Number(b.dataset.set);
        else c2 = Math.max(0, c2 + Number(b.dataset.d));
        rec.v[t.id] = c2;
        if (c2 >= target && !rec.t[t.id] && viewDate === today()) rec.t[t.id] = nowTime();
        if (c2 < target) delete rec.t[t.id];
        touch(viewDate); save(); renderToday();
      });
    }
    else { /* text */
      const txt = v ? String(v) : '';
      if (txt.trim()) el.classList.add('done');
      const veiled = P().pin && viewDate ? ' veiled' : '';
      el.innerHTML = `<div class="taskhead">
        <div class="tasklabel"><div class="tname">${esc(t.name)}</div><div class="tmeta">${txt.trim() ? txt.trim().length + ' characters' : 'not written'}${det}</div></div>
        ${infoBtn}<div class="tpts">${taskPoints(t)}</div>
        <button class="detailtoggle" data-det aria-label="Add note">✎</button>
        <div class="check ${txt.trim() ? 'on' : ''}">✓</div></div>
        ${txt.trim() ? `<div class="preview${veiled}">${esc(txt.length > 180 ? txt.slice(0, 180) + '…' : txt)}</div>` : ''}`;
      el.querySelector('.taskhead').onclick = (ev) => {
        if (ev.target.closest('.infobtn') || ev.target.closest('[data-det]')) return;
        openWrite(t);
      };
      const pv = el.querySelector('.preview');
      if (pv) pv.onclick = () => { if (pv.classList.contains('veiled')) pv.classList.remove('veiled'); else openWrite(t); };
    }

    const ib = el.querySelector('.infobtn');
    if (ib) ib.onclick = (ev) => { ev.stopPropagation(); openDhikr(ib.dataset.info); };
    const dt = el.querySelector('[data-det]');
    if (dt) dt.onclick = (ev) => {
      ev.stopPropagation();
      let dbox = el.querySelector('.detail');
      if (dbox) { dbox.remove(); return; }
      dbox = document.createElement('div'); dbox.className = 'detail';
      const chips = recentDetails(t.id).map(c => `<button class="chip">${esc(c)}</button>`).join('');
      dbox.innerHTML = `<input type="text" placeholder="What exactly? e.g. pushups 3×15" value="${esc(rec.d[t.id] || '')}"><span class="chips">${chips}</span>`;
      const inp = dbox.querySelector('input');
      inp.onchange = () => { if (inp.value.trim()) rec.d[t.id] = inp.value.trim(); else delete rec.d[t.id]; touch(viewDate); save(); renderTasks(); };
      dbox.querySelectorAll('.chip').forEach(ch => ch.onclick = () => { inp.value = ch.textContent; inp.onchange(); });
      el.appendChild(dbox); inp.focus();
    };
    box.appendChild(el);
  });
  /* day note */
  const na = document.getElementById('dayNoteArea');
  na.value = rec.note || '';
  na.onchange = () => { rec.note = na.value; touch(viewDate); save(); };
}
function renderComplete(eng) {
  const p = P(), box = document.getElementById('completeBox');
  if (eng.earnedN >= p.len) {
    box.innerHTML = `<div class="complete"><div class="hand">Alhamdulillah — ${p.len} days earned.</div>
      <p>The habit is yours now. Keep the page open, keep going.</p>
      <button class="btn accent" id="btnExtend">Continue to ${p.len + 33} days</button></div>`;
    box.querySelector('#btnExtend').onclick = () => { p.len += 33; queueState(); save(); renderAll(); toast('The road continues — ' + p.len + ' days'); };
  } else box.innerHTML = '';
}
function renderToday() { const eng = engine(); renderHeader(eng); renderScore(eng); renderTasks(); renderComplete(eng); }

/* adhkar sheet */
function openDhikr(key) {
  const set = ADHKAR[key]; if (!set) return;
  document.getElementById('dhikrTitle').textContent = set.title;
  document.getElementById('dhikrIntro').textContent = set.intro || '';
  document.getElementById('dhikrList').innerHTML = set.items.map(it => `
    <div class="dhikr">
      <span class="cnt">${esc(it.n)}</span>
      <div class="ar">${esc(it.ar).replace(/\n/g, '<br>')}</div>
      ${it.tl ? `<div class="tl">${esc(it.tl)}</div>` : ''}
      <div class="en">${esc(it.en)}</div>
      <div class="src">${esc(it.src)}</div>
    </div>`).join('');
  document.getElementById('dhikrModal').classList.add('on');
}
document.getElementById('btnCloseDhikr').onclick = () => document.getElementById('dhikrModal').classList.remove('on');

/* write modal */
function openWrite(t) {
  writeTarget = t;
  document.getElementById('writeTitle').textContent = t.name;
  document.getElementById('writeArea').value = day(viewDate).v[t.id] || '';
  document.getElementById('writeModal').classList.add('on');
  setTimeout(() => document.getElementById('writeArea').focus(), 100);
}
document.getElementById('btnSaveWrite').onclick = () => {
  const rec = day(viewDate), txt = document.getElementById('writeArea').value;
  if (txt.trim()) { rec.v[writeTarget.id] = txt; rec.t[writeTarget.id] = rec.t[writeTarget.id] || (viewDate === today() ? nowTime() : '—'); }
  else { delete rec.v[writeTarget.id]; delete rec.t[writeTarget.id]; }
  touch(viewDate); save(); document.getElementById('writeModal').classList.remove('on'); renderToday();
};
document.getElementById('btnCancelWrite').onclick = () => document.getElementById('writeModal').classList.remove('on');

/* date nav + day actions */
document.getElementById('prevDay').onclick = () => { viewDate = addDays(viewDate, -1); renderToday(); };
document.getElementById('nextDay').onclick = () => { viewDate = addDays(viewDate, 1); renderToday(); };
document.getElementById('dateChip').onclick = () => { viewDate = today(); renderToday(); };
document.getElementById('btnClearDay').onclick = () => {
  if (!confirm('Clear every mark on ' + pretty(viewDate) + '?')) return;
  P().days[viewDate] = { v: {}, t: {}, d: {}, note: '', rest: false, u: Date.now() };
  queueDay(viewDate); save(); renderToday(); toast('Day cleared');
};
document.getElementById('btnRest').onclick = () => {
  const rec = day(viewDate);
  rec.rest = !rec.rest;
  touch(viewDate); save(); renderToday();
  toast(rec.rest ? 'Marked as a rest day — protected, no penalty' : 'Rest day unmarked');
};

/* =====================================================================
   RENDER — History
   ===================================================================== */
function renderHistory() {
  const p = P(), g = document.getElementById('histGrid'); g.innerHTML = '';
  const eng = engine();
  const elapsed = Math.max(0, Math.round((parseISO(today()) - parseISO(p.start)) / 864e5));
  const n = Math.max(p.len, elapsed + 1);
  for (let i = 0; i < n && i < 400; i++) {
    const d = addDays(p.start, i), pct = pctOf(d), isToday = d === today(), future = parseISO(d) > parseISO(today());
    const st = eng.status[d];
    const c = document.createElement('button');
    c.className = 'cell' + (isToday ? ' today' : '') + (future ? ' future' : '') + (st ? ' st-' + st : '');
    const icon = st === 'earned' ? '✓' : st === 'lost' ? '✕' : st === 'frozen' ? '❄' : st === 'rest' ? '☾' : (p.days[d] ? pct + '%' : '·');
    c.innerHTML = `<div class="fill" style="height:${pct}%"></div><div class="dn">${String(i + 1).padStart(2, '0')}</div><div class="cp">${future ? '·' : icon}</div>`;
    c.onclick = () => { viewDate = d; switchView('today'); renderToday(); window.scrollTo(0, 0); };
    g.appendChild(c);
  }
  const keys = Object.keys(p.days).filter(k => earned(k) > 0 || (p.days[k].note || '').trim()).sort().reverse();
  const box = document.getElementById('allDays');
  box.innerHTML = keys.length ? '' : '<p class="tiny" style="margin:0">No records yet. Mark something on the Today page and it will show up here.</p>';
  keys.slice(0, 90).forEach(k => {
    const r = document.createElement('button'); r.className = 'row'; r.style.width = '100%';
    r.innerHTML = `<span class="lbl">${pretty(k)}<span class="sub" style="display:block">${eng.status[k] ? eng.status[k] : 'today'}</span></span><span class="mono" style="font-weight:600">${earned(k)}/${totalPoints()} · ${pctOf(k)}%</span>`;
    r.onclick = () => { viewDate = k; switchView('today'); renderToday(); window.scrollTo(0, 0); };
    box.appendChild(r);
  });
}

/* =====================================================================
   RENDER — Stats
   ===================================================================== */
function renderStats() {
  const p = P(), eng = engine();
  const keys = Object.keys(p.days).filter(k => earned(k) > 0).sort();
  const pcts = keys.map(pctOf);
  document.getElementById('stDay').textContent = eng.dayNum;
  document.getElementById('stAvg').textContent = (pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : 0) + '%';
  document.getElementById('stFreeze').textContent = eng.stock;
  document.getElementById('stStreak').textContent = streakOf(eng);
  const wk = [];
  for (let i = 6; i >= 0; i--) { wk.push(pctOf(addDays(today(), -i))); }
  const wkEarned = wk.filter(x => x >= 70).length;
  document.getElementById('weekSummary').textContent =
    `This week: ${wkEarned} of 7 days earned · ${eng.earnedN} earned in total · ${eng.penalty ? eng.penalty + ' lost' : 'none lost'} · best day ${pcts.length ? Math.max(...pcts) : 0}%`;

  const bars = document.getElementById('bars7'); bars.innerHTML = '';
  for (let i = 6; i >= 0; i--) {
    const d = addDays(today(), -i), pct = pctOf(d);
    const b = document.createElement('div');
    b.style.height = Math.max(3, pct) + '%';
    if (pct >= 70) b.style.background = 'var(--done)';
    b.innerHTML = `<i>${parseISO(d).toLocaleDateString(undefined, { weekday: 'short' }).slice(0, 2)}</i>`;
    b.title = pretty(d) + ' — ' + pct + '%';
    bars.appendChild(b);
  }
  const ml = document.getElementById('missList'); ml.innerHTML = '';
  if (!keys.length) { ml.innerHTML = '<p class="tiny" style="margin:0">Log a few days and the pattern will show here.</p>'; return; }
  const rows = p.tasks.map(t => {
    let got = 0, max = 0;
    keys.forEach(k => {
      const v = p.days[k].v[t.id]; max += taskPoints(t);
      if (t.type === 'slots') got += Array.isArray(v) ? Math.min(v.filter(Boolean).length, t.slots.length) : 0;
      else if (t.type === 'counter') got += (Number(v) >= Number(t.target || 1)) ? taskPoints(t) : 0;
      else if (t.type === 'text') got += (v && String(v).trim()) ? taskPoints(t) : 0;
      else got += v ? taskPoints(t) : 0;
    });
    return { name: t.name, rate: max ? got / max : 0 };
  }).sort((a, b) => a.rate - b.rate).slice(0, 6);
  rows.forEach(r => {
    const el = document.createElement('div'); el.className = 'row';
    el.innerHTML = `<span class="lbl">${esc(r.name)}</span>
      <span style="display:flex;align-items:center;gap:8px"><span class="missbar"><i style="width:${100 - Math.round(r.rate * 100)}%"></i></span>
      <span class="mono sub">${Math.round(r.rate * 100)}%</span></span>`;
    ml.appendChild(el);
  });
}

/* =====================================================================
   RENDER — Settings
   ===================================================================== */
function renderSettings() {
  const p = P();
  const pills = document.getElementById('profilePills'); pills.innerHTML = '';
  Object.entries(S.profiles).forEach(([id, pr]) => {
    const b = document.createElement('button'); b.className = 'pill' + (id === PID ? ' on' : '');
    b.textContent = pr.name + (pr.pin ? ' 🔒' : '');
    b.onclick = () => {
      if (id === PID) return;
      PID = S.active = id; save(); applyTheme();
      if (P().pin) { unlocked = false; showLock(); } else renderAll();
    };
    pills.appendChild(b);
  });
  document.getElementById('startDate').value = p.start;
  document.getElementById('lenDays').value = p.len;
  document.getElementById('lenTxt').textContent = p.len + ' days';
  document.getElementById('remMorning').value = p.rem.morning;
  document.getElementById('remEvening').value = p.rem.evening;
  document.getElementById('remEnding').value = p.rem.ending;

  /* sync / auth box */
  const ab = document.getElementById('authBox');
  if (!sbOK()) {
    ab.innerHTML = '';
    setDot('off', 'Sync server not connected yet');
    document.getElementById('syncUser').textContent = '';
  } else if (p.acct) {
    document.getElementById('syncUser').textContent = '@' + p.acct.username;
    ab.innerHTML = `<div class="btnrow"><button class="btn ghost" id="btnSyncNow">Sync now</button><button class="btn ghost" id="btnSignOut">Sign out</button></div>`;
    ab.querySelector('#btnSyncNow').onclick = () => { setDot('pending', 'Syncing…'); flush(); };
    ab.querySelector('#btnSignOut').onclick = () => { if (confirm('Sign out on this device? Your records stay here and on the server.')) signOut(); };
  } else {
    document.getElementById('syncUser').textContent = '';
    setDot('off', 'Not signed in');
    ab.innerHTML = `<div class="authform">
      <input type="text" id="authUser" placeholder="Username, e.g. zahid1" autocapitalize="none" autocomplete="username">
      <input type="password" id="authPin" inputmode="numeric" placeholder="Code (4–10 digits)" autocomplete="current-password">
      <div class="btnrow"><button class="btn accent" id="btnSignIn">Sign in</button><button class="btn ghost" id="btnSignUp">Create account</button></div>
    </div>`;
    ab.querySelector('#btnSignIn').onclick = () => signUpOrIn('in', ab.querySelector('#authUser').value, ab.querySelector('#authPin').value);
    ab.querySelector('#btnSignUp').onclick = () => signUpOrIn('up', ab.querySelector('#authUser').value, ab.querySelector('#authPin').value);
  }

  /* task editor */
  const te = document.getElementById('taskEditor'); te.innerHTML = '';
  p.tasks.forEach((t, idx) => {
    const el = document.createElement('div'); el.className = 'edit-task';
    el.innerHTML = `<div class="er">
        <input type="text" value="${esc(t.name)}" data-f="name">
        <select data-f="type">
          <option value="tick" ${t.type === 'tick' ? 'selected' : ''}>tick</option>
          <option value="counter" ${t.type === 'counter' ? 'selected' : ''}>counter</option>
          <option value="text" ${t.type === 'text' ? 'selected' : ''}>write</option>
          <option value="slots" ${t.type === 'slots' ? 'selected' : ''}>checklist</option>
        </select>
        <input type="number" min="1" value="${taskPoints(t)}" data-f="pts" ${t.type === 'slots' ? 'disabled' : ''} title="points">
      </div>
      ${t.type === 'counter' ? `<div class="er" style="margin-top:8px">
        <span class="tiny">target</span><input type="number" min="1" value="${t.target || 1}" data-f="target">
        <span class="tiny">step</span><input type="number" min="1" value="${t.step || 1}" data-f="step">
        <input type="text" value="${esc(t.unit || '')}" data-f="unit" placeholder="unit" style="max-width:90px">
      </div>` : ''}
      ${t.type === 'slots' ? `<div class="slotedit" data-slots>
        ${t.slots.map((s, i) => `<span class="se"><input type="text" value="${esc(s)}" data-si="${i}"><button data-sdel="${i}">×</button></span>`).join('')}
        <button class="minibtn" data-sadd>+ slot</button>
      </div>` : ''}
      <div class="er" style="margin-top:8px">
        <span class="tiny" style="flex:1">${t.type === 'slots' ? 'checklist · 1 point per slot' : t.type === 'counter' ? 'counter' : t.type === 'text' ? 'written entry' : 'single tick'}${t.info ? ' · has adhkar sheet' : ''}</span>
        <button class="minibtn" data-up>↑</button><button class="minibtn" data-down>↓</button>
        <button class="minibtn" data-del style="color:var(--miss)">Delete</button>
      </div>`;
    el.querySelectorAll('input[data-f],select[data-f]').forEach(inp => inp.onchange = () => {
      const f = inp.dataset.f;
      if (f === 'name') t.name = inp.value || t.name;
      if (f === 'pts') t.pts = Math.max(1, Number(inp.value) || 1);
      if (f === 'target') t.target = Math.max(1, Number(inp.value) || 1);
      if (f === 'step') t.step = Math.max(1, Number(inp.value) || 1);
      if (f === 'unit') t.unit = inp.value;
      if (f === 'type' && inp.value !== t.type) {
        t.type = inp.value;
        if (t.type === 'counter') { t.target = t.target || 100; t.step = t.step || 10; t.unit = t.unit || ''; }
        if (t.type === 'slots' && (!t.slots || !t.slots.length)) t.slots = ['Fajr', 'Zuhr', 'Asr', 'Maghrib', 'Isha'];
        if (t.type !== 'slots') t.pts = t.pts || 1;
      }
      queueState(); save(); renderSettings(); renderToday();
    });
    const sbox = el.querySelector('[data-slots]');
    if (sbox) {
      sbox.querySelectorAll('input[data-si]').forEach(inp => inp.onchange = () => {
        t.slots[+inp.dataset.si] = inp.value || t.slots[+inp.dataset.si];
        queueState(); save(); renderSettings(); renderToday();
      });
      sbox.querySelectorAll('[data-sdel]').forEach(b => b.onclick = () => {
        if (t.slots.length <= 1) { toast('A checklist needs at least one slot'); return; }
        t.slots.splice(+b.dataset.sdel, 1);
        queueState(); save(); renderSettings(); renderToday();
      });
      sbox.querySelector('[data-sadd]').onclick = () => {
        const n = prompt('Name for the new slot'); if (!n) return;
        t.slots.push(n); queueState(); save(); renderSettings(); renderToday();
      };
    }
    el.querySelector('[data-del]').onclick = () => { if (confirm('Delete "' + t.name + '"? Past records for it stay in the file but stop counting.')) { p.tasks.splice(idx, 1); queueState(); save(); renderSettings(); renderToday(); } };
    el.querySelector('[data-up]').onclick = () => { if (idx > 0) { p.tasks.splice(idx - 1, 0, p.tasks.splice(idx, 1)[0]); queueState(); save(); renderSettings(); renderToday(); } };
    el.querySelector('[data-down]').onclick = () => { if (idx < p.tasks.length - 1) { p.tasks.splice(idx + 1, 0, p.tasks.splice(idx, 1)[0]); queueState(); save(); renderSettings(); renderToday(); } };
    te.appendChild(el);
  });
}
document.getElementById('startDate').onchange = e => { P().start = e.target.value || today(); queueState(); save(); renderAll(); };
document.getElementById('lenDays').onchange = e => { P().len = Math.max(1, Math.min(365, Number(e.target.value) || 33)); queueState(); save(); renderAll(); };
document.getElementById('btnTheme').onclick = () => { P().theme = P().theme === 'dark' ? 'light' : 'dark'; queueState(); save(); applyTheme(); };
document.getElementById('btnLines').onclick = () => { P().lines = !P().lines; queueState(); save(); applyTheme(); };
['remMorning', 'remEvening', 'remEnding'].forEach(id => {
  document.getElementById(id).onchange = e => {
    const k = id === 'remMorning' ? 'morning' : id === 'remEvening' ? 'evening' : 'ending';
    P().rem[k] = e.target.value; queueState(); save();
  };
});
document.getElementById('btnNotify').onclick = enableNotifications;
document.getElementById('btnAddTask').onclick = () => {
  const name = prompt('What is the task called?'); if (!name) return;
  P().tasks.push({ id: uid(), name, type: 'tick', pts: 1 });
  queueState(); save(); renderSettings(); renderToday();
  toast('Added — change its type in the editor if you need a counter, checklist or writing row');
};
document.getElementById('btnResetTasks').onclick = () => { if (confirm('Restore the original 18 rows and 27 points?')) { P().tasks = defaultTasks(); queueState(); save(); renderAll(); toast('Original list restored'); } };
document.getElementById('btnNewProfile').onclick = () => {
  const n = prompt('Name for the new profile'); if (!n) return;
  const id = 'p' + Date.now(); S.profiles[id] = newProfile(n); PID = S.active = id; save(); applyTheme(); renderAll(); toast('Profile added');
};
document.getElementById('btnRenameProfile').onclick = () => { const n = prompt('New name', P().name); if (n) { P().name = n; queueState(); save(); renderSettings(); } };
document.getElementById('btnSetPin').onclick = () => {
  const n = prompt('Set a code (leave empty to remove it)', P().pin || '');
  if (n === null) return; P().pin = n.trim(); save(); renderSettings(); toast(P().pin ? 'Code set' : 'Code removed');
};
document.getElementById('btnDelProfile').onclick = () => {
  if (Object.keys(S.profiles).length < 2) return toast('This is your only profile');
  if (!confirm('Delete "' + P().name + '" and all of its records on this device?')) return;
  delete S.profiles[PID]; PID = S.active = Object.keys(S.profiles)[0]; save(); applyTheme(); renderAll();
};
document.getElementById('btnExport').onclick = () => {
  const blob = new Blob([JSON.stringify(S, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = '33-days-' + today() + '.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000); toast('Backup saved');
};
document.getElementById('btnImport').onclick = () => document.getElementById('fileInput').click();
document.getElementById('fileInput').onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    try {
      const data = JSON.parse(r.result);
      if (!data.profiles) throw 0;
      if (confirm('Replace what is on this device with the backup?')) {
        S = data; S.v = 2; S.opens = S.opens || 0;
        Object.values(S.profiles).forEach(fixProfile);
        PID = S.active && S.profiles[S.active] ? S.active : Object.keys(S.profiles)[0]; S.active = PID;
        save(); applyTheme(); renderAll(); toast('Backup restored');
      }
    } catch (err) { toast('That file is not a backup from this app'); }
  };
  r.readAsText(f); e.target.value = '';
};
document.getElementById('btnWipe').onclick = () => {
  if (!confirm('Erase every profile and every record on this device? (Anything synced stays on the server.)')) return;
  if (!confirm('This cannot be undone here. Erase now?')) return;
  const id = 'p' + Date.now(); S = { v: 2, profiles: { [id]: newProfile('Me') }, active: id, opens: 0 }; PID = id;
  save(); applyTheme(); renderAll(); toast('Everything erased on this device');
};

/* =====================================================================
   Share card
   ===================================================================== */
document.getElementById('btnShare').onclick = () => { drawCard(); document.getElementById('shareModal').classList.add('on'); };
document.getElementById('btnCloseShare').onclick = () => document.getElementById('shareModal').classList.remove('on');
document.getElementById('btnDownload').onclick = () => {
  const a = document.createElement('a'); a.href = document.getElementById('shareImg').src;
  a.download = 'day-' + viewDate + '.png'; a.click();
};
function drawCard() {
  const p = P(), rec = day(viewDate), eng = engine(), W = 1080, H = 1500;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  x.fillStyle = '#FBFAF6'; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#CBDAE8'; x.lineWidth = 2;
  for (let y = 170; y < H - 60; y += 46) { x.beginPath(); x.moveTo(60, y); x.lineTo(W - 60, y); x.stroke(); }
  x.strokeStyle = '#E4A0A0'; x.beginPath(); x.moveTo(120, 60); x.lineTo(120, H - 60); x.stroke();
  x.fillStyle = '#1B2A3A';
  x.font = '700 46px system-ui,sans-serif'; x.fillText('33 Days of Becoming Better', 150, 110);
  x.font = '500 30px ui-monospace,monospace'; x.fillStyle = '#63748A';
  x.fillText('Day ' + String(eng.dayNum).padStart(2, '0') + '/' + p.len + '   ·   ' + pretty(viewDate), 150, 155);
  let y = 230;
  x.font = '400 31px system-ui,sans-serif';
  p.tasks.forEach(t => {
    const v = rec.v[t.id]; let mark = '✕', col = '#B4443A', extra = '';
    if (t.type === 'slots') { const a = Array.isArray(v) ? v.filter(Boolean).length : 0; extra = ' ' + a + '/' + t.slots.length; if (a === t.slots.length) { mark = '✓'; col = '#2E7D4F'; } else if (a > 0) { mark = '~'; col = '#B8860B'; } }
    else if (t.type === 'counter') { const n = Number(v) || 0; extra = ' ' + n + '/' + t.target; if (n >= t.target) { mark = '✓'; col = '#2E7D4F'; } else if (n > 0) { mark = '~'; col = '#B8860B'; } }
    else if (t.type === 'text') { if (v && String(v).trim()) { mark = '✓'; col = '#2E7D4F'; } }
    else if (v) { mark = '✓'; col = '#2E7D4F'; }
    x.fillStyle = '#1B2A3A'; x.fillText(t.name, 150, y);
    x.fillStyle = '#9AA8B8'; x.font = '400 24px ui-monospace,monospace'; x.fillText(extra, 150 + x.measureText(t.name).width + 8, y);
    x.font = '400 31px system-ui,sans-serif';
    x.fillStyle = col; x.fillText(mark, W - 150, y);
    y += 46;
  });
  const tp = totalPoints(), e = earned(viewDate), pct = tp ? Math.round(e / tp * 100) : 0;
  y += 40;
  x.fillStyle = '#1B2A3A'; x.font = '700 84px system-ui,sans-serif'; x.fillText(pct + '%', 150, y + 40);
  x.font = '600 40px ui-monospace,monospace'; x.fillStyle = '#63748A'; x.fillText(e + ' / ' + tp, 150, y + 100);
  x.textAlign = 'right';
  x.fillStyle = '#1B2A3A'; x.font = '700 44px Caveat,cursive';
  x.fillText('"' + NOTES[S.opens % NOTES.length] + '"', W - 150, y + 20);
  x.fillStyle = '#2B5C8A'; x.fillText('Make me better', W - 150, y + 80);
  x.textAlign = 'left';
  document.getElementById('shareImg').src = c.toDataURL('image/png');
}

/* =====================================================================
   Nav
   ===================================================================== */
function switchView(v) {
  document.querySelectorAll('.view').forEach(s => s.classList.toggle('on', s.id === 'v-' + v));
  document.querySelectorAll('nav.tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  if (v === 'history') renderHistory();
  if (v === 'stats') renderStats();
  if (v === 'settings') renderSettings();
}
document.querySelectorAll('nav.tabs button').forEach(b => b.onclick = () => switchView(b.dataset.view));
document.querySelectorAll('.modal').forEach(m => m.onclick = e => { if (e.target === m) m.classList.remove('on'); });

function renderAll() { if (!unlocked) return; renderToday(); renderHistory(); renderStats(); renderSettings(); }
