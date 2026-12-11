'use strict';
/* CoachPilot AI · V0.7 (Supabase edition)
 * Coach and client app on Supabase Auth + Postgres with Row Level Security.
 * No client records live in this file. All data is loaded after sign-in and filtered by the database. */
(() => {
// Read the auth link type before supabase-js consumes the URL hash.
const hashParams = new URLSearchParams(location.hash.slice(1));
const linkType = hashParams.get('type') || new URLSearchParams(location.search).get('type') || '';
const linkError = hashParams.get('error_description') || new URLSearchParams(location.search).get('error_description') || '';
// Tokens from an invite / reset link, kept so the password can still be saved if the in-app browser drops storage.
const linkTokens = hashParams.get('access_token') && hashParams.get('refresh_token') ? { access_token: hashParams.get('access_token'), refresh_token: hashParams.get('refresh_token') } : null;
const C = window.COACHPILOT_CONFIG;
// Storage that survives in-app browsers (Messenger, Instagram) that block or drop localStorage.
const memory = new Map();
const safeStorage = {
  getItem: k => { try { const v = window.localStorage.getItem(k); if (v !== null) return v; } catch { /* blocked */ } return memory.has(k) ? memory.get(k) : null; },
  setItem: (k, v) => { memory.set(k, v); try { window.localStorage.setItem(k, v); } catch { /* blocked */ } },
  removeItem: k => { memory.delete(k); try { window.localStorage.removeItem(k); } catch { /* blocked */ } }
};
const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit', storage: safeStorage }
});
const inAppBrowser = /FBAN|FBAV|FB_IAB|Messenger|Instagram|Line\/|MicroMessenger/i.test(navigator.userAgent);

// ---------- Utilities ----------
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const textValue = (v, max = 250) => String(v ?? '').trim().slice(0, max);
const number = (n, f = 0) => (n === '' || n === null || n === undefined || !Number.isFinite(Number(n))) ? f : Number(n);
const round = n => Math.round(n * 100) / 100;
const oneRM = l => round(number(l.weightKg) * (1 + number(l.reps) / 30));
const titleCase = s => String(s || '').replace(/^./, c => c.toUpperCase());
const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' });
function manilaDate(d = new Date()) { const p = Object.fromEntries(dateFmt.formatToParts(d).map(x => [x.type, x.value])); return p.year + '-' + p.month + '-' + p.day; }
const shift = (v, n) => new Date(Date.parse(v + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const days = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 86400000);
const when = (d, t) => Date.parse(d + 'T' + (t || '00:00') + '+08:00');
const weekday = d => new Date(d + 'T12:00:00Z').getUTCDay();
const mondayOf = d => shift(d, -((weekday(d) + 6) % 7));
function timeText(t) { const [h, m] = String(t || '00:00').split(':'); return (Number(h) % 12 || 12) + (m === '00' ? '' : ':' + m) + (Number(h) < 12 ? ' AM' : ' PM'); }
function niceDate(d) { return new Intl.DateTimeFormat('en-PH', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(d + 'T00:00:00Z')); }
function safeURL(v) { try { const u = new URL(v); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } }
function friendly(error) {
  const m = String(error?.message || error || 'Something went wrong.');
  if (/row-level security|permission denied/i.test(m)) return 'You do not have access to that record.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'No connection. Check your internet and try again.';
  if (/JWT|session/i.test(m) && /expired|invalid/i.test(m)) return 'Your session expired. Sign in again.';
  if (/duplicate key.*email/i.test(m)) return 'That email is already used by another client in your workspace.';
  if (/duplicate key/i.test(m)) return 'That record already exists.';
  if (/Invalid login credentials/i.test(m)) return 'Wrong email or password.';
  return m;
}
async function q(promise) { const { data, error } = await promise; if (error) throw new Error(friendly(error)); return data; }

let toastTimer;
function notify(message, isError = false) {
  const t = $('toast'); t.textContent = message; t.className = isError ? 'err' : '';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.textContent = ''; }, isError ? 7000 : 4000);
}

// ---------- Constants (from V0.6) ----------
const services = ['Home Service', 'Online Coaching', 'Recovery Services'];
const home = services[0], online = services[1], recovery = services[2];
const tools = ['Dumbbells', 'Kettlebells', 'Bands', 'Bench', 'Mat', 'Chair', 'Barbell'];
const goals = ['Fat loss', 'Strength', 'Muscle tone', 'Longevity & pain-free movement'];
const levels = ['Beginner', 'Intermediate', 'Advanced', 'Long-term client (1+ year)'];
const statuses = ['booked', 'done', 'late-cancel', 'no-show', 'cancelled'];
const dayTypes = ['progression', 'recovery', 'deload', 'return'];
const patterns = ['Squat', 'Hinge', 'Push', 'Pull', 'Single leg', 'Carry', 'Core'];
const defaultHabits = ['Water intake', 'Protein every meal', 'Daily steps', 'Sleep 7+ hours', 'Workout', 'Recovery', 'Personal development'];

// ---------- State ----------
const S = { session: null, user: null, mode: 'loading', ws: null, me: null, lastSync: '' };
const D = { ai: null, clients: [], priv: {}, programs: [], sessions: [], logs: [], checkIns: [], ledger: [], exercises: [], habits: [], habitLogs: [], audit: [], hist: [], metrics: [], photos: [], weekly: [], messages: [], targets: [], food: [] };
let selected = '', habitWeek = mondayOf(manilaDate()), sessionFilter = { client: '', date: '' }, libraryFilter = { q: '', p: '' }, memberSearch = '';

// Adapters: database rows → the shapes the V0.6 coaching engine uses.
const mapClient = r => ({ ...r, clientId: r.id, daysPerWeek: r.days_per_week, sessionMinutes: r.session_minutes, trainingAgeMonths: r.training_age_months, startDate: r.start_date });
const mapSession = r => ({ ...r, sessionId: r.id, clientId: r.client_id, program: r.service, date: r.session_date, time: String(r.session_time).slice(0, 5), blockNumber: r.block_number, dayLabel: r.day_label, dayType: r.day_type, creditCharged: r.credit_charged });
const mapLog = r => ({ ...r, sessionId: r.session_id, clientId: r.client_id, setNo: r.set_no, weightKg: r.weight_kg, done: r.done });
const mapCheck = r => ({ ...r, sessionId: r.session_id, clientId: r.client_id, painNote: r.pain_note, timestamp: r.created_at });
const mapProgram = r => ({ ...r, clientId: r.client_id, blockNumber: r.block_number, startDate: r.start_date });
const mapExercise = r => ({ ...r, exercise: r.name, movementPattern: r.movement_pattern, equipment: (r.equipment || []).join(', '), tags: (r.tags || []).join(' '), videoURL: r.video_url });

const client = id => D.clients.find(c => c.clientId === id);
const session = id => D.sessions.find(s => s.sessionId === id);
const ordered = rows => rows.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
const serviceOf = row => row.program || home;
const limitationsOf = c => (D.priv[c?.clientId]?.limitations || '');
function credits(id, program = home) { return D.ledger.filter(r => r.client_id === id && r.service === program).reduce((t, r) => t + number(r.change), 0); }

// ---------- Data loading ----------
async function loadAll() {
  const since = shift(manilaDate(), -400);
  if (S.mode === 'coach') {
    const ws = S.ws.id;
    const [clients, programs, sessions, logs, checks, ledger, exercises, habits, habitLogs] = await Promise.all([
      q(sb.from('coachpilot_clients').select('*').eq('workspace_id', ws).order('name')),
      q(sb.from('coachpilot_programs').select('*').eq('workspace_id', ws).order('block_number')),
      q(sb.from('coachpilot_sessions').select('*').eq('workspace_id', ws).gte('session_date', since).order('session_date')),
      q(sb.from('coachpilot_workout_logs').select('*').eq('workspace_id', ws).gte('logged_at', since).limit(10000)),
      q(sb.from('coachpilot_check_ins').select('*').eq('workspace_id', ws).gte('created_at', since).order('created_at')),
      q(sb.from('coachpilot_credit_ledger').select('*').eq('workspace_id', ws).order('created_at')),
      q(sb.from('coachpilot_exercises').select('*').order('name')),
      q(sb.from('coachpilot_habits').select('*').eq('workspace_id', ws).order('sort')),
      q(sb.from('coachpilot_habit_logs').select('*').eq('workspace_id', ws).gte('log_date', shift(manilaDate(), -120)))
    ]);
    Object.assign(D, { clients: clients.map(mapClient), programs: programs.map(mapProgram), sessions: sessions.map(mapSession), logs: logs.map(mapLog),
      checkIns: checks.map(mapCheck), ledger, exercises: exercises.map(mapExercise), habits, habitLogs });
    await loadTracking('workspace_id', ws);
    await loadAISettings();
  } else if (S.mode === 'client') {
    const id = S.me.id;
    const [clients, programs, sessions, logs, checks, ledger, exercises, habits, habitLogs] = await Promise.all([
      q(sb.from('coachpilot_clients').select('*').eq('id', id)),
      q(sb.from('coachpilot_programs').select('*').eq('client_id', id).order('block_number')),
      q(sb.from('coachpilot_sessions').select('*').eq('client_id', id).gte('session_date', since).order('session_date')),
      q(sb.from('coachpilot_workout_logs').select('*').eq('client_id', id).limit(5000)),
      q(sb.from('coachpilot_check_ins').select('*').eq('client_id', id).order('created_at')),
      q(sb.from('coachpilot_credit_ledger').select('*').eq('client_id', id)),
      q(sb.from('coachpilot_exercises').select('*').order('name')),
      q(sb.from('coachpilot_habits').select('*').eq('client_id', id).eq('active', true).order('sort')),
      q(sb.from('coachpilot_habit_logs').select('*').eq('client_id', id).gte('log_date', shift(manilaDate(), -120)))
    ]);
    if (!clients.length) throw new Error('Your access was changed by your coach. Sign in again or contact your coach.');
    Object.assign(D, { clients: clients.map(mapClient), programs: programs.map(mapProgram), sessions: sessions.map(mapSession), logs: logs.map(mapLog),
      checkIns: checks.map(mapCheck), ledger, exercises: exercises.map(mapExercise), habits, habitLogs });
    S.me = clients[0]; selected = id;
    await loadTracking('client_id', id);
  }
  S.lastSync = new Date().toISOString();
}
async function loadTracking(col, val) {
  const since = shift(manilaDate(), -400);
  const [hist, metrics, photos, weekly, messages, targets, food] = await Promise.all([
    q(sb.from('coachpilot_historical_lifts').select('*').eq(col, val).order('lift_date').limit(5000)),
    q(sb.from('coachpilot_body_metrics').select('*').eq(col, val).order('measured_on')),
    q(sb.from('coachpilot_progress_photos').select('*').eq(col, val).order('taken_on')),
    q(sb.from('coachpilot_weekly_checkins').select('*').eq(col, val).gte('week_start', since).order('week_start')),
    q(sb.from('coachpilot_messages').select('*').eq(col, val).order('created_at', { ascending: false }).limit(1000)),
    q(sb.from('coachpilot_nutrition_targets').select('*').eq(col, val)),
    q(sb.from('coachpilot_nutrition_logs').select('*').eq(col, val).gte('log_date', shift(manilaDate(), -60)))
  ]);
  Object.assign(D, { hist, metrics, photos, weekly, messages, targets, food });
}
async function loadPrivate(id) {
  const rows = await q(sb.from('coachpilot_client_private').select('*').eq('client_id', id));
  D.priv[id] = rows[0] || {};
  return D.priv[id];
}
async function refresh(quiet = true) {
  try { await loadAll(); render(); if (!quiet) notify('Synced.'); }
  catch (e) { notify(friendly(e), true); }
}
// Keep devices in sync: refresh when the app comes back to the foreground and every 60 seconds.
const busy = () => $('dialog').open || (document.activeElement && document.activeElement.matches('input,textarea,select'));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.user && S.mode !== 'none' && !busy()) refresh(); });
setInterval(() => { if (document.visibilityState === 'visible' && S.user && (S.mode === 'coach' || S.mode === 'client') && !busy() && !openedWorkoutActive()) refresh(); }, 60000);

// ---------- Exercise engine (ported from V0.6) ----------
function equipmentList(c) {
  const aliases = { db: 'Dumbbells', dumbbell: 'Dumbbells', kb: 'Kettlebells', kettlebell: 'Kettlebells', band: 'Bands', 'resistance band': 'Bands' };
  const raw = Array.isArray(c.equipment) ? c.equipment : String(c.equipment || '').split(',');
  return raw.map(s => String(s).trim()).filter(Boolean).map(s => aliases[s.toLowerCase()] || tools.find(t => t.toLowerCase() === s.toLowerCase()) || s);
}
function alternatives(c, pattern) {
  const available = equipmentList(c);
  const notes = limitationsOf(c).toLowerCase();
  return D.exercises.filter(e => {
    if (String(e.movementPattern).toLowerCase() !== pattern.toLowerCase()) return false;
    const required = equipmentList(e).filter(t => !['bodyweight', 'none'].includes(t.toLowerCase()));
    if (!required.every(t => available.includes(t))) return false;
    const tags = (e.tags || '').split(' ');
    if (/knee/.test(notes) && !tags.includes('knee')) return false;
    if (/back/.test(notes) && !tags.includes('back')) return false;
    const remaining = notes.replace(/(?:low |lower )?back(?: pain)?|knee(?: pain)?|menopause|none|n\/a|[,.;\s]/g, '');
    return !remaining || e.gentle === true;
  });
}
const blocks = id => D.programs.filter(p => p.clientId === id).sort((a, b) => a.blockNumber - b.blockNumber);
const definition = b => b?.plan || null;
function planFor(s) { const b = blocks(s.clientId).find(x => Number(x.blockNumber) === Number(s.blockNumber)); return definition(b)?.days?.find(d => d.label === s.dayLabel); }
function repsFor(c) { if (c.goal === 'Strength') return [5, 8]; if (c.goal === 'Muscle tone') return [8, 12]; return [10, 15]; }
function selectedExercise(e, c) {
  const [repMin, repMax] = repsFor(c);
  const timed = /hold|plank|brace|carry|squeeze|quad set|contraction/.test(e.exercise.toLowerCase());
  const loaded = /Dumbbells|Kettlebells|Barbell/i.test(e.equipment);
  return { exercise: e.exercise, movementPattern: e.movementPattern, equipment: e.equipment, regression: e.regression, progression: e.progression,
    videoURL: e.videoURL || '', instructions: e.instructions || '', loaded, timed, sets: c.level === 'Beginner' ? 2 : c.goal === 'Strength' ? 4 : 3,
    repMin: timed ? 20 : repMin, repMax: timed ? 35 : repMax, rest: c.goal === 'Strength' ? 105 : 60,
    tempo: timed ? 'Breathe steadily' : /shallow/i.test(e.exercise) ? 'Keep the range shallow and comfortable. Use a stable support.' : 'Lower in 2 seconds, pause, then return with control',
    targetWeight: null, targetRpe: c.level === 'Beginner' ? 6 : 7 };
}
function lastWorking(id, exercise, before) {
  const list = ordered(D.sessions.filter(s => s.clientId === id && s.status === 'done' && when(s.date, s.time) < before)).reverse();
  for (const s of list) { const sets = D.logs.filter(l => l.sessionId === s.sessionId && l.exercise === exercise && l.done === true); if (sets.length) return { session: s, sets }; }
  return null;
}
const models = ['Block', 'Daily undulating', 'Conjugate-style'];
const advancedLevel = c => ['Advanced', levels[3]].includes(c.level) || number(c.trainingAgeMonths) >= 12;
const methods = ['Coach-selected', 'Superset', 'Tri-set', 'Giant set', 'Cluster sets', 'Rest-pause', 'Drop set', 'Tempo eccentric', 'Isometric hold', 'Contrast pair', 'EMOM', 'AMRAP', 'Density block', 'Unilateral / anti-rotation', 'Loaded carries'];
const methodNotes = {
  'Superset': 'A1/A2: complete both movements, then rest.', 'Tri-set': 'A1–A3: complete all three movements, then rest.', 'Giant set': 'A1–A4: complete all four movements, then rest.',
  'Cluster sets': 'Split the reps in each set into pairs. Pause 15 seconds between pairs, then take the listed rest after the set.',
  'Rest-pause': 'Last set: rest 20 seconds, then add up to 2 controlled reps if you have at least 2 reps in reserve.',
  'Drop set': 'Last set: reduce load by about 20% and perform up to 5 controlled reps with at least 2 reps in reserve.',
  'Tempo eccentric': 'Use the 3-1-1 tempo cue for each rep.', 'Isometric hold': 'Pause for 3 seconds in a stable, comfortable position on each rep.',
  'Contrast pair': 'A1 strength then A2 low-impact speed work. Reset fully before each round.',
  'EMOM': 'On the minute for 4 minutes, do up to 5 controlled reps. Rest for the remainder.',
  'AMRAP': 'Complete as many quality rounds as possible in 4 minutes. Stop each effort with 2 reps in reserve.',
  'Density block': 'Repeat clean sets for 4 minutes. Take at least 30 seconds of rest between efforts.',
  'Unilateral / anti-rotation': 'Work one side at a time and resist trunk rotation. Match reps on both sides.', 'Loaded carries': 'Hold or carry the load as prescribed with a steady posture.'
};
function e1rmFor(c, e, before) {
  const logs = D.logs.filter(l => l.clientId === c.clientId && l.exercise === e.exercise && l.done && number(l.reps) <= 15 && session(l.sessionId)?.date < before).map(oneRM);
  const past = histFor(c.clientId, e.exercise).filter(h => number(h.reps) > 0 && number(h.reps) <= 15 && h.lift_date < before).map(h => oneRM({ weightKg: h.weight_kg, reps: h.reps }));
  return Math.max(0, ...logs, ...past);
}
function advancedDay(day, c, numberInBlock, index, model, requestedMethod) {
  const phase = (numberInBlock - 1) % 3;
  const goal = ['Strength accumulation', 'Strength intensification', 'Strength realization'][phase];
  const type = model === 'Daily undulating' ? ['Heavy', 'Moderate', 'Power'][index % 3] : model === 'Conjugate-style' ? (index % 2 ? 'Speed and assistance' : 'Main lift and assistance') : goal;
  const preferred = requestedMethod && requestedMethod !== 'Coach-selected' ? requestedMethod :
    type === 'Heavy' || phase === 1 && model === 'Block' ? 'Cluster sets' : type === 'Power' || type === 'Speed and assistance' ? 'Tempo eccentric' : 'Superset';
  const restricted = Boolean(limitationsOf(c).trim().replace(/^(none|n\/a)$/i, ''));
  let method = restricted && ['Contrast pair', 'Rest-pause', 'Drop set', 'AMRAP'].includes(preferred) ? 'Tempo eccentric' : preferred;
  const x = day.exercises;
  if ((method === 'Drop set' || method === 'Rest-pause') && !x.some(e => e.loaded)) method = 'Tempo eccentric';
  const firstMain = x.findIndex(e => e.loaded && !e.timed);
  if (firstMain > 0) x.unshift(...x.splice(firstMain, 1));
  const moderate = type === 'Moderate' || phase === 0 && model === 'Block';
  const power = type === 'Power' || type === 'Speed and assistance';
  const percent = power ? .55 : moderate ? .67 : phase === 2 ? .82 : .76;
  const mainCount = power ? 2 : 1;
  const groupSize = { 'Superset': 2, 'Tri-set': 3, 'Giant set': 4 }[method] || 0;
  if (groupSize > x.length) method = x.length >= 2 ? 'Superset' : 'Tempo eccentric';
  if (method === 'Contrast pair') {
    const speed = alternatives(c, 'Pull').find(e => e.exercise === 'Band pull-apart');
    const jump = !restricted && x[0]?.movementPattern === 'Squat' ? { movementPattern: 'Squat', exercise: 'Low jump with a quiet landing', equipment: '', regression: 'Quick calf raise', progression: 'Low repeated jumps' } : null;
    const powerMove = jump || speed;
    if (x[0]?.loaded && powerMove) x.splice(1, 0, { ...selectedExercise(powerMove, c), speed: true, targetRpe: 6 }); else method = 'Tempo eccentric';
  } else if (power) {
    const speed = alternatives(c, 'Pull').find(e => e.exercise === 'Band pull-apart');
    if (speed && x.length && !x.some(e => e.exercise === speed.exercise)) x.splice(Math.min(1, x.length), 0, { ...selectedExercise(speed, c), speed: true });
  }
  const size = { 'Superset': 2, 'Tri-set': 3, 'Giant set': 4, 'Contrast pair': 2 }[method] || 0;
  day.label = 'Day ' + (index + 1); day.focus = type; day.method = method; day.methodNote = methodNotes[method] || '';
  day.exercises = x.map((e, i) => {
    const main = i < mainCount && e.loaded && !e.timed && !e.speed;
    const grouped = size && i < size;
    const techniqueTarget = method === 'Tempo eccentric' || /tempo/i.test(e.exercise);
    const finisher = ['EMOM', 'AMRAP', 'Density block'].includes(method) && i === x.length - 1;
    const featured = (['Cluster sets', 'Drop set', 'Rest-pause', 'Isometric hold'].includes(method) && i === 0) || (method === 'Loaded carries' && e.movementPattern === 'Carry') ||
      (method === 'Unilateral / anti-rotation' && ['Single leg', 'Core'].includes(e.movementPattern));
    return { ...e, sets: grouped ? 3 : main ? 4 : finisher ? 4 : 3,
      repMin: e.speed || finisher ? 5 : main ? power ? 3 : moderate ? 6 : phase === 2 ? 3 : 4 : e.repMin,
      repMax: e.speed || finisher ? 5 : main ? power ? 5 : moderate ? 9 : phase === 2 ? 5 : 7 : e.repMax,
      rest: grouped && i < size - 1 ? 0 : finisher && method === 'EMOM' ? 60 : main ? 120 : 75,
      tempo: e.speed || (main && power && !restricted) ? 'Lift briskly under control. Reset after each rep.' : techniqueTarget && !e.timed ? '3-1-1: lower 3 sec, pause 1 sec, lift 1 sec' : e.tempo,
      targetRpe: main && !power ? 8 : power || e.speed ? 6 : 7, rir: main && !power ? 2 : power || e.speed ? 4 : 3,
      percent: main ? percent : null, group: grouped ? 'A' + (i + 1) : '', method: featured || grouped || finisher ? method : '' };
  });
  return day;
}
function buildProgram(c, startDate, weeks, model, method) {
  const previous = blocks(c.clientId).at(-1);
  const blockNumber = number(previous?.blockNumber) + 1;
  const advanced = advancedLevel(c);
  model = model || definition(previous)?.model || 'Daily undulating';
  method = method || definition(previous)?.requestedMethod || 'Coach-selected';
  const count = number(c.daysPerWeek, 3), minutes = number(c.sessionMinutes, 60);
  const perDay = Math.max(1, Math.min(7, Math.floor((minutes - 7) / (advanced ? 9 : c.goal === 'Strength' ? 9 : 7))));
  const rotations = [['Squat', 'Push', 'Hinge', 'Pull', 'Core', 'Carry', 'Single leg'], ['Hinge', 'Pull', 'Single leg', 'Push', 'Carry', 'Core', 'Squat'], ['Single leg', 'Push', 'Squat', 'Pull', 'Core', 'Carry', 'Hinge']];
  const phase = ['Strength accumulation', 'Strength intensification', 'Strength realization'][(blockNumber - 1) % 3];
  const summary = model === 'Block' ? phase + ': build volume, intensity or performance across successive blocks.' : model === 'Daily undulating' ? 'Alternate heavy, moderate and power days.' : 'Rotate main lift variations and alternate strength and speed emphasis.';
  const plan = { minutes, model: advanced ? model : 'Foundation', requestedMethod: advanced ? method : '', blockGoal: advanced ? summary : 'Build movement skill and repeatable training volume.',
    days: Array.from({ length: count }, (_, i) => {
      const sequence = rotations[i % rotations.length];
      const exercises = sequence.map(pattern => {
        const ranked = alternatives(c, pattern).slice().sort((a, b) => Number(Boolean(b.equipment)) - Number(Boolean(a.equipment)));
        if (!ranked.length) return null;
        const offset = advanced ? i + blockNumber - 1 : i;
        const ex = selectedExercise(ranked[offset % ranked.length], c);
        const history = lastWorking(c.clientId, ex.exercise, when(startDate, '00:00'));
        if (history && ex.loaded) ex.targetWeight = Math.max(...history.sets.map(l => number(l.weightKg)));
        else if (ex.loaded) { const past = histFor(c.clientId, ex.exercise).sort((x, y) => y.lift_date.localeCompare(x.lift_date))[0]; if (past) { ex.targetWeight = number(past.weight_kg); ex.fromHistory = past.lift_date; } }
        return ex;
      }).filter(Boolean).slice(0, perDay);
      const day = { label: 'Day ' + (i + 1), warmup: '3–5 min easy walking and light practice of the first two movements.', cooldown: '2–4 min easy walking, relaxed breathing and gentle comfortable movement.', exercises };
      if (!advanced) return day;
      const prepared = advancedDay(day, c, blockNumber, i, model, method);
      for (const e of prepared.exercises) if (e.percent && !e.timed) { e.estimated1RM = e1rmFor(c, e, startDate); if (e.estimated1RM > 0) e.targetWeight = round(e.estimated1RM * e.percent); }
      return prepared;
    }) };
  return { client_id: c.clientId, workspace_id: S.ws.id, block_number: blockNumber, start_date: startDate, weeks, status: 'draft', plan };
}
function blockAt(id, date) { return blocks(id).find(p => date >= p.startDate && date < shift(p.startDate, number(p.weeks) * 7)); }
const checkInFor = s => D.checkIns.filter(c => c.sessionId === s.sessionId).at(-1);
function latestCheck(s) { return checkInFor(s) || D.checkIns.filter(c => c.clientId === s.clientId && Date.parse(c.timestamp) <= when(s.date, s.time)).sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0]; }
function lastCompleted(s) { return ordered(D.sessions.filter(r => r.clientId === s.clientId && r.status === 'done' && r.sessionId !== s.sessionId && serviceOf(r) !== recovery && when(r.date, r.time) < when(s.date, s.time))); }
function oftenStalled(history, exercise) {
  if (history.length < 3) return false;
  const pts = history.map(s => { const logs = D.logs.filter(l => l.sessionId === s.sessionId && l.exercise === exercise && l.done); return logs.length ? Math.max(...logs.map(l => oneRM(l) || number(l.reps))) : null; });
  const x = pts.filter(v => v !== null).slice(-3);
  return x.length === 3 && x[2] <= x[1] && x[1] <= x[0];
}
function workout(s, day = planFor(s)) {
  if (!day || serviceOf(s) === recovery) return null;
  const history = lastCompleted(s), check = latestCheck(s), missing = !checkInFor(s);
  const score = check ? (number(check.sleep) + number(check.energy) + 6 - number(check.soreness)) / 3 : null;
  const soreness = number(check?.soreness), pain = textValue(check?.painNote);
  let type = 'progression', reason = 'Continue building with controlled reps and good technique.';
  if (pain || soreness >= 4 || (score !== null && score <= 2.5)) {
    type = 'recovery'; reason = pain ? 'Pain reported. Review which movements should be regressed or skipped.' : 'Readiness ' + round(score) + '/5 and soreness ' + soreness + '/5. Reduce the training demand.';
  } else if (number(s.week, 1) % 4 === 0 || day.exercises.filter(e => e.loaded).slice(0, 4).some(e => oftenStalled(history, e.exercise))) {
    type = 'deload'; reason = number(s.week, 1) % 4 === 0 ? 'Scheduled week ' + s.week + ' deload.' : 'Two consecutive exposures stalled on a main lift.';
  } else if (history.length && days(s.date, history.at(-1).date) >= 14) {
    type = 'return'; reason = days(s.date, history.at(-1).date) + ' days since the last completed session. Rebuild at 87.5% of working load.';
  }
  if (s.dayType && dayTypes.includes(s.dayType)) { type = s.dayType; reason = 'Coach override. ' + (s.notes || 'Follow the coach’s instructions.'); }
  const loadStep = Math.max(1, Math.min(2.5, number(S.ws?.load_step, 2.5)));
  const exercises = day.exercises.map(e => {
    const hr = lastWorking(s.clientId, e.exercise, when(s.date, s.time)), logs = hr?.sets || [];
    const prior = logs.length ? Math.max(...logs.map(l => number(l.weightKg))) : null;
    const reps = logs.length ? Math.min(...logs.map(l => number(l.reps))) : e.repMin;
    const expected = hr ? planFor(hr.session)?.exercises.find(x => x.exercise === e.exercise) : null;
    const achieved = logs.length >= Math.max(1, number(expected?.sets, e.sets)) && logs.every(l => number(l.reps) >= e.repMin && l.rpe !== null && number(l.rpe) <= 8 && number(l.rpe) > 0);
    const allow = achieved && (score === null || score >= 3);
    let target = e.loaded ? (prior > 0 ? prior : e.targetWeight ?? null) : null, targetReps = e.repMin, sets = e.sets;
    if (type === 'progression' && logs.length) {
      targetReps = Math.min(e.repMax, Math.max(e.repMin, reps));
      if (allow) {
        if (e.loaded && target > 0 && targetReps >= e.repMax) { target = round(target + loadStep); targetReps = e.repMin; }
        else targetReps = Math.min(e.repMax, targetReps + (e.timed ? 5 : e.loaded ? 1 : 2));
      }
    }
    if (e.percent && e.estimated1RM > 0 && type === 'progression') {
      const wk = (Math.max(1, number(s.week, 1)) - 1) % 4, planned = round(e.estimated1RM * (e.percent + .015 * wk));
      target = prior > 0 ? (allow ? Math.min(target, Math.max(prior, planned)) : prior) : planned;
    }
    if (type === 'recovery') sets = Math.max(1, sets - 1);
    if (type === 'deload') { sets = Math.max(1, Math.round(sets * .6)); if (target > 0) target = round(target * .9); }
    if (type === 'return' && target > 0) target = round(target * .875);
    if (type === 'recovery' && pain) {
      const c = client(s.clientId), valid = alternatives(c, e.movementPattern);
      const affected = /knee|hip|ankle|leg/.test(pain.toLowerCase()) ? ['Squat', 'Hinge', 'Single leg', 'Carry'].includes(e.movementPattern) : /shoulder|arm|wrist|elbow/.test(pain.toLowerCase()) ? ['Push', 'Pull', 'Carry'].includes(e.movementPattern) : true;
      if (affected) {
        const easier = valid.find(a => a.exercise === e.regression) || valid.find(a => a.gentle && a.exercise !== e.exercise);
        if (!easier) return { ...e, sets: 0, targetReps, targetWeight: null, skip: true };
        const ez = selectedExercise(easier, c); return { ...ez, sets, targetReps: ez.repMin, targetWeight: null };
      }
    }
    return { ...e, sets, targetReps, targetWeight: target };
  });
  return { ...day, dayType: type, reason, missing, exercises: type === 'progression' ? exercises : exercises.map(e => ({ ...e, method: '', group: '' })),
    methodNote: type === 'progression' ? day.methodNote : '', warmup: day.warmup + (type === 'recovery' ? ' Add gentle active mobility in a comfortable range.' : '') };
}
function loadText(e) { return e.targetWeight == null || e.targetWeight === '' ? 'RPE ' + e.targetRpe + (e.rir ? ' / ' + e.rir + ' RIR' : '') : e.targetWeight + ' kg' + (/Dumbbells/i.test(e.equipment) ? ' per DB' : ''); }
function prescription(e) {
  if (e.skip) return 'Hold this exercise for coach review';
  const reps = e.targetReps ?? (e.repMin === e.repMax ? e.repMin : e.repMin + '–' + e.repMax);
  return e.sets + ' × ' + reps + (e.timed ? ' sec' : ' reps') + ' @ ' + loadText(e) + (e.percent ? ' · ' + Math.round(e.percent * 100) + '% e1RM base' : '');
}
function libInfo(e) { return D.exercises.find(x => x.exercise === e.exercise) || {}; }
function demo(e) {
  const url = safeURL(e.videoURL) || safeURL(D.exercises.find(x => x.exercise === e.exercise)?.videoURL);
  return url ? ' · <a href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">Demo video ↗</a>' : '';
}

// ---------- UI helpers ----------
function options(items, current) { return items.map(it => { const [v, l] = Array.isArray(it) ? it : [it, it]; return '<option value="' + esc(v) + '"' + (String(v) === String(current ?? '') ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join(''); }
const field = (label, name, value = '', type = 'text', attrs = '') => '<label>' + esc(label) + '<input name="' + name + '" type="' + type + '" value="' + esc(value) + '" ' + attrs + '></label>';
const select = (label, name, items, current) => '<label>' + esc(label) + '<select name="' + name + '">' + options(items, current) + '</select></label>';
const area = (label, name, value = '', max = 1000) => '<label>' + esc(label) + '<textarea name="' + name + '" maxlength="' + max + '">' + esc(value) + '</textarea></label>';
const button = (label, action, id = '', cls = '') => '<button type="button" class="' + cls + '" data-action="' + action + '" data-id="' + esc(id) + '">' + esc(label) + '</button>';
const head = (title, sub, actions = '') => '<div class="row spread" style="margin-bottom:16px"><div><h1>' + esc(title) + '</h1>' + (sub ? '<p class="muted">' + esc(sub) + '</p>' : '') + '</div>' + actions + '</div>';
const empty = m => '<p class="notice">' + esc(m) + '</p>';
const go = hash => { location.hash = hash; };

function modal(title, content, onSave, label = 'Save') {
  const d = $('dialog'); if (d.open) d.close();
  d.innerHTML = '<form novalidate><h2 id="dialogTitle">' + esc(title) + '</h2>' + content + '<div class="row" style="margin-top:12px"><button type="button" data-close>Close</button>' +
    (onSave ? '<button class="primary" type="submit">' + esc(label) + '</button>' : '') + '</div></form>';
  d.querySelector('[data-close]').onclick = () => d.close();
  d.querySelector('form').onsubmit = async e => {
    e.preventDefault(); if (!onSave) return;
    const form = e.currentTarget;
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Saving…';
    try { await onSave(new FormData(form)); d.close(); render(); }
    catch (err) { notify(friendly(err), true); }
    finally { btn.disabled = false; btn.textContent = label; }
  };
  d.showModal();
  return d;
}
function confirmBox(message, okLabel = 'Continue', danger = false) {
  return new Promise(resolve => {
    const d = $('dialog'); if (d.open) d.close();
    d.innerHTML = '<form method="dialog"><h2 id="dialogTitle">Please confirm</h2><p>' + esc(message) + '</p><div class="row"><button value="no">Cancel</button><button value="yes" class="' + (danger ? 'danger' : 'primary') + '">' + esc(okLabel) + '</button></div></form>';
    d.onclose = () => { d.onclose = null; resolve(d.returnValue === 'yes'); };
    d.returnValue = ''; d.showModal();
  });
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); notify('Copied. Paste it in Messenger, Viber or SMS.'); return; } catch { /* fall back */ }
  modal('Copy message', '<label>Select and copy<textarea readonly style="min-height:160px">' + esc(text) + '</textarea></label>', null);
  $('dialog').querySelector('textarea').select();
}
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }

// ---------- Auth screens ----------
function authView(mode = 'signin') {
  $('header').hidden = true;
  const tabs = '<div class="tabs2"><button type="button" data-auth="signin" aria-pressed="' + (mode === 'signin') + '">Sign in</button><button type="button" data-auth="signup" aria-pressed="' + (mode === 'signup') + '">New coach</button></div>';
  const forms = {
    signin: '<form id="authForm" data-mode="signin" class="card">' + field('Email', 'email', '', 'email', 'required autocomplete="email"') + field('Password', 'password', '', 'password', 'required autocomplete="current-password" minlength="8"') +
      '<button class="primary" style="width:100%">Sign in</button><p style="margin-top:10px"><button type="button" class="linkish" data-auth="forgot" style="border:0;background:none;padding:0;color:#08703d">Forgot password?</button></p></form>',
    signup: '<form id="authForm" data-mode="signup" class="card"><p class="muted">For coaches. Clients get a private invite link from their coach.</p>' + field('Your name', 'name', '', 'text', 'required maxlength="120" autocomplete="name"') +
      field('Email', 'email', '', 'email', 'required autocomplete="email"') + field('Password (8+ characters)', 'password', '', 'password', 'required minlength="8" autocomplete="new-password"') + '<button class="primary" style="width:100%">Create coach account</button></form>',
    forgot: '<form id="authForm" data-mode="forgot" class="card"><p><b>Clients:</b> ask your coach to set a new password for you.</p><p><b>Coaches:</b> enter your email and we’ll send a reset link.</p>' + field('Email', 'email', '', 'email', 'required autocomplete="email"') + '<button class="primary" style="width:100%">Send reset link</button><p style="margin-top:10px"><button type="button" data-auth="signin">Back to sign in</button></p></form>',
    setpw: '<form id="authForm" data-mode="setpw" class="card"><p>' + (linkType === 'invite' ? 'Welcome! Create a password so you can sign in on any device.' : 'Set your new password.') + '</p>' +
      field('New password (8+ characters)', 'password', '', 'password', 'required minlength="8" autocomplete="new-password"') + field('Repeat password', 'password2', '', 'password', 'required minlength="8" autocomplete="new-password"') + '<button class="primary" style="width:100%">Save password</button>' +
      (linkType === 'magiclink' ? '<p style="margin-top:10px"><button type="button" data-action="skipPassword" style="width:100%">Skip for now</button></p>' : '') + '</form>'
  };
  const iab = inAppBrowser ? '<p class="notice"><b>Tip:</b> you opened this inside Messenger/Facebook. For easy sign-in later, tap <b>•••</b> → <b>Open in browser</b> (Safari or Chrome), then add it to your Home Screen.</p>' : '';
  $('app').innerHTML = iab + '<div class="auth"><div class="hero"><h1>CoachPilot</h1><p>Your coach, your plan, your progress. In one place.</p></div>' + (mode === 'setpw' ? '' : tabs) + forms[mode] + '<p class="muted" style="text-align:center"><small>Private beta · V' + esc(C.appVersion) + '</small></p></div>';
}
document.addEventListener('submit', async e => {
  const f = e.target; if (f.id !== 'authForm') return;
  e.preventDefault(); if (!f.checkValidity()) { f.reportValidity(); return; }
  const v = Object.fromEntries(new FormData(f)), btn = f.querySelector('button.primary'); btn.disabled = true;
  const redirect = location.origin + location.pathname;
  try {
    if (f.dataset.mode === 'signin') { await q(sb.auth.signInWithPassword({ email: v.email.trim(), password: v.password })); }
    else if (f.dataset.mode === 'signup') {
      const data = await q(sb.auth.signUp({ email: v.email.trim(), password: v.password, options: { data: { full_name: textValue(v.name, 120) }, emailRedirectTo: redirect } }));
      if (!data.session) { $('app').innerHTML = '<div class="auth"><div class="card"><h2>Check your email</h2><p>We sent a confirmation link to ' + esc(v.email) + '. Open it on this device to finish creating your account.</p></div></div>'; }
    } else if (f.dataset.mode === 'forgot') {
      await q(sb.auth.resetPasswordForEmail(v.email.trim(), { redirectTo: redirect }));
      notify('If that email has an account, a reset link is on its way.'); authView('signin');
    } else if (f.dataset.mode === 'setpw') {
      if (v.password !== v.password2) throw new Error('The passwords do not match.');
      let { data: cur } = await sb.auth.getSession();
      if (!cur.session && linkTokens) { await q(sb.auth.setSession(linkTokens)); cur = (await sb.auth.getSession()).data; }
      if (!cur.session) throw new Error('This link has expired. Ask your coach for a new access link, then open it in Safari or Chrome.');
      await q(sb.auth.updateUser({ password: v.password }));
      history.replaceState(null, '', location.pathname); notify('Password saved.'); await boot();
    }
  } catch (err) { notify(friendly(err), true); }
  finally { btn.disabled = false; }
});

// ---------- Boot / mode detection ----------
let booting = null;
function boot() { if (!booting) booting = bootOnce().finally(() => { booting = null; }); return booting; }
async function bootOnce() {
  const { data } = await sb.auth.getSession();
  S.session = data.session; S.user = data.session?.user || null;
  if (!S.user) { S.mode = 'signed-out'; authView(linkType === 'recovery' ? 'forgot' : 'signin'); return; }
  if (['invite', 'recovery', 'magiclink'].includes(linkType) && !S.passwordSet) { S.passwordSet = true; authView('setpw'); return; }
  $('app').innerHTML = '<div class="loading"><span class="spin"></span>Loading your workspace…</div>';
  try {
    const memberships = await q(sb.from('coachpilot_memberships').select('workspace_id, role').eq('user_id', S.user.id));
    if (memberships.length) {
      const ws = await q(sb.from('coachpilot_workspaces').select('*').eq('id', memberships[0].workspace_id).single());
      S.mode = 'coach'; S.ws = ws;
    } else {
      const mine = await q(sb.from('coachpilot_clients').select('*').eq('user_id', S.user.id).eq('access_status', 'active').eq('status', 'active'));
      if (mine.length) { S.mode = 'client'; S.me = mine[0]; S.ws = (await q(sb.from('coachpilot_workspaces').select('id,name,load_step,coach_mobile,coach_email').eq('id', mine[0].workspace_id)))[0] || { name: 'Your coach' }; }
      else S.mode = 'none';
    }
    if (S.mode === 'coach' || S.mode === 'client') { await loadAll(); flushLogs(); }
    if (!location.hash || location.hash.includes('access_token')) history.replaceState(null, '', location.pathname + '#' + (S.mode === 'client' ? 'home' : 'today'));
    render();
  } catch (e) {
    $('app').innerHTML = '<div class="auth"><div class="card"><h2>Could not load CoachPilot</h2><p>' + esc(friendly(e)) + '</p><div class="row">' + button('Try again', 'retry', '', 'primary') + button('Sign out', 'signOut') + '</div></div></div>';
  }
}
sb.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') { S.session = session; S.user = session?.user; authView('setpw'); return; }
  if (event === 'SIGNED_IN' && !S.user) setTimeout(boot, 0);
  if (event === 'SIGNED_OUT') { S.user = null; S.mode = 'signed-out'; Object.keys(D).forEach(k => { D[k] = Array.isArray(D[k]) ? [] : {}; }); authView('signin'); }
});

// ---------- Navigation ----------
const coachNav = [['today', 'Today'], ['clients', 'Clients'], ['ai', 'AI Coach'], ['program', 'Programs'], ['sessions', 'Sessions'], ['checkins', 'Check-ins'], ['chat', 'Chat'], ['nutrition', 'Nutrition'], ['habits', 'Habits'], ['library', 'Exercise library'], ['settings', 'Settings']];
const clientNav = [['home', 'Home'], ['myprogram', 'My program'], ['workouts', 'Workouts'], ['progress', 'Progress'], ['checkin', 'Check-in'], ['nutrition', 'Nutrition'], ['habits', 'Habits'], ['chat', 'Chat'], ['account', 'Account']];
function route() { const [name, id] = location.hash.slice(1).split('/'); return { name: name || (S.mode === 'client' ? 'home' : 'today'), id: id ? decodeURIComponent(id) : '' }; }
window.addEventListener('hashchange', () => { if (S.mode === 'coach' || S.mode === 'client') render(); });
$('backBtn').onclick = () => { if (history.length > 1) history.back(); else go(S.mode === 'client' ? 'home' : 'today'); };
$('homeBtn').onclick = () => go(S.mode === 'client' ? 'home' : 'today');

function render() {
  if (S.mode === 'signed-out' || S.mode === 'loading') return;
  if (S.mode === 'none') { $('header').hidden = true; $('app').innerHTML = noAccessView(); return; }
  $('header').hidden = false;
  const r = route(), nav = S.mode === 'coach' ? coachNav : clientNav;
  $('brandName').textContent = S.ws?.name || 'CoachPilot';
  $('who').textContent = (S.mode === 'coach' ? 'Coach · ' : 'Client · ') + (S.user.email || '') + (S.lastSync ? ' · Synced ' + new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }).format(new Date(S.lastSync)) : '');
  const active = { client: 'clients', workout: S.mode === 'coach' ? 'sessions' : 'workouts' }[r.name] || r.name;
  const unread = S.mode === 'coach' ? D.messages.filter(m => !m.from_coach && !m.read_at).length : D.messages.filter(m => m.from_coach && !m.read_at).length;
  const pendingReviews = S.mode === 'coach' ? D.weekly.filter(w => !w.reviewed_at).length : 0;
  const badge = h => h === 'chat' && unread ? ' <span class="badge">' + unread + '</span>' : h === 'checkins' && pendingReviews ? ' <span class="badge">' + pendingReviews + '</span>' : '';
  $('nav').innerHTML = nav.map(([h, l]) => '<button type="button" data-go="' + h + '"' + (active === h ? ' aria-current="page"' : '') + '>' + esc(l) + badge(h) + '</button>').join('');
  const views = S.mode === 'coach'
    ? { today: todayView, clients: clientsView, client: () => clientDetail(r.id), program: () => programView(r.id), sessions: sessionsView, workout: () => workoutView(r.id), library: libraryView, habits: () => habitsView(r.id), settings: settingsView,
        checkins: () => checkinsView(r.id), chat: () => chatView(r.id), nutrition: () => nutritionView(r.id), ai: () => aiView(r.id) }
    : { home: clientHome, myprogram: clientProgram, workouts: clientWorkouts, workout: () => workoutView(r.id), habits: () => habitsView(S.me.id), progress: clientProgressPage, account: accountView,
        checkin: () => checkinsView(), nutrition: () => nutritionView(), chat: () => chatView() };
  const view = views[r.name] || views[S.mode === 'coach' ? 'today' : 'home'];
  document.body.classList.toggle('in-wk', r.name === 'workout');
  try { $('app').innerHTML = view(); }
  catch (e) { console.error(e); $('app').innerHTML = empty('This page could not be shown: ' + friendly(e)); }
  updateClocks();
}
function noAccessView() {
  return '<div class="auth"><div class="card"><h2>No workspace yet</h2><p>Signed in as ' + esc(S.user.email) + '.</p><p>If you are a <b>client</b>, ask your coach to send you a new invite link. Your access may not be active yet.</p>' +
    '<div class="line"><h3>I’m a coach</h3><form id="wsForm">' + field('Business name', 'name', '', 'text', 'required maxlength="120" placeholder="e.g. Fitness Achieve"') + '<button class="primary">Create my coaching workspace</button></form></div>' +
    '<div class="line">' + button('Sign out', 'signOut') + '</div></div></div>';
}

// ---------- Coach: Today ----------
function sessionCard(s, detail = false) {
  const c = client(s.clientId); if (!c) return '';
  const w = workout(s), program = serviceOf(s), left = credits(c.clientId, program);
  const low = program !== online && left <= 2;
  return '<article class="card"><div class="row spread"><h3>' + esc(c.name) + ' · ' + timeText(s.time) + '</h3><span class="tag' + (['no-show', 'late-cancel'].includes(s.status) ? ' warn' : '') + '">' + esc(s.status) + '</span></div>' +
    '<p>' + esc(niceDate(s.date)) + ' · ' + esc(program) + (program !== online ? ' · <span class="' + (low ? 'tag warn' : '') + '">' + left + ' credits left</span>' : '') + '</p>' +
    (w ? '<p><strong>' + titleCase(w.dayType) + '</strong> · ' + esc(w.reason) + '</p>' : '<p class="muted">' + (program === recovery ? esc(s.notes || 'Recovery appointment') : 'No workout assigned. Generate and approve a program block that covers this date.') + '</p>') +
    '<p class="muted"><small>' + (checkInFor(s) ? 'Check-in received' : 'No check-in') + (s.client_confirmed_at ? ' · Client confirmed attendance' : '') + '</small></p>' +
    (detail && w ? '<details><summary>Workout</summary><ul>' + w.exercises.map(e => '<li>' + esc(e.exercise) + ' · ' + esc(prescription(e)) + '</li>').join('') + '</ul></details>' : '') +
    '<div class="row">' + (w ? button('Open workout', 'openWorkout', s.sessionId, 'primary') : '') + button('Edit', 'editSession', s.sessionId) +
    (s.status === 'booked' ? button(program === online ? 'Mark completed' : 'Check in · use 1 credit', 'done', s.sessionId) + button('No-show', 'noShow', s.sessionId) + button('Cancel', 'cancel', s.sessionId) : '') +
    button('Copy reminder', 'sessionMessage', s.sessionId) + '</div></article>';
}
function attentionCard() {
  const unreadBy = D.clients.map(c => [c, unreadFor(c.clientId)]).filter(x => x[1]);
  const reviews = D.weekly.filter(w => !w.reviewed_at);
  const weekAgo = shift(manilaDate(), -7);
  const quiet = D.clients.filter(c => c.status === 'active' && c.access_status === 'active' && !D.logs.some(l => l.clientId === c.clientId && String(l.logged_at).slice(0, 10) >= weekAgo) && !D.sessions.some(s => s.clientId === c.clientId && s.status === 'done' && s.date >= weekAgo));
  if (!unreadBy.length && !reviews.length && !quiet.length) return '';
  return '<section class="card"><h2>Needs attention</h2>' +
    unreadBy.map(([c, n]) => '<div class="list-row"><span>💬 ' + esc(c.name) + ' · ' + n + ' new message' + (n > 1 ? 's' : '') + '</span>' + button('Reply', 'goChat', c.clientId, 'primary') + '</div>').join('') +
    reviews.map(w => '<div class="list-row"><span>📝 ' + esc(client(w.client_id)?.name) + ' · check-in week of ' + esc(niceDate(w.week_start)) + '</span>' + button('Review', 'reviewCheckin', w.id, 'primary') + '</div>').join('') +
    quiet.map(c => '<div class="list-row"><span>⏸ ' + esc(c.name) + ' · no workout in 7 days</span>' + button('Message', 'goChat', c.clientId) + '</div>').join('') + '</section>';
}
function todayView() {
  const today = manilaDate(), tomorrow = shift(today, 1);
  const list = d => ordered(D.sessions.filter(s => s.date === d && ['booked', 'done'].includes(s.status)));
  const active = D.clients.filter(c => c.status === 'active');
  const lowCredit = active.filter(c => services.filter(p => p !== online).some(p => D.ledger.some(r => r.client_id === c.clientId && r.service === p) && credits(c.clientId, p) <= 2));
  const pains = D.checkIns.filter(c => c.painNote && days(today, c.timestamp.slice(0, 10)) <= 7);
  return head('Today', new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', weekday: 'long', month: 'long', day: 'numeric' }).format(new Date()), '<div class="row">' + button('Book session', 'editSession', '', 'primary') + button('Sync now', 'sync') + '</div>') +
    '<div class="stats"><div class="card stat"><small>Active clients</small><b>' + active.length + '</b></div><div class="card stat"><small>Sessions today</small><b>' + list(today).length + '</b></div><div class="card stat"><small>Low on credits</small><b>' + lowCredit.length + '</b></div></div>' +
    attentionCard() +
    (pains.length ? '<section class="card"><h2>Pain notes this week</h2>' + pains.map(p => '<p class="line"><b>' + esc(client(p.clientId)?.name) + '</b> · ' + esc(p.painNote) + '</p>').join('') + '</section>' : '') +
    '<div class="grid">' + [[today, 'Today’s sessions'], [tomorrow, 'Tomorrow']].map(([d, l]) => '<section><h2>' + l + '</h2>' + (list(d).map(s => sessionCard(s, true)).join('') || empty('No sessions scheduled.')) + '</section>').join('') + '</div>' +
    (lowCredit.length ? '<section class="card"><h2>Renewals to follow up</h2>' + lowCredit.map(c => '<div class="list-row"><button class="linkish" data-go="client/' + esc(c.clientId) + '">' + esc(c.name) + '</button><span class="tag warn">' + services.filter(p => p !== online).map(p => credits(c.clientId, p)).join(' / ') + ' left</span></div>').join('') + '</section>' : '');
}

// ---------- Coach: Clients ----------
function clientsView() {
  const list = D.clients.filter(c => c.name.toLowerCase().includes(memberSearch.toLowerCase()));
  return head('Clients (' + D.clients.length + ')', 'Profiles, credits, access and progress.', button('Add client', 'editClient', '', 'primary')) +
    '<label>Search<input id="memberSearch" type="search" value="' + esc(memberSearch) + '" placeholder="Search by name"></label>' +
    '<section class="card" style="margin-top:12px">' + (list.map(c => '<div class="list-row"><button class="linkish" data-go="client/' + esc(c.clientId) + '"><span class="avatar">' + esc(c.name.split(/\s+/).map(n => n[0]).slice(0, 2).join('').toUpperCase()) + '</span>' + esc(c.name) + '</button>' +
      '<span class="row"><span class="tag">' + esc(c.goal || 'No goal yet') + '</span><span class="tag' + (c.status === 'archived' ? ' warn' : '') + '">' + esc(c.status) + '</span><span class="tag">' + esc(c.access_status.replace('_', ' ')) + '</span></span></div>').join('') || empty('No clients yet. Add your first client, or create a fictional test client to try the app.')) + '</section>';
}
function clientDetail(id) {
  const c = client(id); if (!c) return empty('Client not found.');
  selected = id;
  const p = D.priv[id];
  if (!p) loadPrivate(id).then(() => { if (route().id === id) render(); }).catch(e => notify(friendly(e), true));
  const upcoming = ordered(D.sessions.filter(s => s.clientId === id && s.date >= manilaDate() && s.status === 'booked')).slice(0, 5);
  const idx = D.clients.findIndex(x => x.clientId === id), prev = D.clients[idx - 1], next = D.clients[idx + 1];
  const ledger = D.ledger.filter(r => r.client_id === id).slice(-8).reverse();
  return '<div class="row spread" style="margin-bottom:10px">' + (prev ? button('← ' + prev.name, 'goClient', prev.clientId) : '<span></span>') + (next ? button(next.name + ' →', 'goClient', next.clientId) : '') + '</div>' +
    head(c.name, (c.level || 'Level not set') + ' · ' + (c.phase || 'Phase not set') + ' · ' + c.daysPerWeek + ' days/week · ' + c.sessionMinutes + ' min', '<div class="row">' + button('Edit', 'editClient', id) + button('Program', 'gotoProgram', id, 'primary') + '</div>') +
    '<div class="goal"><small>Fitness goal</small><b>' + esc(c.goal || 'Set a goal for this client') + '</b></div>' +
    '<div class="grid">' +
    '<section class="card"><h2>Session credits</h2>' + services.filter(s => s !== online).map(s => '<div class="list-row"><span>' + esc(s) + '</span><b>' + credits(id, s) + '</b></div>').join('') +
      '<div class="row" style="margin-top:10px">' + button('Add credits', 'addCredits', id, 'primary') + button('Remove credits', 'removeCredits', id) + '</div>' +
      (ledger.length ? '<details><summary>Recent credit history</summary>' + ledger.map(r => '<p class="line"><small>' + esc(r.created_at.slice(0, 10)) + ' · ' + esc(r.service) + ' · <b>' + (r.change > 0 ? '+' : '') + r.change + '</b> · ' + esc(r.reason) + '</small></p>').join('') + '</details>' : '') + '</section>' +
    '<section class="card"><h2>Client access</h2><p>Status: <span class="tag">' + esc(c.access_status.replace('_', ' ')) + '</span></p><p class="muted"><small>' + esc(c.email || 'Add an email to invite this client.') + '</small></p>' +
      '<p class="muted"><small>You can manage this client fully before they activate their account.</small></p><div class="row">' +
      (c.email ? button('Set login password', 'setClientPassword', id, 'primary') + button(c.access_status === 'not_invited' ? 'Create invite link' : 'Resend access link', 'invite', id) : '') + (['active', 'invited'].includes(c.access_status) ? button('Revoke access', 'revoke', id, 'danger') : '') + '</div></section>' +
    '<section class="card"><h2>Coach-only notes</h2>' + (p ? [['Limitations', p.limitations], ['Health considerations', p.health_notes], ['Assessment & history', p.assessment], ['Mobile', p.mobile]].map(([a, b]) => '<p><b>' + a + '</b><br>' + esc(b || 'Not recorded') + '</p>').join('') + button('Edit notes', 'editClient', id) : '<div class="loading"><span class="spin"></span>Loading…</div>') +
      '<p class="muted"><small>Clients can never see these notes.</small></p></section>' +
    '<section class="card"><h2>Profile</h2><p><b>Equipment</b><br>' + esc(equipmentList(c).join(', ') || 'Bodyweight') + '</p><p><b>Training age</b><br>' + c.trainingAgeMonths + ' months with coach</p><p><b>Start date</b><br>' + esc(c.startDate) + '</p><div class="row">' + button('Habits', 'gotoHabits', id) + button('Book session', 'bookFor', id) + '</div></section>' +
    '</div>' +
    '<section class="card"><h2>Coaching</h2><div class="row">' + button('Chat' + (unreadFor(id) ? ' (' + unreadFor(id) + ' new)' : ''), 'goChat', id, 'primary') + button('✦ AI Coach', 'goAI', id) + button('Check-ins', 'goCheckins', id) + button('Nutrition', 'goNutrition', id) + button('Nutrition targets', 'targetsDialog', id) + '</div>' +
      (() => { const w = D.weekly.filter(x => x.client_id === id).sort((a, b) => b.week_start.localeCompare(a.week_start))[0]; return w ? '<p class="line"><small>Last check-in: week of ' + esc(niceDate(w.week_start)) + (w.reviewed_at ? ' · reviewed' : ' · <b>needs review</b>') + '</small></p>' : '<p class="line muted"><small>No weekly check-ins yet.</small></p>'; })() + '</section>' +
    '<section class="card"><h2>Upcoming sessions</h2>' + (upcoming.map(s => '<div class="list-row"><span>' + esc(niceDate(s.date)) + ' · ' + timeText(s.time) + ' · ' + esc(s.dayLabel || serviceOf(s)) + '</span>' + button('Open', 'openSession', s.sessionId) + '</div>').join('') || '<p class="muted">No upcoming sessions.</p>') + '</section>' +
    progressView(id, false) + pastLiftsCard(id) + bodyCard(id) + photosCard(id);
}
function editClient(id) {
  const old = client(id) || {}, p = id ? (D.priv[id] || {}) : {};
  const eq = equipmentList(old);
  modal(id ? 'Edit client' : 'Add client', '<div class="fields">' + field('Full name', 'name', old.name, 'text', 'required maxlength="100"') + field('Email (for login)', 'email', old.email, 'email', 'maxlength="200"') +
    '<label>Fitness goal<input name="goal" list="goalList" maxlength="200" value="' + esc(old.goal) + '"><datalist id="goalList">' + options(goals, '') + '</datalist></label>' +
    select('Level', 'level', levels, old.level || levels[0]) + field('Training phase', 'phase', old.phase || 'Foundation', 'text', 'maxlength="60"') +
    field('Days per week', 'daysPerWeek', old.daysPerWeek ?? 3, 'number', 'min="1" max="7" required') + field('Session minutes', 'sessionMinutes', old.sessionMinutes ?? 60, 'number', 'min="10" max="180" required') +
    field('Months training with you', 'trainingAgeMonths', old.trainingAgeMonths ?? 0, 'number', 'min="0" max="720" required') + field('Start date', 'startDate', old.startDate || manilaDate(), 'date', 'required') +
    select('Status', 'status', ['active', 'archived'], old.status || 'active') + '</div>' +
    '<fieldset style="border:1px solid var(--line);border-radius:12px;margin:0 0 12px"><legend>Available equipment</legend><div class="row">' + tools.map(t => '<label class="check"><input type="checkbox" name="equipment" value="' + t + '"' + (eq.includes(t) ? ' checked' : '') + '>' + t + '</label>').join('') + '</div></fieldset>' +
    '<h3>Coach-only (never visible to the client)</h3>' + area('Limitations & contraindications', 'limitations', p.limitations, 2000) + area('Health considerations', 'health_notes', p.health_notes, 4000) +
    area('Assessment results & training history', 'assessment', p.assessment, 4000) + field('Mobile number', 'mobile', p.mobile, 'tel', 'maxlength="40"'), async f => {
    const v = Object.fromEntries(f), name = textValue(v.name, 100);
    if (!name) throw new Error('Enter a client name.');
    const row = { workspace_id: S.ws.id, name, email: textValue(v.email, 200).toLowerCase() || null, goal: textValue(v.goal, 200), level: v.level, phase: textValue(v.phase, 60),
      days_per_week: number(v.daysPerWeek, 3), session_minutes: number(v.sessionMinutes, 60), training_age_months: number(v.trainingAgeMonths), start_date: v.startDate, status: v.status, equipment: f.getAll('equipment') };
    const saved = id ? await q(sb.from('coachpilot_clients').update(row).eq('id', id).select().single()) : await q(sb.from('coachpilot_clients').insert(row).select().single());
    await q(sb.from('coachpilot_client_private').upsert({ client_id: saved.id, workspace_id: S.ws.id, limitations: textValue(v.limitations, 2000), health_notes: textValue(v.health_notes, 4000), assessment: textValue(v.assessment, 4000), mobile: textValue(v.mobile, 40), updated_at: new Date().toISOString() }));
    if (!id) await q(sb.from('coachpilot_habits').insert(defaultHabits.map((n, i) => ({ workspace_id: S.ws.id, client_id: saved.id, name: n, sort: i }))));
    await loadAll(); await loadPrivate(saved.id); notify(id ? 'Client saved.' : 'Client added.'); if (!id) go('client/' + saved.id);
  });
}
function creditsDialog(id, sign) {
  modal(sign > 0 ? 'Add session credits' : 'Remove session credits', '<div class="fields">' + select('Service', 'service', services.filter(s => s !== online), home) +
    field('Number of sessions', 'amount', sign > 0 ? 12 : 1, 'number', 'min="1" max="500" required') + '</div>' + field('Reason (required)', 'reason', sign > 0 ? 'Package purchase' : '', 'text', 'required maxlength="250"'), async f => {
    const amount = number(f.get('amount')), service = f.get('service'), reason = textValue(f.get('reason'));
    if (!reason) throw new Error('Enter a reason.');
    if (sign < 0 && credits(id, service) - amount < 0) throw new Error('This would make the balance negative.');
    await q(sb.from('coachpilot_credit_ledger').insert({ workspace_id: S.ws.id, client_id: id, service, change: sign * amount, reason, created_by: S.user.id }));
    await loadAll(); notify('Credits updated.');
  });
}
async function inviteClient(id) {
  const c = client(id);
  notify('Creating a secure link…');
  const { data, error } = await sb.functions.invoke('invite-client', { body: { client_id: id, redirect_to: location.origin + location.pathname } });
  if (error || !data?.link) {
    let msg = data?.error || error?.message;
    try { msg = (await error?.context?.json())?.error || msg; } catch { /* keep msg */ }
    throw new Error(msg || 'Could not create the invite link.');
  }
  await loadAll();
  const text = 'Hi ' + c.name.split(' ')[0] + '! Welcome to ' + (S.ws.name || 'CoachPilot') + '. Open this private link (best in Safari or Chrome) to set your password and see your program, sessions and progress:\n' + data.link + '\nThe link works once. – Coach';
  modal('Invite link ready', '<p>Send this message to ' + esc(c.name) + ' by Messenger, Viber, SMS or email. Don’t post it publicly: anyone with the link can open this client’s account until it is used.</p><label>Message<textarea readonly style="min-height:170px">' + esc(text) + '</textarea></label><div class="row">' + button('Copy message', 'copyText', '', 'primary') + '</div>', null);
  $('dialog').querySelector('[data-action=copyText]').onclick = () => copy(text);
}

function suggestPassword() {
  const words = ['Strong', 'Lift', 'Move', 'Squat', 'Power', 'Steady', 'Active', 'Coach'];
  const a = new Uint32Array(3); crypto.getRandomValues(a);
  return words[a[0] % words.length] + words[a[1] % words.length] + String(1000 + a[2] % 9000);
}
function setClientPassword(id) {
  const c = client(id);
  modal('Set login password', '<p>Choose a temporary password for <b>' + esc(c.name) + '</b>. They sign in with their email <b>' + esc(c.email) + '</b> and this password, then can change it in <b>Account</b>.</p>' +
    '<label>Temporary password (8+ characters)<input name="password" type="text" required minlength="8" maxlength="72" autocomplete="off" value="' + esc(suggestPassword()) + '"></label>', async f => {
    const password = String(f.get('password') || '');
    const { data, error } = await sb.functions.invoke('invite-client', { body: { client_id: id, password } });
    if (error || !data?.ok) { let msg = data?.error || error?.message; try { msg = (await error?.context?.json())?.error || msg; } catch { /* keep */ } throw new Error(msg || 'Could not set the password.'); }
    await loadAll();
    const url = location.origin + location.pathname;
    const text = 'Hi ' + c.name.split(' ')[0] + '! Your ' + (S.ws.name || 'CoachPilot') + ' account is ready.\nOpen: ' + url + '\nEmail: ' + c.email + '\nTemporary password: ' + password + '\nAfter signing in, tap Account → Change password. – Coach';
    setTimeout(() => {
      modal('Password set', '<p>Send this to ' + esc(c.name) + ' privately (Messenger, Viber or SMS):</p><label>Message<textarea readonly style="min-height:170px">' + esc(text) + '</textarea></label><div class="row">' + button('Copy message', 'copyText', '', 'primary') + '</div>', null);
      $('dialog').querySelector('[data-action=copyText]').onclick = () => copy(text);
    }, 0);
  }, 'Save password');
}

// ---------- Coach: Programs ----------
function clientPicker(current, action = 'pickProgramClient') {
  return '<label>Client<select data-change="' + action + '">' + options(D.clients.filter(c => c.status === 'active' || c.clientId === current).map(c => [c.clientId, c.name]), current) + '</select></label>';
}
function programView(id) {
  if (!D.clients.length) return head('Programs', 'Generate, review and approve training blocks.') + empty('Add a client first.');
  selected = id || selected || D.clients[0].clientId;
  const c = client(selected); if (!c) return empty('Client not found.');
  if (!D.priv[selected]) loadPrivate(selected).then(render).catch(() => {});
  const list = blocks(selected).slice().reverse();
  return '<details class="card"><summary><b>Fitness Achieve SOP · 60 min</b></summary><p class="muted">Readiness 3 · Dynamic RAMP 7 · Main S&C 33 · Core and conditioning 10 · Recovery 7 min. Review restrictions, prior lifts, RPE/RIR and progression before approving. Generated programs stay drafts until you approve them.</p></details>' +
    head('Programs', 'Clients only see approved blocks.', '<div class="row" style="align-items:end">' + clientPicker(selected) + button('Generate block', 'generate', selected, 'primary') + '</div>') +
    '<div class="goal"><small>' + esc(c.name) + '’s goal</small><b>' + esc(c.goal || 'No goal set') + '</b></div>' +
    (limitationsOf(c) ? '<p class="notice"><b>Limitations:</b> ' + esc(limitationsOf(c)) + '</p>' : '') +
    (list.length ? list.map((b, index) => {
      const plan = definition(b); if (!plan) return '';
      return '<details class="card"' + (!index ? ' open' : '') + '><summary><b>Block ' + b.blockNumber + '</b> · ' + esc(niceDate(b.startDate)) + ' · ' + b.weeks + ' weeks · <span class="tag' + (b.status === 'draft' ? ' warn' : '') + '">' + esc(b.status) + '</span></summary>' +
        '<p><strong>Block goal</strong> · ' + esc(plan.blockGoal) + '</p><p class="muted">' + esc(plan.model) + ' · ' + esc(plan.minutes) + ' min per session · Week 4 is a deload when included.</p>' +
        '<div class="row">' + (b.status === 'approved' ? button('Unpublish (back to draft)', 'unapprove', b.id) : button('Approve & publish to client', 'approve', b.id, 'primary')) + button('Download / print', 'printProgram', b.id) + button('Delete block', 'deleteBlock', b.id, 'danger') + '</div>' +
        '<div class="grid" style="margin-top:12px">' + plan.days.map((day, d) => '<section class="card"><h3>' + esc(day.label + (day.focus ? ' · ' + day.focus : '')) + '</h3>' + (day.methodNote ? '<p class="muted">' + esc(day.methodNote) + '</p>' : '') + '<p><small>' + esc(day.warmup) + '</small></p>' +
          day.exercises.map((e, i) => { const ref = [b.id, d, i].join(':');
            return '<div class="line"><strong>' + esc((e.group ? e.group + ' · ' : '') + e.exercise) + '</strong><p>' + esc(prescription(e)) + ' · ' + esc(e.rest) + ' sec rest' + demo(e) + '</p>' + (e.fromHistory ? '<p><span class="tag">Start load from past lift · ' + esc(e.fromHistory) + '</span></p>' : '') + '<small>' + esc(e.tempo) + ' · Easier: ' + esc(e.regression) + ' · Harder: ' + esc(e.progression) + '</small>' +
              '<div class="row">' + button('Swap', 'swap', ref) + button('Edit', 'editExercise', ref) + (i ? button('↑', 'moveUp', ref) : '') + (i < day.exercises.length - 1 ? button('↓', 'moveDown', ref) : '') + button('Remove', 'deleteExercise', ref) + '</div></div>'; }).join('') +
          '<div class="row line">' + button('Add exercise', 'addExercise', b.id + ':' + d) + '</div><p class="line"><small>' + esc(day.cooldown) + '</small></p></section>').join('') + '</div></details>';
    }).join('') : empty('No blocks yet. Generate the first 4-week block, review it, then approve it.'));
}
async function savePlan(block, plan) { await q(sb.from('coachpilot_programs').update({ plan }).eq('id', block.id)); block.plan = plan; }
function findBlock(id) { const b = D.programs.find(p => p.id === id); if (!b) throw new Error('Program block not found.'); return b; }
function generate(id) {
  const c = client(id), last = blocks(id).at(-1);
  if (!D.priv[id]) { loadPrivate(id).then(() => generate(id)).catch(e => notify(friendly(e), true)); return; }
  const start = last ? shift(last.startDate, number(last.weeks) * 7) : (c.startDate > manilaDate() ? c.startDate : manilaDate());
  modal('Generate program block', '<p class="muted">The block is built from ' + esc(c.name) + '’s equipment, limitations, level and logged lifts. It stays a draft until you approve it.</p><div class="fields">' +
    field('Start date', 'startDate', start, 'date', 'required') + field('Weeks', 'weeks', 4, 'number', 'min="1" max="12" required') +
    (advancedLevel(c) ? select('Periodization', 'model', models, definition(last)?.model || models[1]) + select('Training method', 'method', methods, 'Coach-selected') : '') + '</div>', async f => {
    const s = f.get('startDate');
    if (last && s < shift(last.startDate, number(last.weeks) * 7)) throw new Error('Start the new block after the previous block ends.');
    const row = buildProgram(c, s, number(f.get('weeks'), 4), f.get('model'), f.get('method'));
    if (!row.plan.days.some(d => d.exercises.length)) throw new Error('No exercises match this client’s equipment and limitations. Add equipment or exercises to the library.');
    await q(sb.from('coachpilot_programs').insert(row));
    await loadAll(); notify('Draft block created. Review it, then approve.');
  }, 'Generate block');
}
function exerciseRef(ref) { const [bid, d, i] = ref.split(':'); const b = findBlock(bid); const plan = structuredClone(definition(b)); return { b, plan, day: plan.days[d], i: Number(i) }; }
function editExercise(ref) {
  const { b, plan, day, i } = exerciseRef(ref), e = day.exercises[i];
  modal('Edit ' + e.exercise, '<div class="fields">' + field('Sets', 'sets', e.sets, 'number', 'min="1" max="10" required') + field('Min reps / sec', 'repMin', e.repMin, 'number', 'min="1" max="300" required') +
    field('Max reps / sec', 'repMax', e.repMax, 'number', 'min="1" max="300" required') + field('Target weight (kg)', 'targetWeight', e.targetWeight ?? '', 'number', 'min="0" max="1000" step="0.25"') +
    field('Rest (sec)', 'rest', e.rest, 'number', 'min="0" max="600" required') + field('Target RPE', 'targetRpe', e.targetRpe, 'number', 'min="1" max="10" step="0.5" required') +
    field('RIR', 'rir', e.rir ?? '', 'number', 'min="0" max="10"') + '</div>' + field('Tempo / coaching cue', 'tempo', e.tempo, 'text', 'maxlength="200"') + field('HTTPS demo video link', 'videoURL', e.videoURL, 'url', 'maxlength="500"'), async f => {
    const v = Object.fromEntries(f);
    for (const k of ['sets', 'repMin', 'repMax', 'rest', 'targetRpe']) v[k] = number(v[k]);
    if (v.repMax < v.repMin) throw new Error('Maximum reps must be at least the minimum.');
    if (v.videoURL && !safeURL(v.videoURL)) throw new Error('Use an HTTPS video link.');
    v.targetWeight = v.targetWeight === '' ? null : number(v.targetWeight); v.rir = v.rir === '' ? null : number(v.rir);
    day.exercises[i] = { ...e, ...v }; await savePlan(b, plan); notify('Exercise saved.');
  });
}
function swapExercise(ref, add = false) {
  const [bid, d] = ref.split(':'); const b = findBlock(bid); const plan = structuredClone(definition(b)); const day = plan.days[d];
  const c = client(b.clientId), i = add ? -1 : Number(ref.split(':')[2]), e = add ? null : day.exercises[i];
  const choices = add ? D.exercises : alternatives(c, e.movementPattern).filter(a => a.exercise !== e.exercise);
  if (!choices.length) { notify('No other equipment- and limitation-matched exercise for this pattern.', true); return; }
  modal(add ? 'Add exercise' : 'Swap ' + e.exercise, (add ? '<p class="muted">All library exercises are listed. Check this client’s limitations first.</p>' : '<p class="muted">Same movement pattern, filtered for equipment and limitations.</p>') +
    select('Exercise', 'pick', choices.map(a => [a.exercise, (add ? a.movementPattern + ' · ' : '') + a.exercise])), async f => {
    const next = selectedExercise(choices.find(a => a.exercise === f.get('pick')), c);
    if (add) day.exercises.push(next); else day.exercises[i] = { ...next, group: e.group, method: e.method };
    await savePlan(b, plan); notify(add ? 'Exercise added.' : 'Exercise swapped.');
  }, add ? 'Add' : 'Swap');
}
async function changeOrder(ref, action) {
  const { b, plan, day, i } = exerciseRef(ref), list = day.exercises;
  if (action === 'deleteExercise') { if (!await confirmBox('Remove ' + list[i].exercise + ' from this day?', 'Remove', true)) return; list.splice(i, 1); }
  else { const n = i + (action === 'moveUp' ? -1 : 1); if (n < 0 || n >= list.length) return; [list[i], list[n]] = [list[n], list[i]]; }
  await savePlan(b, plan);
}
function printProgram(blockId) {
  const b = findBlock(blockId), plan = definition(b), c = client(b.clientId);
  $('print').innerHTML = '<h1>' + esc(S.ws?.name || 'CoachPilot') + ' · ' + esc(c?.name || '') + '</h1><p><b>Goal:</b> ' + esc(c?.goal || '') + '<br><b>Block ' + b.blockNumber + '</b> · starts ' + esc(b.startDate) + ' · ' + b.weeks + ' weeks · ' + esc(plan.model) + '<br>' + esc(plan.blockGoal) + '</p>' +
    plan.days.map(day => '<div class="day"><h2>' + esc(day.label + (day.focus ? ' · ' + day.focus : '')) + '</h2><p>Warm-up: ' + esc(day.warmup) + '</p>' + (day.methodNote ? '<p>' + esc(day.methodNote) + '</p>' : '') +
      '<table><thead><tr><th>#</th><th>Exercise</th><th>Sets × reps</th><th>Load / RPE</th><th>Rest</th><th>Cue</th></tr></thead><tbody>' +
      day.exercises.map((e, i) => '<tr><td>' + esc(e.group || i + 1) + '</td><td>' + esc(e.exercise) + (safeURL(e.videoURL) ? '<br><small>' + esc(safeURL(e.videoURL)) + '</small>' : '') + '</td><td>' + esc(e.sets + ' × ' + (e.repMin === e.repMax ? e.repMin : e.repMin + '–' + e.repMax) + (e.timed ? ' sec' : '')) + '</td><td>' + esc(loadText(e)) + '</td><td>' + esc(e.rest) + ' s</td><td>' + esc(e.tempo) + '</td></tr>').join('') +
      '</tbody></table><p>Cool-down: ' + esc(day.cooldown) + '</p></div>').join('') + '<p><small>Coach reviews every program. Stop and tell your coach if anything hurts.</small></p>';
  notify('Choose “Save as PDF” in the print window to download.');
  setTimeout(() => window.print(), 300);
}

// ---------- Coach: Sessions ----------
function sessionsView() {
  const f = sessionFilter;
  const rows = ordered(D.sessions.filter(s => (!f.client || s.clientId === f.client) && (f.date ? s.date === f.date : (f.client || s.date >= manilaDate())))).slice(0, 120);
  return head('Sessions', 'Bookings, attendance and credits.', button('Book session', 'editSession', '', 'primary')) +
    '<div class="fields"><label>Filter by client<select data-change="filterClient">' + options([['', 'All clients'], ...D.clients.map(c => [c.clientId, c.name])], f.client) + '</select></label>' +
    '<label>Filter by date<input type="date" data-change="filterDate" value="' + esc(f.date) + '"></label></div>' +
    (rows.length ? '<div class="grid">' + rows.map(s => sessionCard(s)).join('') + '</div>' : empty('No sessions for this view.'));
}
function editSession(id = '', seedClient = '') {
  const old = session(id) || {};
  const available = D.clients.filter(c => c.status === 'active' || c.clientId === old.clientId);
  if (!available.length) { notify('Add an active client first.', true); return; }
  modal(id ? 'Edit session' : 'Book session', '<div class="fields">' + select('Client', 'clientId', available.map(c => [c.clientId, c.name]), old.clientId || seedClient || selected) +
    select('Service', 'service', services, serviceOf(old)) + field('Date', 'date', old.date || manilaDate(), 'date', 'required') + field('Time (Manila)', 'time', old.time || '07:00', 'time', 'required') +
    (id ? select('Status', 'status', statuses, old.status) : '') + field('Program day number', 'day', String(old.dayLabel || 'Day 1').split(' ').at(-1), 'number', 'min="1" max="7" required') +
    select('Training decision', 'dayType', [['', 'Automatic'], ...dayTypes], old.dayType || '') + (!id ? field('Repeat weekly (times)', 'repeat', 1, 'number', 'min="1" max="52" required') : '') + '</div>' +
    area('Coach notes', 'notes', old.notes) + (id ? '<div class="row">' + button('Delete session', 'removeSession', id, 'danger') + '</div>' : ''), async f => {
    const v = Object.fromEntries(f), c = client(v.clientId);
    if (v.service !== recovery && number(v.day) > number(c.daysPerWeek)) throw new Error('Choose a program day within the client’s weekly schedule (' + c.daysPerWeek + ' days).');
    const dates = Array.from({ length: id ? 1 : number(v.repeat, 1) }, (_, i) => shift(v.date, i * 7));
    if (dates.some(d => D.sessions.some(s => s.sessionId !== id && s.clientId === v.clientId && s.date === d && s.time === v.time && ['booked', 'done'].includes(s.status)))) throw new Error('This client already has a session at one of those times.');
    if (id && old.status !== v.status && old.creditCharged && !['done', 'late-cancel', 'no-show'].includes(v.status) && !await confirmBox('This restores 1 credit to the client. Continue?')) return;
    const rows = dates.map(date => { const b = v.service === recovery ? null : blockAt(v.clientId, date);
      return { workspace_id: S.ws.id, client_id: v.clientId, service: v.service, session_date: date, session_time: v.time, status: id ? v.status : 'booked',
        block_number: b?.blockNumber || null, week: b ? 1 + Math.floor(days(date, b.startDate) / 7) : null, day_label: v.service === recovery ? null : 'Day ' + number(v.day, 1), day_type: v.dayType || null, notes: textValue(v.notes, 1000) }; });
    if (id) await q(sb.from('coachpilot_sessions').update(rows[0]).eq('id', id)); else await q(sb.from('coachpilot_sessions').insert(rows));
    await loadAll(); notify(id ? 'Session saved.' : rows.length + ' session' + (rows.length > 1 ? 's' : '') + ' booked.' + (rows.some(r => !r.block_number && r.service !== recovery) ? ' Generate a program block to attach workouts.' : ''));
  });
}
async function attendance(id, status) {
  const s = session(id);
  let next = status;
  if (status === 'cancelled' && when(s.date, s.time) - Date.now() < 86400000) next = 'late-cancel';
  if (next === 'late-cancel' && serviceOf(s) !== online && !await confirmBox('This cancellation is within 24 hours and will deduct one session credit. Continue?')) return;
  if (next === 'no-show' && serviceOf(s) !== online && !await confirmBox('Mark as no-show? This deducts one session credit.')) return;
  await q(sb.from('coachpilot_sessions').update({ status: next }).eq('id', id));
  await loadAll(); notify(next === 'done' ? 'Checked in. 1 credit used.' : 'Session marked ' + next + '.'); render();
}
function sessionMessage(s) {
  const c = client(s.clientId), w = workout(s);
  const line = { recovery: 'We’ll keep it light and focus on comfortable movement.', deload: 'We’ll dial back the volume so you can recover.', return: 'We’ll ease back in and build from there.', progression: 'We’ll build on your last workout.' }[w?.dayType] || 'Looking forward to training with you.';
  const left = serviceOf(s) !== online ? ' You have ' + credits(c.clientId, serviceOf(s)) + ' sessions left.' : '';
  return 'Hi ' + c.name.split(' ')[0] + '! See you ' + (s.date === manilaDate() ? 'today' : s.date === shift(manilaDate(), 1) ? 'tomorrow' : 'on ' + niceDate(s.date)) + ' at ' + timeText(s.time) + ' 💪 ' + line + left;
}

// ---------- Workout screen V0.9 (coach and client) ----------
const LB = 0.45359237;
const duration = s => { s = Math.max(0, Math.floor(s)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const wkStates = new Map();
function wk(id) { if (!wkStates.has(id)) wkStates.set(id, { tab: 'w', added: {}, exT: {}, rest: null }); return wkStates.get(id); }
function openedWorkoutActive() { return route().name === 'workout'; }
const WARM = {
  mobility: [
    { n: 'Cat-cow', p: '8 slow reps', a: 'all' }, { n: 'World’s greatest stretch', p: '4 per side', a: 'lower' }, { n: '90/90 hip switch', p: '6 per side', a: 'lower' },
    { n: 'Ankle rocks', p: '10 per side', a: 'lower' }, { n: 'Leg swings', p: '10 per side', a: 'lower' }, { n: 'Thoracic open book', p: '6 per side', a: 'upper' },
    { n: 'Wall slides', p: '10 reps', a: 'upper' }, { n: 'Arm circles', p: '10 each way', a: 'upper' }],
  activation: [
    { n: 'Glute bridge', p: '12 reps, 2-sec squeeze', a: 'lower' }, { n: 'Mini-band lateral walk', p: '10 steps per side', a: 'lower' }, { n: 'Bodyweight squat', p: '10 reps', a: 'lower' },
    { n: 'Band pull-apart', p: '15 reps', a: 'upper' }, { n: 'Scap push-up', p: '10 reps', a: 'upper' }, { n: 'Dead bug', p: '6 per side', a: 'all' }, { n: 'Bird dog', p: '6 per side', a: 'all' }]
};
const STRETCH = { 'Hip flexors': 'Half-kneeling hip flexor stretch', Hamstrings: 'Supine hamstring stretch', Glutes: 'Figure-4 stretch', Quads: 'Side-lying quad stretch', Calves: 'Wall calf stretch',
  Chest: 'Doorway chest stretch', Lats: 'Child’s pose with side reach', 'Upper back': 'Thread the needle', Shoulders: 'Cross-body shoulder stretch', Breathing: 'Box breathing' };
const yt = n => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(n + ' exercise how to');
function focusOf(day) {
  const p = new Set(day.exercises.map(e => e.movementPattern));
  const lower = ['Squat', 'Hinge', 'Single leg'].some(x => p.has(x)), upper = ['Push', 'Pull'].some(x => p.has(x));
  return lower && upper ? 'full' : lower ? 'lower' : upper ? 'upper' : 'full';
}
function warmupFor(day) {
  if (Array.isArray(day.warmupList) && day.warmupList.length) return day.warmupList.map(n => [...WARM.mobility, ...WARM.activation].find(x => x.n === n) || { n, p: '' });
  const f = focusOf(day), pick = (list, a, k) => list.filter(x => x.a === a || x.a === 'all').slice(0, k);
  const mob = f === 'lower' ? [WARM.mobility[0], ...pick(WARM.mobility, 'lower', 4).filter(x => x !== WARM.mobility[0]).slice(0, 2)] :
    f === 'upper' ? [WARM.mobility[0], WARM.mobility[5], WARM.mobility[6]] : [WARM.mobility[0], WARM.mobility[1], WARM.mobility[5]];
  const act = f === 'lower' ? [WARM.activation[0], WARM.activation[1]] : f === 'upper' ? [WARM.activation[3], WARM.activation[4]] : [WARM.activation[0], WARM.activation[3]];
  return [...mob, ...act];
}
function coolAreas(day) {
  const f = focusOf(day);
  return (f === 'lower' ? ['Hip flexors', 'Hamstrings', 'Glutes', 'Quads', 'Calves'] : f === 'upper' ? ['Chest', 'Lats', 'Upper back', 'Shoulders'] : ['Hip flexors', 'Hamstrings', 'Glutes', 'Chest', 'Lats']).concat('Breathing');
}
function planRef(s) {
  const b = blocks(s.clientId).find(x => Number(x.blockNumber) === Number(s.blockNumber));
  const di = definition(b)?.days?.findIndex(d => d.label === s.dayLabel);
  return b && di >= 0 ? { b, di } : null;
}
const metaOf = s => s.meta || {};
async function saveMeta(s, patch = null, start = null, finish = null) {
  const r = await q(sb.rpc('cp_session_meta', { sid: s.sessionId, p_start: start, p_finish: finish, p_meta: patch }));
  s.started_at = r.started_at; s.finished_at = r.finished_at; s.meta = r.meta;
}
function unitFor(s, ex) {
  const m = metaOf(s).units || {}; if (m[ex]) return m[ex];
  const last = D.logs.filter(l => l.clientId === s.clientId && l.exercise === ex && l.done).sort((a, b) => String(b.logged_at).localeCompare(String(a.logged_at)))[0];
  return last?.unit || 'kg';
}
const toUnit = (kg, u) => kg == null || kg === '' ? '' : u === 'lb' ? Math.round(number(kg) / LB * 2) / 2 : number(kg);
const logsOf = (s, ex) => D.logs.filter(l => l.sessionId === s.sessionId && l.exercise === ex);
function setCount(s, e) { const w = wk(s.sessionId); return Math.max(e.sets || 0, ...logsOf(s, e.exercise).map(l => number(l.setNo)), (e.sets || 0) + (w.added[e.exercise] || 0)); }
function progress(s, w) {
  let done = 0, total = 0;
  w.exercises.forEach(e => { const n = setCount(s, e); total += n; done += logsOf(s, e.exercise).filter(l => l.done).length; });
  return { done, total };
}
function setRow(s, e, ei, setNo, unit) {
  const log = logsOf(s, e.exercise).find(l => number(l.setNo) === setNo) || {};
  const wv = log.id ? (log.unit === unit && log.weight_entered != null ? log.weight_entered : toUnit(log.weightKg, unit)) : toUnit(e.targetWeight, unit);
  const reps = log.reps ?? e.targetReps ?? e.repMin;
  const e1 = unit !== 'bw' && number(wv) > 0 && number(reps) > 0 && !e.timed ? round(number(wv) * (1 + number(reps) / 30)) : '—';
  return '<div class="wk-row' + (log.done ? ' done' : '') + '" data-set="' + ei + '-' + setNo + '" data-done="' + (log.done ? 1 : 0) + '"><span class="n">' + setNo + '</span>' +
    (unit === 'bw' ? '<span class="bw">BW</span>' : '<input data-log="w" aria-label="Weight set ' + setNo + '" inputmode="decimal" type="number" min="0" max="2000" step="any" value="' + esc(wv) + '" placeholder="0">') +
    '<span class="reps"><input data-log="reps" aria-label="' + (e.timed ? 'Seconds' : 'Reps') + ' set ' + setNo + '" inputmode="numeric" type="number" min="0" max="600" value="' + esc(reps) + '">' +
    '<select data-log="rpe" class="rpe' + (log.rpe ? ' on' : '') + '" aria-label="RPE set ' + setNo + '">' + options([['', 'RPE'], ...[5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10].map(v => [v, v])], log.rpe ?? '') + '</select></span>' +
    '<span class="e1">' + e1 + '</span><button type="button" class="circ' + (log.done ? ' on' : '') + '" data-action="setDone" data-id="' + ei + '-' + setNo + '" aria-label="Set ' + setNo + ' done">✓</button></div>';
}
function wkHeader(s, w) {
  const st = wk(s.sessionId), p = progress(s, w), coach = S.mode === 'coach', finished = !!s.finished_at || s.status === 'done';
  return '<div class="wk-head"><button type="button" class="wk-back" data-action="wkBack" aria-label="Back">‹</button>' +
    (s.started_at ? '<span class="wk-timer" id="wkTimer">0:00</span>' : button('▶ Start timer', 'startTimer', s.sessionId, 'wk-start')) +
    (finished ? '<span class="tag">Finished</span>' : button('Finish', 'finishWorkout', s.sessionId, 'primary wk-finish')) + '</div>' +
    (st.rest ? '<div class="wk-rest"><span>Rest <b id="wkRest">0:00</b></span>' + button('+15 s', 'restAdd', '') + button('Skip', 'restSkip', '') + '</div>' : '') +
    '<div class="wk-title"><h1>' + esc(w.label + (w.focus ? ' · ' + w.focus : '')) + '</h1><p class="muted">' + (coach ? esc(client(s.clientId)?.name) + ' · ' : '') + esc(niceDate(s.date)) + ' · ' + p.done + ' of ' + p.total + ' sets completed</p></div>' +
    '<p class="notice"><b>' + titleCase(w.dayType) + '</b> · ' + esc(w.reason) + (w.missing ? ' ' + button('Pre-workout check-in', 'checkIn', s.sessionId, 'primary') : '') + '</p>';
}
function wkTabs(s, w) {
  const st = wk(s.sessionId), m = metaOf(s), warm = warmupFor(planFor(s) || w);
  const warmDone = warm.length && warm.every(x => (m.warm || []).includes(x.n));
  const tab = (key, label, sub, ok) => '<button type="button" class="wk-tab' + (String(st.tab) === String(key) ? ' on' : '') + '" data-action="wkTab" data-id="' + key + '"><b>' + esc(label) + '</b><small>' + esc(sub) + '</small>' + (ok ? '<i class="ok">✓</i>' : '') + '</button>';
  return '<div class="wk-tabs">' + tab('w', 'Warm', 'up', warmDone) +
    w.exercises.map((e, i) => { const n = setCount(s, e), d = logsOf(s, e.exercise).filter(l => l.done).length; return tab(i, String(i + 1), e.exercise.replace(/^(Dumbbell|Kettlebell|Barbell|Bench-supported|Half-kneeling|Supported|Standing) /i, '').slice(0, 10), n && d >= n); }).join('') +
    tab('c', 'Cool', 'down', (m.cool || []).length > 0) + (S.mode === 'coach' && planRef(s) ? '<button type="button" class="wk-tab add" data-action="wkAdd" data-id="' + s.sessionId + '" aria-label="Add exercise">+</button>' : '') + '</div>';
}
function warmPanel(s, w) {
  const day = planFor(s) || w, list = warmupFor(day), m = metaOf(s), coach = S.mode === 'coach';
  return '<section class="card wk-card"><div class="row spread"><h2>Warm-up</h2><small class="muted">' + (m.warm || []).length + ' of ' + list.length + ' done</small></div>' +
    '<p class="muted">Start with 3 minutes of easy movement (walk, march or bike), then:</p>' +
    list.map((x, i) => { const on = (m.warm || []).includes(x.n), type = WARM.mobility.some(y => y.n === x.n) ? 'Mobility' : 'Activation';
      return '<div class="wk-item' + (on ? ' done' : '') + '"><span><b>' + esc(x.n) + '</b><br><small>' + esc(type) + (x.p ? ' · ' + esc(x.p) : '') + ' · <a href="' + esc(yt(x.n)) + '" target="_blank" rel="noopener noreferrer">Demo ↗</a></small></span>' +
        '<span class="row">' + (coach && planRef(s) ? button('⇄', 'warmSwitch', i, 'icon') : '') + '<button type="button" class="circ' + (on ? ' on' : '') + '" data-action="warmDone" data-id="' + esc(x.n) + '" aria-label="' + esc(x.n) + ' done">✓</button></span></div>'; }).join('') +
    '<div class="row" style="margin-top:12px">' + button('All done → first exercise', 'warmAll', s.sessionId, 'primary') + '</div></section>';
}
function coolPanel(s, w) {
  const day = planFor(s) || w, m = metaOf(s), mode = m.cooldownMode || day.cooldownMode || (serviceOf(s) === online ? 'exercises' : 'passive');
  const areas = coolAreas(day), done = m.cool || [];
  const items = areas.map(a => mode === 'passive'
    ? { k: a, t: a === 'Breathing' ? 'Guided breathing' : 'Coach-assisted ' + a.toLowerCase() + ' stretch', p: a === 'Breathing' ? '1 min, slow nasal breathing' : '30–45 sec per side, mild tension only' }
    : { k: a, t: STRETCH[a], p: a === 'Breathing' ? '1 min: in 4, hold 4, out 4, hold 4' : '30–45 sec per side', demo: true });
  return '<section class="card wk-card"><div class="row spread"><h2>Cool-down</h2><div class="seg">' +
    '<button type="button" class="' + (mode === 'passive' ? 'on' : '') + '" data-action="coolMode" data-id="passive">Passive (coach)</button><button type="button" class="' + (mode === 'exercises' ? 'on' : '') + '" data-action="coolMode" data-id="exercises">Exercises</button></div></div>' +
    '<p class="muted">' + (mode === 'passive' ? 'Coach stretches the client. Keep it gentle, no bouncing, stop if anything pinches.' : 'Client does these stretches. Breathe slowly into each one.') + '</p>' +
    items.map(x => { const on = done.includes(x.k); return '<div class="wk-item' + (on ? ' done' : '') + '"><span><b>' + esc(x.t) + '</b><br><small>' + esc(x.p) + (x.demo ? ' · <a href="' + esc(yt(x.t)) + '" target="_blank" rel="noopener noreferrer">Demo ↗</a>' : '') + '</small></span>' +
      '<button type="button" class="circ' + (on ? ' on' : '') + '" data-action="coolDone" data-id="' + esc(x.k) + '" aria-label="' + esc(x.t) + ' done">✓</button></div>'; }).join('') +
    '<div class="row" style="margin-top:12px">' + (s.finished_at || s.status === 'done' ? '' : button('Finish workout', 'finishWorkout', s.sessionId, 'primary')) + '</div></section>';
}
function exPanel(s, w, i) {
  const e = w.exercises[i]; if (!e) return '';
  const unit = unitFor(s, e.exercise), st = wk(s.sessionId), t = st.exT[e.exercise], coach = S.mode === 'coach', lib = libInfo(e), m = metaOf(s);
  const url = safeURL(e.videoURL) || safeURL(lib.videoURL), n = setCount(s, e);
  const step = Math.max(1, Math.min(2.5, number(S.ws?.load_step, 2.5)));
  if (e.skip) return '<section class="card wk-card"><h2>' + esc(e.exercise) + '</h2><p class="notice">Held for coach review today because of the reported pain.</p></section>';
  return '<section class="card wk-card"><div class="wk-exhead"><div><h2>' + esc((e.group ? e.group + ' · ' : '') + e.exercise) + '</h2><p class="muted">' + esc([e.movementPattern, lib.target_muscles, e.equipment || 'Bodyweight'].filter(Boolean).join(' · ')) + '</p></div>' +
    '<div class="row">' + (url ? '<a class="wk-play" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer" aria-label="Demo video">▶</a>' : '') + (coach && planRef(s) ? button('⋯', 'wkMenu', i, 'icon') : '') + '</div></div>' +
    '<div class="row pills"><span class="pill">' + (e.repMin === e.repMax ? e.repMin : e.repMin + '–' + e.repMax) + (e.timed ? ' sec' : ' reps') + '</span>' +
    (e.loaded ? '<span class="pill">+' + step + ' kg increment</span>' : '') + '<span class="pill">' + duration(number(e.rest)) + ' rest</span><span class="pill">' + esc(loadText(e)) + '</span></div>' +
    (e.methodNote || e.method ? '<p class="muted"><small>' + esc(e.method || '') + '</small></p>' : '') +
    '<div class="row spread" style="margin:10px 0"><div class="seg" role="group" aria-label="Weight unit">' + ['kg', 'lb', 'bw'].map(u => '<button type="button" class="' + (unit === u ? 'on' : '') + '" data-action="unit" data-id="' + i + '|' + u + '">' + (u === 'lb' ? 'lbs' : u === 'bw' ? 'BW' : 'kg') + '</button>').join('') + '</div>' +
    '<button type="button" class="wk-sw' + (t?.start ? ' on' : '') + '" data-action="exTimer" data-id="' + i + '" aria-label="Exercise stopwatch">⏱ <span data-ext="' + esc(e.exercise) + '">' + duration(((t?.elapsed || 0) + (t?.start ? Date.now() - t.start : 0)) / 1000) + '</span></button></div>' +
    '<div class="wk-table"><span class="hd">Set</span><span class="hd">' + (unit === 'bw' ? 'Load' : unit === 'lb' ? 'Lbs' : 'Kg') + '</span><span class="hd">' + (e.timed ? 'Sec' : 'Reps') + ' · RPE</span><span class="hd">e1RM</span><span class="hd">Done</span></div>' +
    Array.from({ length: n }, (_, j) => setRow(s, e, i, j + 1, unit)).join('') +
    '<div class="row" style="justify-content:center;margin:8px 0">' + button('+ Add set', 'addSet', i, 'linkbtn') + '</div>' +
    '<label>Exercise notes (optional)<textarea data-exnote="' + esc(e.exercise) + '" maxlength="500" placeholder="e.g. felt strong today, could add a set">' + esc((m.notes || {})[e.exercise] || '') + '</textarea></label>' +
    ((e.instructions || lib.instructions) ? '<details><summary>How to do it</summary><p>' + esc(e.instructions || lib.instructions) + '</p><p><small>' + esc(e.tempo) + ' · Easier: ' + esc(e.regression) + ' · Harder: ' + esc(e.progression) + '</small></p></details>' : '') +
    '<div class="row spread" style="margin-top:12px">' + button('‹ ' + (i ? w.exercises[i - 1].exercise : 'Warm-up'), 'wkTab', i ? i - 1 : 'w') + button((i < w.exercises.length - 1 ? w.exercises[i + 1].exercise : 'Cool-down') + ' ›', 'wkTab', i < w.exercises.length - 1 ? i + 1 : 'c', 'primary') + '</div></section>';
}
function workoutView(id) {
  const s = session(id); if (!s) return empty('Session not found.');
  const w = workout(s), coach = S.mode === 'coach';
  if (!w) return head('Workout', niceDate(s.date)) + empty(coach ? 'No program covers this session. Generate a block, then edit the session to attach it.' : 'Your coach hasn’t published this workout yet.');
  const st = wk(id);
  if (st.tab !== 'w' && st.tab !== 'c' && !w.exercises[st.tab]) st.tab = 'w';
  return '<div class="wk">' + wkHeader(s, w) + wkTabs(s, w) + (st.tab === 'w' ? warmPanel(s, w) : st.tab === 'c' ? coolPanel(s, w) : exPanel(s, w, Number(st.tab))) + '</div>';
}
function updateClocks() {
  const r = route(); if (r.name !== 'workout') return;
  const s = session(r.id); if (!s) return; const st = wk(r.id), now = Date.now();
  if ($('wkTimer') && s.started_at) $('wkTimer').textContent = duration(((s.finished_at ? Date.parse(s.finished_at) : now) - Date.parse(s.started_at)) / 1000);
  if (st.rest) {
    const left = Math.ceil((st.rest.end - now) / 1000);
    if ($('wkRest')) $('wkRest').textContent = duration(Math.max(0, left));
    if (left <= 0 && !st.rest.buzzed) { st.rest.buzzed = true; try { navigator.vibrate?.([200, 100, 200]); } catch { /* not supported */ } notify('Rest done. Next set!'); setTimeout(() => { if (st.rest?.buzzed) { st.rest = null; if (!busy()) render(); } }, 3000); }
  }
  document.querySelectorAll('[data-ext]').forEach(el => { const t = st.exT[el.dataset.ext]; if (t) el.textContent = duration(((t.elapsed || 0) + (t.start ? now - t.start : 0)) / 1000); });
}
setInterval(updateClocks, 500);
async function recordSet(row, done) {
  const s = session(route().id), w = workout(s), [ei, setNo] = row.dataset.set.split('-').map(Number), e = w?.exercises[ei];
  if (!e) return;
  const unit = unitFor(s, e.exercise), wIn = row.querySelector('[data-log=w]'), rIn = row.querySelector('[data-log=reps]'), pIn = row.querySelector('[data-log=rpe]');
  if ((wIn && !wIn.checkValidity()) || !rIn.checkValidity()) throw new Error('Check the weight and reps for this set.');
  const entered = unit === 'bw' ? null : (wIn.value === '' ? null : number(wIn.value)), reps = rIn.value === '' ? null : number(rIn.value), rpe = pIn.value === '' ? null : number(pIn.value);
  if (done && reps === null) throw new Error('Enter reps or seconds first.');
  const kg = unit === 'bw' ? 0 : entered == null ? null : unit === 'lb' ? round(entered * LB) : entered;
  const prior = D.logs.filter(l => l.done && l.clientId === s.clientId && l.exercise === e.exercise && !(l.sessionId === s.sessionId && number(l.setNo) === setNo));
  const rec = { workspace_id: s.workspace_id, client_id: s.clientId, session_id: s.sessionId, exercise: e.exercise, set_no: setNo, weight_kg: kg, weight_entered: entered, unit, reps, rpe,
    rir: rpe ? Math.max(0, Math.round(10 - rpe)) : null, done, logged_by: S.user.id, logged_at: new Date().toISOString() };
  let saved;
  try { saved = await q(sb.from('coachpilot_workout_logs').upsert(rec, { onConflict: 'session_id,exercise,set_no' }).select().single()); }
  catch (err) {
    if (!/connection|internet|fetch/i.test(err.message)) throw err;
    queueLog(rec); saved = { ...rec, id: 'pending-' + rec.session_id + rec.exercise + rec.set_no };
    notify('No signal. This set is saved on your phone and will upload automatically.', true);
  }
  const m = mapLog(saved), k = D.logs.findIndex(l => l.sessionId === m.sessionId && l.exercise === m.exercise && number(l.setNo) === setNo);
  if (k >= 0) D.logs[k] = m; else D.logs.push(m);
  if (done) {
    if (!s.started_at) saveMeta(s, null, new Date().toISOString()).catch(() => {});
    wk(s.sessionId).rest = { end: Date.now() + number(e.rest, 60) * 1000 };
    if (!e.timed && number(kg) > 0 && prior.length && (number(kg) > Math.max(...prior.map(l => number(l.weightKg))) || oneRM({ weightKg: kg, reps }) > Math.max(...prior.map(oneRM))))
      notify('🏆 New personal record on ' + e.exercise + '!');
  }
}
function finishDialog(id) {
  const s = session(id), w = workout(s), p = progress(s, w), coach = S.mode === 'coach';
  const logs = D.logs.filter(l => l.sessionId === id && l.done), vol = Math.round(logs.reduce((t, l) => t + number(l.weightKg) * number(l.reps), 0));
  const mins = s.started_at ? Math.round((Date.now() - Date.parse(s.started_at)) / 60000) : null;
  const charge = coach && s.status === 'booked' && serviceOf(s) !== online;
  modal('Finish workout?', '<div class="stats"><div class="card stat"><small>Time</small><b>' + (mins != null ? mins + ' min' : '—') + '</b></div><div class="card stat"><small>Sets</small><b>' + p.done + '/' + p.total + '</b></div><div class="card stat"><small>Volume</small><b>' + vol + ' kg</b></div></div>' +
    (p.done < p.total ? '<p class="notice">' + (p.total - p.done) + ' sets not ticked. They stay unlogged.</p>' : '') + (charge ? '<p>This checks in the session and uses <b>1 ' + esc(serviceOf(s)) + ' credit</b> (' + credits(s.clientId, serviceOf(s)) + ' left now).</p>' : ''), async () => {
    if (coach) { if (s.status === 'booked') await q(sb.from('coachpilot_sessions').update({ status: 'done' }).eq('id', id)); }
    else if (serviceOf(s) === online) await q(sb.rpc('cp_client_finish_workout', { sid: id }));
    else await q(sb.rpc('cp_client_confirm', { sid: id }));
    await saveMeta(s, null, s.started_at ? null : new Date().toISOString(), new Date().toISOString());
    await loadAll(); notify('Great work! Workout saved. 💪'); go(coach ? 'today' : 'workouts');
  }, 'Finish workout');
}
function wkMenu(s, i) {
  const ref = planRef(s); if (!ref) return;
  const r = ref.b.id + ':' + ref.di + ':' + i, e = workout(s).exercises[i];
  const d = modal(e.exercise, '<p class="muted">Changes here also update the program for next sessions.</p><div class="wk-menu">' +
    button('⇄ Switch exercise', 'swap', r) + button('✎ Change sets, reps or load', 'editExercise', r) + (i ? button('↑ Move earlier', 'moveUp', r) : '') +
    (i < workout(s).exercises.length - 1 ? button('↓ Move later', 'moveDown', r) : '') + button('🗑 Delete exercise', 'deleteExercise', r, 'danger') + '</div>', null);
  d.querySelectorAll('button[data-action]').forEach(b => b.addEventListener('click', () => { if (d.open && !['swap', 'editExercise', 'deleteExercise'].includes(b.dataset.action)) d.close(); }));
}

const QKEY = 'cp-pending-logs';
function pendingLogs() { try { return JSON.parse(safeStorage.getItem(QKEY) || '[]'); } catch { return []; } }
function queueLog(rec) { const list = pendingLogs().filter(r => !(r.session_id === rec.session_id && r.exercise === rec.exercise && r.set_no === rec.set_no)); list.push(rec); safeStorage.setItem(QKEY, JSON.stringify(list)); }
async function flushLogs() {
  const list = pendingLogs(); if (!list.length || !S.user) return;
  try { await q(sb.from('coachpilot_workout_logs').upsert(list, { onConflict: 'session_id,exercise,set_no' })); safeStorage.removeItem(QKEY); notify(list.length + ' saved set' + (list.length > 1 ? 's' : '') + ' uploaded.'); }
  catch { /* still offline */ }
}
function checkInDialog(id) {
  const s = session(id), old = checkInFor(s) || {};
  modal('Pre-workout check-in', '<p class="muted">1 = low, 5 = high.</p><div class="fields">' + ['sleep', 'energy', 'soreness', 'stress'].map(k => select(titleCase(k) + ' (1–5)', k, [1, 2, 3, 4, 5], old[k] || 3)).join('') + '</div>' +
    area('Any pain or discomfort? (shared with coach only)', 'painNote', old.painNote), async f => {
    const v = Object.fromEntries(f);
    if (!s.started_at) await saveMeta(s, null, new Date().toISOString()).catch(() => {});
    await q(sb.from('coachpilot_check_ins').insert({ workspace_id: s.workspace_id, client_id: s.clientId, session_id: id, sleep: number(v.sleep), energy: number(v.energy), soreness: number(v.soreness), stress: number(v.stress), pain_note: textValue(v.painNote, 1000) || null }));
    await loadAll(); notify('Check-in saved. Workout timer started.');
  });
}

// ---------- Exercise library ----------
function libraryView() {
  const f = libraryFilter, coach = S.mode === 'coach';
  const list = D.exercises.filter(e => (!f.p || e.movementPattern === f.p) && (!f.q || (e.exercise + ' ' + e.target_muscles + ' ' + e.equipment).toLowerCase().includes(f.q.toLowerCase())));
  return head('Exercise library', list.length + ' exercises · tap one for instructions and a demo.', coach ? button('Add exercise', 'editLibrary', '', 'primary') : '') +
    '<div class="fields"><label>Search<input type="search" id="libSearch" value="' + esc(f.q) + '" placeholder="Name, muscle or equipment"></label><label>Movement pattern<select data-change="libPattern">' + options([['', 'All patterns'], ...patterns], f.p) + '</select></label></div>' +
    '<div class="grid">' + list.map(e => '<details class="card"><summary><b>' + esc(e.exercise) + '</b> <span class="tag">' + esc(e.movementPattern) + '</span>' + (e.gentle ? ' <span class="tag">gentle</span>' : '') + '</summary>' +
      '<p><b>Targets:</b> ' + esc(e.target_muscles || '—') + '<br><b>Equipment:</b> ' + esc(e.equipment || 'Bodyweight') + '</p><p>' + esc(e.instructions || '') + '</p><p><small>Easier: ' + esc(e.regression || '—') + ' · Harder: ' + esc(e.progression || '—') + (e.tags ? ' · Safe with: ' + esc(e.tags) + ' limitations' : '') + '</small></p>' +
      (safeURL(e.videoURL) ? '<p><a href="' + esc(safeURL(e.videoURL)) + '" target="_blank" rel="noopener noreferrer">Watch demo video ↗</a></p>' : '') +
      (coach && e.workspace_id ? button('Edit', 'editLibrary', e.id) : coach ? '<p class="muted"><small>Shared library exercise. Add your own version to change it.</small></p>' : '') + '</details>').join('') + '</div>';
}
function editLibrary(id) {
  const old = D.exercises.find(e => e.id === id) || {};
  modal(id ? 'Edit exercise' : 'Add exercise', '<div class="fields">' + field('Name', 'name', old.name, 'text', 'required maxlength="120"') + select('Movement pattern', 'pattern', patterns, old.movement_pattern) +
    field('Target muscles', 'muscles', old.target_muscles, 'text', 'maxlength="200"') + field('Easier option', 'regression', old.regression, 'text', 'maxlength="120"') + field('Harder option', 'progression', old.progression, 'text', 'maxlength="120"') + '</div>' +
    '<fieldset style="border:1px solid var(--line);border-radius:12px;margin:0 0 12px"><legend>Equipment needed</legend><div class="row">' + tools.map(t => '<label class="check"><input type="checkbox" name="equipment" value="' + t + '"' + ((old.equipment || '').includes(t) ? ' checked' : '') + '>' + t + '</label>').join('') + '</div></fieldset>' +
    '<fieldset style="border:1px solid var(--line);border-radius:12px;margin:0 0 12px"><legend>Safe for clients with</legend><div class="row"><label class="check"><input type="checkbox" name="tags" value="knee"' + ((old.tags || '').includes('knee') ? ' checked' : '') + '>Knee limitations</label><label class="check"><input type="checkbox" name="tags" value="back"' + ((old.tags || '').includes('back') ? ' checked' : '') + '>Back limitations</label><label class="check"><input type="checkbox" name="gentle"' + (old.gentle ? ' checked' : '') + '>Gentle (other limitations)</label></div></fieldset>' +
    area('Instructions', 'instructions', old.instructions, 2000) + field('HTTPS video demo link', 'video', old.video_url, 'url', 'maxlength="500"'), async f => {
    const v = Object.fromEntries(f);
    if (v.video && !safeURL(v.video)) throw new Error('Use an HTTPS video link.');
    const row = { workspace_id: S.ws.id, name: textValue(v.name, 120), movement_pattern: v.pattern, target_muscles: textValue(v.muscles, 200), regression: textValue(v.regression, 120), progression: textValue(v.progression, 120),
      equipment: f.getAll('equipment'), tags: f.getAll('tags'), gentle: f.get('gentle') === 'on', instructions: textValue(v.instructions, 2000), video_url: safeURL(v.video) || null };
    if (id) await q(sb.from('coachpilot_exercises').update(row).eq('id', id)); else await q(sb.from('coachpilot_exercises').insert(row));
    await loadAll(); notify('Exercise saved.');
  });
}

// ---------- Habits (coach and client) ----------
function habitsView(id) {
  const coach = S.mode === 'coach';
  if (coach && !D.clients.length) return head('Habits', 'Daily habits per client.') + empty('Add a client first.');
  if (coach) selected = id || selected || D.clients[0].clientId;
  const cid = coach ? selected : S.me.id;
  const habits = D.habits.filter(h => h.client_id === cid && h.active);
  const dates = Array.from({ length: 7 }, (_, i) => shift(habitWeek, i)), today = manilaDate();
  const status = (h, d) => D.habitLogs.find(l => l.habit_id === h.id && l.log_date === d)?.status || 0;
  const total = habits.length * dates.filter(d => d <= today).length, done = habits.reduce((t, h) => t + dates.filter(d => status(h, d) === 1).length, 0);
  return head('Habit tracker', 'Tap a square: ✓ done · × missed · blank not logged.', coach ? '<div class="row" style="align-items:end">' + clientPicker(cid, 'pickHabitClient') + button('Edit habits', 'editHabits', cid) + '</div>' : '') +
    '<div class="row spread" style="margin-bottom:10px">' + button('← Previous week', 'habitWeek', '-7') + '<b>Week of ' + esc(niceDate(habitWeek)) + '</b>' + button('Next week →', 'habitWeek', '7') + '</div>' +
    '<section class="card">' + (habits.length ? '<div class="habits"><b>Habit</b>' + dates.map(d => '<small' + (d === today ? ' style="font-weight:800;color:var(--ink)"' : '') + '>' + esc(niceDate(d).split(',')[0]) + '<br>' + d.slice(8) + '</small>').join('') +
      habits.map(h => '<span>' + esc(h.name) + '</span>' + dates.map(d => { const v = status(h, d); return '<button type="button" class="cell s' + v + '" data-action="habitCell" data-id="' + esc(h.id + '|' + d) + '" aria-label="' + esc(h.name + ' ' + d + ' ' + ['not logged', 'done', 'missed'][v]) + '"' + (d > today ? ' disabled' : '') + '>' + (v === 1 ? '✓' : v === 2 ? '×' : '') + '</button>'; }).join('')).join('') + '</div>' +
      '<p class="line">' + done + ' of ' + total + ' logged days done this week</p><div class="bar"><i style="width:' + (total ? Math.round(done / total * 100) : 0) + '%"></i></div>'
      : empty(coach ? 'No habits yet. Use “Edit habits” to add them.' : 'Your coach hasn’t set habits yet.')) + '</section>';
}
async function habitCell(ref) {
  const [hid, date] = ref.split('|'), h = D.habits.find(x => x.id === hid); if (!h) return;
  const cur = D.habitLogs.find(l => l.habit_id === hid && l.log_date === date), next = ((cur?.status || 0) + 1) % 3;
  if (next === 0) await q(sb.from('coachpilot_habit_logs').delete().eq('habit_id', hid).eq('log_date', date));
  else await q(sb.from('coachpilot_habit_logs').upsert({ habit_id: hid, workspace_id: h.workspace_id, client_id: h.client_id, log_date: date, status: next }));
  D.habitLogs = D.habitLogs.filter(l => !(l.habit_id === hid && l.log_date === date)); if (next) D.habitLogs.push({ habit_id: hid, log_date: date, status: next, client_id: h.client_id });
}
function editHabits(cid) {
  const current = D.habits.filter(h => h.client_id === cid && h.active);
  modal('Edit habits', area('One habit per line (up to 10)', 'names', (current.length ? current.map(h => h.name) : defaultHabits).join('\n'), 900), async f => {
    const names = [...new Set(String(f.get('names')).split('\n').map(x => textValue(x, 80)).filter(Boolean))].slice(0, 10);
    const keep = new Map(current.map(h => [h.name, h]));
    for (const h of current) if (!names.includes(h.name)) await q(sb.from('coachpilot_habits').update({ active: false }).eq('id', h.id));
    for (const [i, n] of names.entries()) { if (keep.has(n)) await q(sb.from('coachpilot_habits').update({ sort: i }).eq('id', keep.get(n).id)); else await q(sb.from('coachpilot_habits').insert({ workspace_id: S.ws.id, client_id: cid, name: n, sort: i })); }
    await loadAll(); notify('Habits saved.');
  });
}

// ---------- Progress & historical lifts ----------
function progressView(id, asPage) {
  const logs = D.logs.filter(l => l.clientId === id && l.done && number(l.weightKg) > 0 && number(l.reps) > 0);
  const byEx = new Map();
  for (const l of logs) { const s = session(l.sessionId); const d = s?.date || String(l.logged_at).slice(0, 10); const x = byEx.get(l.exercise) || { best: 0, e1: 0, last: '', count: 0, first: null };
    x.best = Math.max(x.best, number(l.weightKg)); x.e1 = Math.max(x.e1, oneRM(l)); x.count++; if (d > x.last) x.last = d; if (!x.first || d < x.first.d) x.first = { d, e1: oneRM(l) }; byEx.set(l.exercise, x); }
  for (const h of D.hist.filter(h => h.client_id === id && number(h.weight_kg) > 0 && number(h.reps) > 0)) {
    const l = { weightKg: h.weight_kg, reps: h.reps }, d = h.lift_date, x = byEx.get(h.exercise) || { best: 0, e1: 0, last: '', count: 0, first: null };
    x.best = Math.max(x.best, number(h.weight_kg)); x.e1 = Math.max(x.e1, oneRM(l)); x.count++; if (d > x.last) x.last = d; if (!x.first || d < x.first.d) x.first = { d, e1: oneRM(l) }; byEx.set(h.exercise, x);
  }
  const rows = [...byEx.entries()].sort((a, b) => b[1].last.localeCompare(a[1].last));
  const done = D.sessions.filter(s => s.clientId === id && s.status === 'done').length, charged = D.sessions.filter(s => s.clientId === id && ['done', 'no-show', 'late-cancel'].includes(s.status)).length;
  const maxE1 = Math.max(1, ...rows.map(r => r[1].e1));
  return (asPage ? head('My progress', 'Your strength and attendance, updated after every logged set.') : '') +
    '<section class="card"><h2>Strength & attendance</h2><div class="grid" style="margin-bottom:10px"><div class="stat"><small>Sessions attended</small><b>' + done + '</b></div><div class="stat"><small>Attendance rate</small><b>' + (charged ? Math.round(done / charged * 100) + '%' : '—') + '</b></div><div class="stat"><small>Lifts tracked</small><b>' + rows.length + '</b></div></div>' +
    (rows.length ? '<div class="scroll"><table><thead><tr><th>Exercise</th><th class="n">Best kg</th><th class="n">Est. 1RM</th><th class="n">Change</th><th>Last done</th><th style="width:25%">Strength</th></tr></thead><tbody>' +
      rows.map(([n, x]) => { const ch = x.first ? round(x.e1 - x.first.e1) : 0; return '<tr><td>' + esc(n) + '</td><td class="n">' + x.best + '</td><td class="n">' + x.e1 + '</td><td class="n">' + (ch > 0 ? '+' : '') + ch + '</td><td>' + esc(x.last) + '</td><td><div class="bar"><i style="width:' + Math.round(x.e1 / maxE1 * 100) + '%"></i></div></td></tr>'; }).join('') + '</tbody></table></div>'
      : '<p class="muted">No weighted sets logged yet. Lifts appear here after the first workout.</p>') + '</section>';
}

// ---------- Settings (coach) ----------
function settingsView() {
  const w = S.ws;
  return head('Settings', 'Business details, security and backups.') + '<div class="grid">' +
    '<section class="card"><h2>Business</h2><form id="wsSettings"><div class="fields">' + field('Business name', 'name', w.name, 'text', 'required maxlength="120"') + field('Coach mobile', 'coach_mobile', w.coach_mobile, 'tel', 'maxlength="40"') +
      field('Coach email', 'coach_email', w.coach_email, 'email', 'maxlength="200"') + field('Load increase (kg)', 'load_step', w.load_step, 'number', 'min="0.5" max="5" step="0.25" required') + '</div><button class="primary">Save</button></form></section>' +
    '<section class="card"><h2>Account & security</h2><p>Signed in as ' + esc(S.user.email) + '</p><div class="row">' + button('Change password', 'changePassword') + button('Sign out', 'signOut', '', 'danger') + '</div>' +
      '<p class="line muted"><small>Every table is protected by Row Level Security. Coaches only see their own workspace; clients only see their own records and never see coach-only notes.</small></p></section>' +
    aiSettingsCard() + '<section class="card"><h2>Backup</h2><p>Download a copy of every record in your workspace (clients, notes, programs, sessions, logs, credits, habits).</p><p class="muted"><small>Contains private client information. Keep it in a private folder.</small></p>' + button('Download backup (JSON)', 'backup', '', 'primary') + '</section>' +
    '<section class="card"><h2>Recent activity</h2><div id="audit"><button type="button" data-action="loadAudit">Show audit log</button></div></section>' +
    '<section class="card"><h2>Platform plans</h2><p>Private beta: every feature unlocked, unlimited clients. Subscriptions and payments are not active.</p><p class="muted">Plan: ' + esc(w.plan) + '</p></section></div>';
}
async function backup() {
  const ws = S.ws.id, tables = ['coachpilot_clients', 'coachpilot_client_private', 'coachpilot_programs', 'coachpilot_sessions', 'coachpilot_workout_logs', 'coachpilot_check_ins', 'coachpilot_credit_ledger', 'coachpilot_habits', 'coachpilot_habit_logs', 'coachpilot_exercises'];
  const out = { schema: 'coachpilot-backup-v1', exported_at: new Date().toISOString(), workspace: S.ws };
  for (const t of tables) out[t] = await q(sb.from(t).select('*').eq('workspace_id', ws));
  download(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }), 'coachpilot-backup-' + manilaDate() + '.json');
  notify('Backup downloaded.');
}

// ---------- Client views ----------
function clientHome() {
  const c = client(S.me.id), today = manilaDate();
  const upcoming = ordered(D.sessions.filter(s => s.date >= today && s.status === 'booked')).slice(0, 4);
  const approved = blocks(c.clientId).filter(b => b.status === 'approved');
  const habits = D.habits.filter(h => h.active), status = h => D.habitLogs.find(l => l.habit_id === h.id && l.log_date === today)?.status || 0;
  const balances = services.filter(p => p !== online && D.ledger.some(r => r.service === p));
  const unread = D.messages.filter(m => m.from_coach && !m.read_at).length, wk = mondayOf(today), checkedIn = D.weekly.some(w => w.week_start === wk);
  const t = D.targets[0] || {}, tot = dayTotals(c.clientId, today);
  return '<h1>Hi, ' + esc(c.name.split(' ')[0]) + '!</h1><p class="muted">Small steps. Stronger you.</p>' +
    '<div class="goal"><small>Your goal</small><b>' + esc(c.goal || 'Your coach will set this with you') + '</b></div>' +
    ((unread || !checkedIn) ? '<div class="row" style="margin-bottom:12px">' + (unread ? button('💬 ' + unread + ' new message' + (unread > 1 ? 's' : '') + ' from your coach', 'goChatSelf', '', 'primary') : '') + (!checkedIn ? button('📝 Do this week’s check-in', 'weeklyForm', c.clientId, unread ? '' : 'primary') : '') + '</div>' : '') +
    '<div class="grid">' +
    '<section class="card"><h2>Next sessions</h2>' + (upcoming.map(s => '<div class="list-row"><span><b>' + esc(niceDate(s.date)) + '</b> · ' + timeText(s.time) + '<br><small>' + esc(s.dayLabel || serviceOf(s)) + (s.client_confirmed_at ? ' · confirmed' : '') + '</small></span>' + (planFor(s) ? button('Open', 'openWorkout', s.sessionId, 'primary') : '') + '</div>').join('') || '<p class="muted">No upcoming sessions booked.</p>') + '</section>' +
    '<section class="card"><h2>Session credits</h2>' + (balances.map(p => '<div class="list-row"><span>' + esc(p) + '</span><b>' + credits(c.clientId, p) + ' left</b></div>').join('') || '<p class="muted">No package recorded yet.</p>') + '</section>' +
    '<section class="card"><h2>Today’s habits</h2>' + (habits.map(h => '<div class="list-row"><span>' + esc(h.name) + '</span><button type="button" class="' + (status(h) === 1 ? 'primary' : '') + '" data-action="habitDone" data-id="' + esc(h.id) + '">' + (status(h) === 1 ? 'Done ✓' : 'Done') + '</button></div>').join('') || '<p class="muted">No habits yet.</p>') + '</section>' +
    '<section class="card"><h2>Nutrition today</h2><p>' + (tot.protein_g || 0) + (t.protein_g ? ' / ' + t.protein_g : '') + ' g protein · ' + (tot.water_ml || 0) + (t.water_ml ? ' / ' + t.water_ml : '') + ' ml water</p><div class="row">' + button('Log food', 'mealDialog', c.clientId, 'primary') + button('+250 ml water', 'water', c.clientId) + '</div></section>' +
    '<section class="card"><h2>Program</h2>' + (approved.length ? '<p>Block ' + approved.at(-1).blockNumber + ' · ' + approved.at(-1).weeks + ' weeks</p>' + button('View my program', 'goProgram', '', 'primary') : '<p class="muted">Your coach is preparing your program.</p>') + '</section>' +
    '</div>';
}
function clientProgram() {
  const c = client(S.me.id), list = blocks(c.clientId).filter(b => b.status === 'approved').reverse();
  if (!list.length) return head('My program', '') + empty('Your coach hasn’t published a program yet.');
  return head('My program', 'Your complete weekly plan. Tap “Demo video” to see each exercise.') + '<div class="goal"><small>Your goal</small><b>' + esc(c.goal || '') + '</b></div>' +
    list.map((b, idx) => { const plan = definition(b); return '<details class="card"' + (!idx ? ' open' : '') + '><summary><b>Block ' + b.blockNumber + '</b> · from ' + esc(niceDate(b.startDate)) + ' · ' + b.weeks + ' weeks</summary><p>' + esc(plan.blockGoal) + '</p>' + button('Download / print', 'printProgram', b.id) +
      '<div class="grid" style="margin-top:12px">' + plan.days.map(day => '<section class="card"><div class="row spread"><h3>' + esc(day.label + (day.focus ? ' · ' + day.focus : '')) + '</h3>' + (!idx ? button('Start workout', 'startWorkout', b.blockNumber + '|' + day.label, 'primary') : '') + '</div><p><small>' + esc(day.warmup) + '</small></p>' +
        day.exercises.map(e => '<div class="line"><strong>' + esc((e.group ? e.group + ' · ' : '') + e.exercise) + '</strong><p>' + esc(prescription(e)) + ' · ' + esc(e.rest) + ' sec rest' + demo(e) + '</p><small>' + esc(e.tempo) + '</small>' + ((e.instructions || libInfo(e).instructions) ? '<details><summary>How to do it</summary><p>' + esc(e.instructions || libInfo(e).instructions) + '</p></details>' : '') + '</div>').join('') +
        '<p class="line"><small>' + esc(day.cooldown) + '</small></p></section>').join('') + '</div></details>'; }).join('');
}
function clientWorkouts() {
  const rows = ordered(D.sessions.filter(s => s.status !== 'cancelled')).reverse().slice(0, 40);
  return head('Workouts', 'Open a session to see the workout and log your weights, reps and RPE.') +
    (rows.map(s => '<div class="card row spread"><span><b>' + esc(niceDate(s.date)) + '</b> · ' + timeText(s.time) + ' · <span class="tag">' + esc(s.status) + '</span><br><small>' + esc(s.dayLabel || serviceOf(s)) + '</small></span>' + (planFor(s) ? button('Open workout', 'openWorkout', s.sessionId, s.date === manilaDate() ? 'primary' : '') : '<small class="muted">No workout</small>') + '</div>').join('') || empty('No sessions yet.'));
}
function accountView() {
  return head('Account', '') + '<section class="card"><p>Signed in as ' + esc(S.user.email) + '</p><p class="muted">Coach: ' + esc(S.ws?.name || '') + (S.ws?.coach_mobile ? ' · ' + esc(S.ws.coach_mobile) : '') + '</p><div class="row">' + button('Change password', 'changePassword') + button('Sign out', 'signOut', '', 'danger') + '</div></section>' + libraryView();
}

// ---------- V0.8 · Past lifts (quick add + paste parser) ----------
const normName = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const liftAliases = { ohp: 'Overhead press', rdl: 'Romanian deadlift', 'db rdl': 'Dumbbell Romanian deadlift', 'kb sumo': 'Kettlebell sumo deadlift', bench: 'Bench press', pulldown: 'Lat pulldown', 'lat pull down': 'Lat pulldown', hammer: 'Hammer curl', curl: 'Bicep curl', curls: 'Bicep curl', lateral: 'Lateral raise', rear: 'Rear delt raise', row: 'Row', rows: 'Row' };
function matchExercise(raw) {
  const n = normName(raw); if (!n) return '';
  if (liftAliases[n]) return liftAliases[n];
  const lib = D.exercises.map(e => e.exercise);
  const exact = lib.find(x => normName(x) === n); if (exact) return exact;
  const known = [...new Set(D.hist.map(h => h.exercise))].find(x => normName(x) === n); if (known) return known;
  return titleCase(String(raw).trim().replace(/\s+/g, ' '));
}
const months = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const toKg = (w, unit) => unit === 'lb' ? round(w * 0.45359237) : w;
// Turns coach notes like "Nov 21: squat 30 kg ×12; deadlift 25 kg ×12. Dec 5 lb: row 15×12" into rows.
function parseLiftNotes(text, defaultYear, defaultDate) {
  const rows = [], skipped = [];
  let date = defaultDate, unit = 'kg';
  const segments = String(text || '').replace(/\r/g, '').split(/\n|;|\.\s+(?=[A-Z][a-z]{2,8}\.?\s+\d)|,\s+(?=[A-Z][a-z]{2,8}\.?\s+\d{1,2}\b)/);
  for (let seg of segments) {
    seg = seg.trim(); if (!seg) continue;
    const my = seg.match(/^([A-Za-z]{3,9})\.?\s+(\d{4})\b\s*((?:kg|kgs|lb|lbs)\b)?\s*[:\-–]?\s*/);
    if (my && (months[my[1].toLowerCase().slice(0, 4)] || months[my[1].toLowerCase().slice(0, 3)])) {
      const m = months[my[1].toLowerCase().slice(0, 4)] || months[my[1].toLowerCase().slice(0, 3)];
      date = my[2] + '-' + String(m).padStart(2, '0') + '-01'; if (my[3]) unit = /lb/i.test(my[3]) ? 'lb' : 'kg';
      seg = seg.slice(my[0].length).trim();
    }
    const dm = !my && (seg.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:,?\s*(\d{4}))?\b\s*((?:kg|kgs|lb|lbs)\b)?\s*[:\-–]?\s*/) ||
      seg.match(/^(\d{4})-(\d{2})-(\d{2})\s*[:\-–]?\s*/) || seg.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\s*[:\-–]?\s*/));
    if (dm) {
      let y, m, d;
      if (/^\d{4}-/.test(dm[0])) { y = +dm[1]; m = +dm[2]; d = +dm[3]; }
      else if (/^\d/.test(dm[0])) { m = +dm[1]; d = +dm[2]; y = dm[3] ? (+dm[3] < 100 ? 2000 + +dm[3] : +dm[3]) : 0; }
      else { m = months[dm[1].toLowerCase().slice(0, 4)] || months[dm[1].toLowerCase().slice(0, 3)]; d = +dm[2]; y = dm[3] ? +dm[3] : 0; }
      if (m && d >= 1 && d <= 31) {
        if (!y) { y = number(defaultYear, new Date().getFullYear()); const guess = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); if (guess > manilaDate()) y -= 1; }
        date = y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
        if (dm[4]) unit = /lb/i.test(dm[4]) ? 'lb' : 'kg';
        seg = seg.slice(dm[0].length).trim();
      }
    }
    const ctx = seg.match(/^(kg|kgs|lb|lbs)\s*:\s*/i); if (ctx) { unit = /lb/i.test(ctx[1]) ? 'lb' : 'kg'; seg = seg.slice(ctx[0].length); }
    if (!seg) continue;
    for (const part of seg.split(/,\s*(?=[A-Za-z])/)) {
      const p = part.trim(); if (!p) continue;
      const segUnit = /\blbs?\b/i.test(p) ? 'lb' : /\bkgs?\b/i.test(p) ? 'kg' : unit;
      const setsM = p.match(/(\d+)\s*sets?\b/i);
      let name = '', w = null, reps = null, sets = setsM ? +setsM[1] : null, bw = false, m;
      if ((m = p.match(/^(.*?)\s*(\d+)\s*[x×]\s*(\d+)\s*(?:reps?)?\s*(?:@|at)\s*(\d+(?:\.\d+)?)\s*(kg|kgs|lb|lbs)?/i))) { name = m[1]; sets = +m[2]; reps = +m[3]; w = +m[4]; }
      else if ((m = p.match(/^(.*?)\s*(bw|bodyweight|\d+(?:\.\d+)?)\s*(kg|kgs|lb|lbs)?\s*(?:each\s*)?[x×*]\s*(\d+)(?:\s*[x×*]\s*(\d+))?/i))) {
        name = m[1]; if (/^b/i.test(m[2])) bw = true; else w = +m[2]; reps = +m[4]; if (m[5]) sets = +m[5];
      } else if ((m = p.match(/^(.*?)\s*[x×]\s*(\d+)/i))) { name = m[1]; reps = +m[2]; bw = true; }
      name = String(name || '').replace(/\b(all|reps?|loads? unknown|kg|lb|lbs|each|per side|\/side)\b/gi, '').replace(/[:\-–(]+$/, '').trim();
      if (!name || (reps === null && w === null)) { if (p.length > 2) skipped.push(p); continue; }
      rows.push({ lift_date: date, exercise: matchExercise(name), weight_kg: bw ? 0 : toKg(w, segUnit), reps, sets: sets || null, entered_unit: bw ? 'bw' : segUnit, note: segUnit === 'lb' && !bw ? w + ' lb entered' : '' });
    }
  }
  return { rows, skipped };
}
function exerciseDatalist() {
  const names = [...new Set([...D.hist.map(h => h.exercise), ...D.exercises.map(e => e.exercise)])].sort();
  return '<datalist id="exList">' + names.map(n => '<option value="' + esc(n) + '">').join('') + '</datalist>';
}
function quickLift(cid) {
  const recent = [...new Set(D.hist.filter(h => h.client_id === cid).map(h => h.exercise))].slice(-8).reverse();
  let added = 0;
  const d = modal('Add past lifts', '<p class="muted">Tap a recent exercise or type to search. Use “Save & next” to keep the same date.</p>' +
    (recent.length ? '<div class="row" style="margin-bottom:8px">' + recent.map(n => '<button type="button" class="chip" data-pick="' + esc(n) + '">' + esc(n) + '</button>').join('') + '</div>' : '') +
    '<div class="fields">' + field('Date', 'date', manilaDate(), 'date', 'required') + '<label>Exercise<input name="exercise" list="exList" required maxlength="120" autocomplete="off"></label>' + exerciseDatalist() +
    '<label>Weight<input name="weight" type="number" inputmode="decimal" step="any" min="0" max="2000" placeholder="0 = bodyweight"></label>' + select('Unit', 'unit', [['kg', 'kg'], ['lb', 'lb']], 'kg') +
    field('Reps', 'reps', 10, 'number', 'inputmode="numeric" min="0" max="600" required') + field('Sets', 'sets', 3, 'number', 'inputmode="numeric" min="1" max="20"') + '</div>' +
    '<p class="muted" id="liftCount"></p><div class="row"><button type="button" class="primary" data-savenext>Save & next</button></div>', async f => { await saveQuick(f); }, 'Save & close');
  d.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { d.querySelector('[name=exercise]').value = b.dataset.pick; d.querySelector('[name=weight]').focus(); });
  async function saveQuick(f) {
    const ex = matchExercise(f.get('exercise')); if (!ex) throw new Error('Enter the exercise.');
    const w = number(f.get('weight'), 0), unit = f.get('unit');
    await q(sb.from('coachpilot_historical_lifts').insert({ workspace_id: S.ws.id, client_id: cid, lift_date: f.get('date'), exercise: ex, weight_kg: toKg(w, unit), reps: number(f.get('reps')), sets: number(f.get('sets'), 0) || null, entered_unit: w ? unit : 'bw', note: unit === 'lb' && w ? w + ' lb entered' : null, created_by: S.user.id }));
    added++;
  }
  d.querySelector('[data-savenext]').onclick = async () => {
    const form = d.querySelector('form'); if (!form.checkValidity()) { form.reportValidity(); return; }
    try { await saveQuick(new FormData(form)); $('liftCount').textContent = added + ' saved'; const ex = form.querySelector('[name=exercise]'); ex.value = ''; form.querySelector('[name=weight]').value = ''; ex.focus(); notify('Saved.'); }
    catch (e) { notify(friendly(e), true); }
  };
  d.addEventListener('close', () => { if (added) loadAll().then(render); }, { once: true });
}
function pasteLifts(cid) {
  const c = client(cid);
  const d = modal('Paste past lifts', '<p class="muted">Paste notes from a sheet, chat or notebook. One lift per line or separated by “;”. Examples:<br><code>Nov 21: squat 30 kg x12; deadlift 25 kg x12</code><br><code>May 2025 lb: bench 25x3, row 15x12</code><br><code>Dec 5 goblet squat 3x10 @ 16kg</code></p>' +
    area('Notes', 'notes', '', 8000) + '<div class="fields">' + field('Year when not written', 'year', new Date().getFullYear(), 'number', 'min="2000" max="2100"') + field('Date when not written', 'date', manilaDate(), 'date') + '</div>' +
    '<div class="row">' + button('Preview', 'noop', '', 'primary') + '</div><div id="liftPreview"></div>', async f => {
    const rows = [...$('liftPreview').querySelectorAll('[data-i]')].filter(tr => tr.querySelector('[data-k=on]').checked).map(tr => {
      const g = k => tr.querySelector('[data-k=' + k + ']').value;
      return { workspace_id: S.ws.id, client_id: cid, lift_date: g('lift_date'), exercise: textValue(g('exercise'), 120), weight_kg: number(g('weight_kg'), 0), reps: number(g('reps'), 0), sets: number(g('sets'), 0) || null, entered_unit: tr.dataset.unit, note: tr.dataset.note || null, created_by: S.user.id };
    });
    if (!rows.length) throw new Error('Tap Preview, then keep at least one row ticked.');
    if (rows.some(r => !r.exercise || !/^\d{4}-\d{2}-\d{2}$/.test(r.lift_date))) throw new Error('Every row needs a date and an exercise.');
    for (let i = 0; i < rows.length; i += 200) await q(sb.from('coachpilot_historical_lifts').insert(rows.slice(i, i + 200)));
    await loadAll(); notify(rows.length + ' past lifts saved for ' + c.name + '.');
  }, 'Save lifts');
  d.querySelector('[data-action=noop]').onclick = e => {
    e.stopPropagation();
    const f = new FormData(d.querySelector('form'));
    const { rows, skipped } = parseLiftNotes(f.get('notes'), f.get('year'), f.get('date') || manilaDate());
    $('liftPreview').innerHTML = (rows.length ? '<p><b>' + rows.length + ' lifts found.</b> Check and fix anything, then Save.</p>' +
      rows.map((r, i) => '<div class="liftrow" data-i="' + i + '" data-unit="' + r.entered_unit + '" data-note="' + esc(r.note) + '"><label class="check"><input type="checkbox" data-k="on" checked> Save</label>' +
        '<label class="wide">Date<input type="date" data-k="lift_date" value="' + esc(r.lift_date) + '"></label><label class="wide">Exercise<input data-k="exercise" list="exList" value="' + esc(r.exercise) + '"></label>' +
        '<label>kg<input data-k="weight_kg" type="number" step="any" inputmode="decimal" value="' + esc(r.weight_kg) + '"></label><label>Reps<input data-k="reps" type="number" inputmode="numeric" value="' + esc(r.reps ?? '') + '"></label><label>Sets<input data-k="sets" type="number" inputmode="numeric" value="' + esc(r.sets ?? '') + '"></label></div>').join('') + exerciseDatalist()
      : '<p class="notice">No lifts found. Use a format like “squat 30 kg x12”.</p>') +
      (skipped.length ? '<details><summary>' + skipped.length + ' parts not understood (not saved)</summary>' + skipped.map(s => '<p class="line"><small>' + esc(s) + '</small></p>').join('') + '</details>' : '');
  };
}
function histFor(cid, exercise) { const n = normName(exercise); return D.hist.filter(h => h.client_id === cid && normName(h.exercise) === n && number(h.weight_kg) > 0); }
function pastLiftsCard(cid) {
  const list = D.hist.filter(h => h.client_id === cid).sort((a, b) => b.lift_date.localeCompare(a.lift_date));
  const coach = S.mode === 'coach';
  return '<section class="card"><div class="row spread"><h2>Past lifts</h2>' + (coach ? '<div class="row">' + button('Quick add', 'quickLift', cid, 'primary') + button('Paste notes', 'pasteLifts', cid) + '</div>' : '') + '</div>' +
    '<p class="muted"><small>Lifts recorded before CoachPilot. Programs use them as starting loads, and they count in progress.</small></p>' +
    (list.length ? '<div class="scroll"><table><thead><tr><th>Date</th><th>Exercise</th><th class="n">Load</th><th class="n">Reps</th><th class="n">Sets</th>' + (coach ? '<th></th>' : '') + '</tr></thead><tbody>' +
      list.slice(0, 60).map(h => '<tr><td>' + esc(h.lift_date) + '</td><td>' + esc(h.exercise) + '</td><td class="n">' + (number(h.weight_kg) ? esc(h.weight_kg) + ' kg' : 'BW') + '</td><td class="n">' + esc(h.reps ?? '') + '</td><td class="n">' + esc(h.sets ?? '') + '</td>' +
        (coach ? '<td>' + button('×', 'deleteLift', h.id, 'danger') + '</td>' : '') + '</tr>').join('') + '</tbody></table></div>' + (list.length > 60 ? '<p class="muted"><small>Showing the latest 60 of ' + list.length + '.</small></p>' : '')
      : '<p class="muted">None yet.' + (coach ? ' Use Paste notes to bring in old records fast.' : '') + '</p>') + '</section>';
}

// ---------- V0.8 · Body metrics & progress photos ----------
const metricFields = [['weight_kg', 'Weight', 'kg'], ['body_fat_pct', 'Body fat', '%'], ['waist_cm', 'Waist', 'cm'], ['hip_cm', 'Hip', 'cm'], ['chest_cm', 'Chest', 'cm'], ['arm_cm', 'Arm', 'cm'], ['thigh_cm', 'Thigh', 'cm'], ['neck_cm', 'Neck', 'cm'], ['calf_cm', 'Calf', 'cm']];
function metricDialog(cid) {
  modal('Add measurements', '<p class="muted">Fill only what you measured today.</p><div class="fields">' + field('Date', 'measured_on', manilaDate(), 'date', 'required') +
    metricFields.map(([k, l, u]) => field(l + ' (' + u + ')', k, '', 'number', 'step="any" inputmode="decimal" min="0"')).join('') + '</div>' + field('Note', 'note', '', 'text', 'maxlength="300"'), async f => {
    const row = { workspace_id: client(cid).workspace_id, client_id: cid, measured_on: f.get('measured_on'), note: textValue(f.get('note'), 300) || null, created_by: S.user.id };
    let any = false; for (const [k] of metricFields) { const v = f.get(k); row[k] = v === '' ? null : number(v); if (v !== '') any = true; }
    if (!any) throw new Error('Enter at least one measurement.');
    await q(sb.from('coachpilot_body_metrics').insert(row)); await loadAll(); notify('Measurements saved.');
  });
}
function lineChart(points, unit) {
  if (points.length < 2) return '';
  const W = 320, H = 130, P = 24, xs = points.map(p => Date.parse(p[0])), ys = points.map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), dy = (y1 - y0) || 1;
  const X = t => P + (W - 2 * P) * (x1 === x0 ? .5 : (t - x0) / (x1 - x0)), Y = v => H - P - (H - 2 * P) * (v - y0) / dy;
  const path = points.map((p, i) => (i ? 'L' : 'M') + X(xs[i]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(' ');
  return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Trend chart" style="width:100%;height:auto;max-height:180px"><path d="' + path + '" fill="none" stroke="#0CA458" stroke-width="2.5" stroke-linejoin="round"/>' +
    points.map((p, i) => '<circle cx="' + X(xs[i]).toFixed(1) + '" cy="' + Y(p[1]).toFixed(1) + '" r="3" fill="#0CA458"/>').join('') +
    points.map((p, i) => '<text x="' + X(xs[i]).toFixed(1) + '" y="' + (Y(p[1]) - 7).toFixed(1) + '" font-size="10" text-anchor="' + (i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle') + '" fill="#173f32">' + esc(p[1]) + '</text>').join('') +
    '<text x="' + P + '" y="' + (H - 4) + '" font-size="10" fill="#527366">' + esc(niceDate(points[0][0])) + '</text><text x="' + (W - P) + '" y="' + (H - 4) + '" font-size="10" text-anchor="end" fill="#527366">' + esc(niceDate(points.at(-1)[0])) + '</text></svg>';
}
function bodyCard(cid) {
  const rows = D.metrics.filter(m => m.client_id === cid).sort((a, b) => a.measured_on.localeCompare(b.measured_on));
  const latest = k => rows.filter(r => r[k] !== null && r[k] !== undefined).at(-1), first = k => rows.find(r => r[k] !== null && r[k] !== undefined);
  const tiles = metricFields.map(([k, l, u]) => { const a = latest(k), b = first(k); if (!a) return ''; const ch = b && b !== a ? round(number(a[k]) - number(b[k])) : null;
    return '<div class="stat card" style="margin:0"><small>' + l + '</small><b>' + esc(a[k]) + ' <small>' + u + '</small></b>' + (ch !== null ? '<small>' + (ch > 0 ? '+' : '') + ch + ' since ' + esc(b.measured_on) + '</small>' : '') + '</div>'; }).join('');
  const wpts = rows.filter(r => r.weight_kg).map(r => [r.measured_on, number(r.weight_kg)]), waist = rows.filter(r => r.waist_cm).map(r => [r.measured_on, number(r.waist_cm)]);
  return '<section class="card"><div class="row spread"><h2>Body metrics</h2>' + button('Add measurements', 'addMetric', cid, 'primary') + '</div>' +
    (rows.length ? '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin:8px 0">' + tiles + '</div>' +
      (wpts.length > 1 ? '<h3>Weight trend</h3>' + lineChart(wpts, 'kg') : '') + (waist.length > 1 ? '<h3>Waist trend</h3>' + lineChart(waist, 'cm') : '')
      : '<p class="muted">No measurements yet.</p>') + '</section>';
}
async function resizeImage(file, max = 1280) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s); c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  return await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('Could not read this photo.')), 'image/jpeg', .82));
}
function photoDialog(cid) {
  modal('Add progress photo', '<p class="muted">Photos are private: only you and your coach can see them.</p><div class="fields">' + field('Date', 'taken_on', manilaDate(), 'date', 'required') + select('Pose', 'pose', ['front', 'side', 'back', 'other'], 'front') + '</div>' +
    '<label>Photo<input name="photo" type="file" accept="image/*" required></label>', async f => {
    const file = f.get('photo'); if (!file || !file.size) throw new Error('Choose a photo.');
    if (file.size > 25e6) throw new Error('That photo is too large.');
    const blob = await resizeImage(file), c = client(cid), path = c.workspace_id + '/' + cid + '/' + crypto.randomUUID() + '.jpg';
    await q(sb.storage.from('coachpilot-photos').upload(path, blob, { contentType: 'image/jpeg', upsert: false }));
    await q(sb.from('coachpilot_progress_photos').insert({ workspace_id: c.workspace_id, client_id: cid, taken_on: f.get('taken_on'), pose: f.get('pose'), storage_path: path, created_by: S.user.id }));
    await loadAll(); notify('Photo saved.');
  }, 'Upload');
}
const photoUrls = new Map(), photoTried = new Set();
function photosCard(cid) {
  const list = D.photos.filter(p => p.client_id === cid).sort((a, b) => b.taken_on.localeCompare(a.taken_on)).slice(0, 24);
  const missing = list.filter(p => !photoUrls.has(p.storage_path) && !photoTried.has(p.storage_path));
  missing.forEach(p => photoTried.add(p.storage_path));
  if (missing.length) sb.storage.from('coachpilot-photos').createSignedUrls(missing.map(p => p.storage_path), 3600).then(({ data }) => {
    (data || []).forEach(x => { if (x.signedUrl) photoUrls.set(x.path, x.signedUrl); }); if (data?.length) render();
  }).catch(() => {});
  return '<section class="card"><div class="row spread"><h2>Progress photos</h2>' + button('Add photo', 'addPhoto', cid, 'primary') + '</div>' +
    (list.length ? '<div class="photos">' + list.map(p => '<figure>' + (photoUrls.get(p.storage_path) ? '<img src="' + esc(photoUrls.get(p.storage_path)) + '" alt="' + esc(p.pose + ' ' + p.taken_on) + '" loading="lazy">' : '<div class="ph"></div>') +
      '<figcaption>' + esc(p.taken_on) + ' · ' + esc(p.pose) + ' ' + button('×', 'deletePhoto', p.id, 'danger') + '</figcaption></figure>').join('') + '</div>' : '<p class="muted">No photos yet.</p>') + '</section>';
}

// ---------- V0.8 · Weekly check-ins ----------
function weeklyForm(cid) {
  const wk = mondayOf(manilaDate()), old = D.weekly.find(w => w.client_id === cid && w.week_start === wk) || {};
  if (old.reviewed_at) { notify('Your coach already reviewed this week’s check-in.'); return; }
  const scale = (k, l) => select(l + ' (1–5)', k, [['', '—'], 1, 2, 3, 4, 5], old[k] ?? '');
  modal('Weekly check-in · week of ' + niceDate(wk), '<div class="fields">' + field('Weight (kg)', 'weight_kg', old.weight_kg ?? '', 'number', 'step="any" inputmode="decimal" min="20" max="400"') +
    scale('energy', 'Energy') + scale('sleep', 'Sleep quality') + scale('stress', 'Stress') + scale('hunger', 'Hunger') +
    field('Workouts done as planned (%)', 'training_adherence', old.training_adherence ?? '', 'number', 'min="0" max="100" inputmode="numeric"') + field('Nutrition on track (%)', 'nutrition_adherence', old.nutrition_adherence ?? '', 'number', 'min="0" max="100" inputmode="numeric"') + '</div>' +
    area('Wins this week', 'wins', old.wins) + area('What was hard?', 'struggles', old.struggles) + area('Questions for your coach', 'questions', old.questions), async f => {
    const v = Object.fromEntries(f), n = k => v[k] === '' ? null : number(v[k]);
    const row = { workspace_id: client(cid).workspace_id, client_id: cid, week_start: wk, weight_kg: n('weight_kg'), energy: n('energy'), sleep: n('sleep'), stress: n('stress'), hunger: n('hunger'),
      training_adherence: n('training_adherence'), nutrition_adherence: n('nutrition_adherence'), wins: textValue(v.wins, 1000) || null, struggles: textValue(v.struggles, 1000) || null, questions: textValue(v.questions, 1000) || null };
    if (old.id) await q(sb.from('coachpilot_weekly_checkins').update(row).eq('id', old.id)); else await q(sb.from('coachpilot_weekly_checkins').insert(row));
    if (row.weight_kg && S.mode === 'client' && !D.metrics.some(m => m.client_id === cid && m.measured_on === manilaDate())) await q(sb.from('coachpilot_body_metrics').insert({ workspace_id: row.workspace_id, client_id: cid, measured_on: manilaDate(), weight_kg: row.weight_kg, created_by: S.user.id }));
    await loadAll(); notify('Check-in sent to your coach.');
  }, 'Send check-in');
}
function checkinItem(w, coach) {
  const c = client(w.client_id), s = (l, v) => v != null ? '<span class="tag">' + l + ' ' + esc(v) + '</span> ' : '';
  return '<article class="card"><div class="row spread"><h3>' + (coach ? esc(c?.name) + ' · ' : '') + 'Week of ' + esc(niceDate(w.week_start)) + '</h3>' + (w.reviewed_at ? '<span class="tag">reviewed</span>' : '<span class="tag warn">' + (coach ? 'needs review' : 'waiting for coach') + '</span>') + '</div>' +
    '<p>' + s('Weight', w.weight_kg != null ? w.weight_kg + ' kg' : null) + s('Energy', w.energy) + s('Sleep', w.sleep) + s('Stress', w.stress) + s('Hunger', w.hunger) + s('Workouts', w.training_adherence != null ? w.training_adherence + '%' : null) + s('Nutrition', w.nutrition_adherence != null ? w.nutrition_adherence + '%' : null) + '</p>' +
    (w.wins ? '<p><b>Wins:</b> ' + esc(w.wins) + '</p>' : '') + (w.struggles ? '<p><b>Hard:</b> ' + esc(w.struggles) + '</p>' : '') + (w.questions ? '<p><b>Questions:</b> ' + esc(w.questions) + '</p>' : '') +
    (w.coach_feedback ? '<p class="notice"><b>Coach:</b> ' + esc(w.coach_feedback) + '</p>' : '') + (coach ? button(w.reviewed_at ? 'Edit feedback' : 'Reply & mark reviewed', 'reviewCheckin', w.id, w.reviewed_at ? '' : 'primary') : '') + '</article>';
}
function reviewCheckin(id) {
  const w = D.weekly.find(x => x.id === id);
  modal('Feedback for ' + client(w.client_id)?.name, checkinItem(w, false).replace(/<button[\s\S]*?<\/button>/g, '') + area('Your feedback', 'fb', w.coach_feedback, 2000), async f => {
    await q(sb.from('coachpilot_weekly_checkins').update({ coach_feedback: textValue(f.get('fb'), 2000) || null, reviewed_at: new Date().toISOString() }).eq('id', id));
    await loadAll(); notify('Feedback sent.');
  }, 'Send feedback');
}
function checkinsView(cid) {
  const coach = S.mode === 'coach';
  const list = D.weekly.filter(w => coach ? (!cid || w.client_id === cid) : w.client_id === S.me.id).sort((a, b) => (a.reviewed_at ? 1 : 0) - (b.reviewed_at ? 1 : 0) || b.week_start.localeCompare(a.week_start));
  return head('Weekly check-ins', coach ? 'Review answers and reply. Unreviewed first.' : 'Tell your coach how your week went.', coach ? '' : button('Do this week’s check-in', 'weeklyForm', S.me.id, 'primary')) +
    (list.map(w => checkinItem(w, coach)).join('') || empty(coach ? 'No check-ins yet. Clients send them from their Check-in tab.' : 'No check-ins yet. Send your first one!'));
}

// ---------- V0.8 · Chat ----------
let chatTimer = null;
function unreadFor(cid) { return D.messages.filter(m => m.client_id === cid && !m.read_at && m.from_coach === (S.mode === 'client')).length; }
function chatView(cid) {
  const coach = S.mode === 'coach';
  if (coach && !D.clients.length) return head('Chat', '') + empty('Add a client first.');
  if (coach) cid = cid || selected || D.clients[0].clientId; else cid = S.me.id;
  selected = cid;
  const msgs = D.messages.filter(m => m.client_id === cid).sort((a, b) => a.created_at.localeCompare(b.created_at)).slice(-150);
  if (unreadFor(cid)) sb.rpc('cp_mark_read', { cid }).then(() => { D.messages.forEach(m => { if (m.client_id === cid && m.from_coach === !coach) m.read_at = m.read_at || new Date().toISOString(); }); }).catch(() => {});
  clearInterval(chatTimer); chatTimer = setInterval(() => { if (route().name !== 'chat') { clearInterval(chatTimer); return; } if (!busy()) pollMessages(cid); }, 15000);
  setTimeout(() => { const b = $('chatBox'); if (b) b.scrollTop = b.scrollHeight; }, 0);
  return head(coach ? 'Chat' : 'Chat with your coach', coach ? '' : (S.ws?.name || ''), coach ? '<div class="row" style="align-items:end"><label>Client<select data-change="pickChatClient">' + options(D.clients.filter(c => c.status === 'active').map(c => [c.clientId, c.name + (unreadFor(c.clientId) ? ' (' + unreadFor(c.clientId) + ' new)' : '')]), cid) + '</select></label></div>' : '') +
    '<section class="card"><div id="chatBox" class="chat">' + (msgs.map(m => { const mine = m.from_coach === coach;
      return '<div class="msg' + (mine ? ' mine' : '') + '"><p>' + esc(m.body).replace(/\n/g, '<br>') + '</p><small>' + esc(new Date(m.created_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })) + (mine && m.read_at ? ' · seen' : '') + '</small></div>'; }).join('') || '<p class="muted">No messages yet. Say hi!</p>') + '</div>' +
    '<form id="chatForm" data-cid="' + esc(cid) + '" class="row" style="margin-top:10px;flex-wrap:nowrap"><textarea name="body" maxlength="2000" required placeholder="Type a message" style="min-height:48px;flex:1"></textarea><button class="primary">Send</button></form></section>';
}
async function pollMessages(cid) {
  try {
    const last = D.messages.filter(m => m.client_id === cid).map(m => m.created_at).sort().at(-1) || '1970-01-01';
    const rows = await q(sb.from('coachpilot_messages').select('*').eq('client_id', cid).gt('created_at', last).order('created_at'));
    if (rows.length) { D.messages.push(...rows.filter(r => !D.messages.some(m => m.id === r.id))); render(); }
  } catch { /* try again next poll */ }
}
async function sendMessage(form) {
  const cid = form.dataset.cid, body = textValue(new FormData(form).get('body'), 2000); if (!body) return;
  const btn = form.querySelector('button'); btn.disabled = true;
  try {
    const row = await q(sb.from('coachpilot_messages').insert({ workspace_id: client(cid).workspace_id, client_id: cid, sender_id: S.user.id, from_coach: S.mode === 'coach', body }).select().single());
    D.messages.push(row); render(); const t = document.querySelector('#chatForm textarea'); if (t) t.focus();
  } catch (e) { notify(friendly(e), true); } finally { btn.disabled = false; }
}

// ---------- V0.8 · Nutrition ----------
function targetsDialog(cid) {
  const t = D.targets.find(x => x.client_id === cid) || {};
  modal('Nutrition targets', '<p class="muted">Adult targets set by the coach. Leave blank what you don’t track.</p><div class="fields">' + field('Calories (kcal)', 'calories', t.calories ?? '', 'number', 'min="800" max="6000" inputmode="numeric"') + field('Protein (g)', 'protein_g', t.protein_g ?? '', 'number', 'min="0" max="400" inputmode="numeric"') +
    field('Carbs (g)', 'carbs_g', t.carbs_g ?? '', 'number', 'min="0" max="900" inputmode="numeric"') + field('Fat (g)', 'fat_g', t.fat_g ?? '', 'number', 'min="0" max="300" inputmode="numeric"') + field('Water (ml)', 'water_ml', t.water_ml ?? '', 'number', 'min="0" max="8000" step="250" inputmode="numeric"') + '</div>' + field('Note for client', 'note', t.note, 'text', 'maxlength="500"'), async f => {
    const v = Object.fromEntries(f), n = k => v[k] === '' ? null : number(v[k]);
    await q(sb.from('coachpilot_nutrition_targets').upsert({ client_id: cid, workspace_id: client(cid).workspace_id, calories: n('calories'), protein_g: n('protein_g'), carbs_g: n('carbs_g'), fat_g: n('fat_g'), water_ml: n('water_ml'), note: textValue(v.note, 500) || null, updated_at: new Date().toISOString() }));
    await loadAll(); notify('Targets saved.');
  });
}
function mealDialog(cid) {
  modal('Log food', '<div class="fields">' + select('Meal', 'meal', ['Breakfast', 'Lunch', 'Dinner', 'Snack'], ({ 0: 'Breakfast', 1: 'Lunch', 2: 'Dinner' })[Math.min(2, Math.floor(Math.max(0, new Date().getHours() - 5) / 6))] || 'Snack') + field('Date', 'log_date', manilaDate(), 'date', 'required') + '</div>' +
    field('What did you eat?', 'description', '', 'text', 'maxlength="300" placeholder="e.g. rice 1 cup, chicken adobo, egg"') + '<p class="muted"><small>Numbers are optional estimates.</small></p><div class="fields">' +
    field('Calories', 'calories', '', 'number', 'min="0" max="5000" inputmode="numeric"') + field('Protein (g)', 'protein_g', '', 'number', 'step="any" min="0" max="400" inputmode="decimal"') + field('Carbs (g)', 'carbs_g', '', 'number', 'step="any" min="0" max="900" inputmode="decimal"') + field('Fat (g)', 'fat_g', '', 'number', 'step="any" min="0" max="300" inputmode="decimal"') + '</div>', async f => {
    const v = Object.fromEntries(f), n = k => v[k] === '' ? null : number(v[k]);
    if (!textValue(v.description) && v.calories === '' && v.protein_g === '') throw new Error('Describe the meal or enter numbers.');
    await q(sb.from('coachpilot_nutrition_logs').insert({ workspace_id: client(cid).workspace_id, client_id: cid, log_date: v.log_date, meal: v.meal, description: textValue(v.description, 300) || null, calories: n('calories'), protein_g: n('protein_g'), carbs_g: n('carbs_g'), fat_g: n('fat_g') }));
    await loadAll(); notify('Meal logged.');
  }, 'Log meal');
}
function dayTotals(cid, date) {
  const rows = D.food.filter(r => r.client_id === cid && r.log_date === date), sum = k => round(rows.reduce((t, r) => t + number(r[k]), 0));
  return { rows, calories: sum('calories'), protein_g: sum('protein_g'), carbs_g: sum('carbs_g'), fat_g: sum('fat_g'), water_ml: sum('water_ml') };
}
function nutritionView(cid) {
  const coach = S.mode === 'coach'; cid = coach ? (cid || selected || D.clients[0]?.clientId) : S.me.id; if (!cid) return head('Nutrition', '') + empty('Add a client first.');
  selected = cid;
  const t = D.targets.find(x => x.client_id === cid) || {}, today = manilaDate(), tot = dayTotals(cid, today);
  const bar = (l, k, u) => { const goal = number(t[k]), v = number(tot[k]); return '<div style="margin:8px 0"><div class="row spread"><span>' + l + '</span><b>' + v + (goal ? ' / ' + goal : '') + ' ' + u + '</b></div>' + (goal ? '<div class="bar"><i style="width:' + Math.min(100, Math.round(v / goal * 100)) + '%"></i></div>' : '') + '</div>'; };
  const week = Array.from({ length: 7 }, (_, i) => shift(today, -6 + i)).map(d => [d, dayTotals(cid, d)]);
  return head('Nutrition', coach ? 'Targets and food log.' : 'Log meals and water. Estimates are fine.', coach ? '<div class="row" style="align-items:end"><label>Client<select data-change="pickNutritionClient">' + options(D.clients.filter(c => c.status === 'active').map(c => [c.clientId, c.name]), cid) + '</select></label>' + button('✦ AI estimate', 'goAINutrition', cid) + button('Set targets', 'targetsDialog', cid, 'primary') + '</div>' : '') +
    (t.note ? '<p class="notice">' + esc(t.note) + '</p>' : '') +
    '<div class="grid"><section class="card"><h2>Today</h2>' + bar('Calories', 'calories', 'kcal') + bar('Protein', 'protein_g', 'g') + bar('Carbs', 'carbs_g', 'g') + bar('Fat', 'fat_g', 'g') + bar('Water', 'water_ml', 'ml') +
      '<div class="row" style="margin-top:10px">' + button('Log food', 'mealDialog', cid, 'primary') + button('+250 ml water', 'water', cid) + button('+500 ml', 'water500', cid) + '</div></section>' +
    '<section class="card"><h2>Today’s meals</h2>' + (tot.rows.filter(r => r.description || r.calories).map(r => '<div class="list-row"><span><b>' + esc(r.meal) + '</b> · ' + esc(r.description || '') + '<br><small>' + [r.calories && r.calories + ' kcal', r.protein_g && 'P ' + r.protein_g, r.carbs_g && 'C ' + r.carbs_g, r.fat_g && 'F ' + r.fat_g].filter(Boolean).join(' · ') + '</small></span>' + button('×', 'deleteFood', r.id, 'danger') + '</div>').join('') || '<p class="muted">Nothing logged yet.</p>') + '</section>' +
    '<section class="card"><h2>Last 7 days</h2><div class="scroll"><table><thead><tr><th>Day</th><th class="n">kcal</th><th class="n">Protein</th><th class="n">Water</th></tr></thead><tbody>' + week.map(([d, x]) => '<tr><td>' + esc(niceDate(d)) + '</td><td class="n">' + (x.calories || '—') + '</td><td class="n">' + (x.protein_g ? x.protein_g + ' g' : '—') + '</td><td class="n">' + (x.water_ml ? x.water_ml + ' ml' : '—') + '</td></tr>').join('') + '</tbody></table></div></section></div>';
}

// ---------- V0.8 · Client progress page ----------
function clientProgressPage() {
  const id = S.me.id;
  return progressView(id, true) + bodyCard(id) + photosCard(id) + pastLiftsCard(id);
}

async function addWater(cid, ml) {
  await q(sb.from('coachpilot_nutrition_logs').insert({ workspace_id: client(cid).workspace_id, client_id: cid, log_date: manilaDate(), meal: 'Water', water_ml: ml }));
  await loadAll(); notify('+' + ml + ' ml water');
}
// ---------- V0.10 · AI Coach (coach only, workspace's own AI key) ----------
const AI = { cid: '', mode: 'workout', threads: {}, busy: false, img: '', imgUrl: '' };
const AI_PROVIDERS = [['anthropic', 'Claude (Anthropic)'], ['openai', 'OpenAI (ChatGPT)'], ['gemini', 'Google Gemini']];
const AI_MODELS = { anthropic: 'claude-sonnet-5-5', openai: 'gpt-5-mini', gemini: 'gemini-2.5-flash' };
const AI_KEYS = { anthropic: 'https://console.anthropic.com/settings/keys', openai: 'https://platform.openai.com/api-keys', gemini: 'https://aistudio.google.com/apikey' };
const aiThread = () => (AI.threads[AI.cid + '|' + AI.mode] ||= []);
const aiMeal = () => ({ 0: 'Breakfast', 1: 'Lunch', 2: 'Dinner' })[Math.min(2, Math.floor(Math.max(0, new Date().getHours() - 5) / 6))] || 'Snack';
async function loadAISettings() {
  try { const r = await q(sb.from('coachpilot_ai_settings').select('provider, model, key_hint, daily_limit, updated_at').eq('workspace_id', S.ws.id)); D.ai = r[0] || null; }
  catch { D.ai = null; }
}
function aiProposalCard(p, i, applied) {
  const ex = Array.isArray(p.exercises) ? p.exercises : [];
  return '<div class="ai-card"><div class="row spread"><b>' + esc(p.day_label || 'Workout') + ' · ' + esc(p.focus || '') + '</b><span class="tag">' + ex.length + ' exercises</span></div>' +
    (p.methodNote ? '<p class="muted"><small>' + esc(p.methodNote) + '</small></p>' : '') +
    ex.map((e, n) => '<div class="ai-item"><span><b>' + (n + 1) + '. ' + esc(e.exercise) + '</b><br><small>' + esc([e.sets + ' × ' + (e.repMin === e.repMax ? e.repMin : e.repMin + '–' + e.repMax) + (e.timed ? ' s' : ''), e.targetRpe && 'RPE ' + e.targetRpe, e.rest && e.rest + ' s rest', e.method].filter(Boolean).join(' · ')) + '</small></span></div>').join('') +
    '<div class="row" style="margin-top:10px">' + (applied ? '<span class="tag">✓ Applied to program</span>' : button('Apply to ' + (p.day_label || 'program'), 'aiApply', String(i), 'primary')) + '</div></div>';
}
function aiMealCard(m, i, saved) {
  const t = m.totals || {}, P = number(t.protein_g), Cc = number(t.carbs_g), F = number(t.fat_g), tot = (P * 4 + Cc * 4 + F * 9) || 1;
  const conf = Math.max(0, Math.min(100, Math.round(number(m.confidence))));
  return '<div class="ai-card"><div class="row spread" style="align-items:flex-start;flex-wrap:nowrap"><h3 style="margin:0">' + esc(m.title || 'Meal estimate') + '</h3><div class="ai-conf"><b>' + conf + '%</b><small>CONFIDENCE</small></div></div>' +
    '<div class="ai-macros"><div class="ai-kcal">' + Math.round(number(t.calories)) + '<small> kcal</small></div><div style="flex:1">' +
    '<div class="ai-bar"><i style="width:' + (P * 4 / tot * 100) + '%;background:#6C9BF2"></i><i style="width:' + (Cc * 4 / tot * 100) + '%;background:#6CBF5E"></i><i style="width:' + (F * 9 / tot * 100) + '%;background:#F0963A"></i></div>' +
    '<div class="row spread"><span class="ai-m p">PROTEIN<b>' + round(P) + ' g</b></span><span class="ai-m c">CARBS<b>' + round(Cc) + ' g</b></span><span class="ai-m f">FAT<b>' + round(F) + ' g</b></span></div></div></div>' +
    (m.items || []).map(x => '<div class="ai-item"><span><b>' + esc(x.name) + '</b><br><small>' + esc(x.portion || '') + ' · <i class="p">' + round(number(x.protein_g)) + 'P</i> <i class="c">' + round(number(x.carbs_g)) + 'C</i> <i class="f">' + round(number(x.fat_g)) + 'F</i></small></span><b>' + Math.round(number(x.calories)) + ' <small>kcal</small></b></div>').join('') +
    ((m.questions || []).length ? '<div class="ai-q"><small>NEEDS YOUR ANSWER</small>' + m.questions.map(x => '<p>' + esc(x) + '</p>').join('') + '<small class="muted">Reply below to refine, or save as is.</small></div>' : '') +
    '<div class="row" style="margin-top:10px;align-items:end">' + (saved ? '<span class="tag">✓ Saved to food log</span>' : '<label style="flex:1;min-width:130px">Meal<select id="aiMealSel' + i + '">' + options(['Breakfast', 'Lunch', 'Dinner', 'Snack'], aiMeal()) + '</select></label>' + button('Save to ' + (client(AI.cid)?.name.split(' ')[0] || 'client') + '’s log', 'aiSaveMeal', String(i), 'primary')) + '</div></div>';
}
function aiView(cid) {
  if (!D.clients.length) return head('AI Coach', '') + empty('Add a client first.');
  const act = D.clients.filter(c => c.status === 'active');
  AI.cid = cid || AI.cid || selected || act[0]?.clientId || D.clients[0].clientId; selected = AI.cid;
  const c = client(AI.cid), th = aiThread(), nut = AI.mode === 'nutrition';
  setTimeout(() => { const b = $('aiBox'); if (!b) return; const l = b.lastElementChild; if (l && l.classList.contains('ai') && l.querySelector('.ai-card')) { b.scrollTop = l.offsetTop - b.offsetTop - 8; } else b.scrollTop = b.scrollHeight; }, 0);
  const chips = nut ? [] : ['Adjust today’s workout for ' + (c?.name.split(' ')[0] || 'my client'), 'Make it easier today (RPE 6)', 'Swap exercises that hurt the low back', 'Plan the next session'];
  const top = head('AI Coach', 'Coach only. Ask for workout changes or estimate a meal.', '<div class="row" style="align-items:end"><label>Client<select data-change="aiClient">' + options(act.map(x => [x.clientId, x.name]), AI.cid) + '</select></label></div>') +
    '<div class="seg" style="margin-bottom:12px"><button type="button" data-action="aiMode" data-id="workout" class="' + (nut ? '' : 'on') + '">Workout</button><button type="button" data-action="aiMode" data-id="nutrition" class="' + (nut ? 'on' : '') + '">Nutrition</button></div>';
  if (!D.ai) return top + '<section class="card"><h2>Connect your AI first</h2><p>The AI Coach uses your own AI account (Claude, OpenAI or Gemini), so the cost goes to your account and your client data stays under your control.</p>' + button('Open AI settings', 'goSettings', '', 'primary') + '</section>';
  const log = th.map((m, i) => m.role === 'user'
    ? '<div class="msg mine">' + (m.imgUrl ? '<img src="' + esc(m.imgUrl) + '" alt="" class="ai-thumb">' : '') + '<p>' + esc(m.content).replace(/\n/g, '<br>') + '</p></div>'
    : '<div class="msg ai"><p>' + esc(m.content).replace(/\n/g, '<br>') + '</p>' + (m.proposal ? aiProposalCard(m.proposal, i, m.applied) : '') + (m.meal ? aiMealCard(m.meal, i, m.saved) : '') + '</div>').join('');
  return top + '<section class="card"><div id="aiBox" class="chat">' + (log || '<p class="muted">' + (nut ? 'Describe what ' + esc(c?.name.split(' ')[0] || 'the client') + ' ate, or add a photo of the meal.' : 'Ask for an adjustment, e.g. “Sally’s low back is tight today, adjust Day 1.” The AI sees the client’s goal, notes, program and recent logs.') + '</p>') +
    (AI.busy ? '<div class="msg ai"><p><span class="spin"></span> Thinking…</p></div>' : '') + '</div>' +
    (chips.length && !th.length ? '<div class="row" style="margin-top:8px">' + chips.map(x => '<button type="button" class="pill" data-action="aiChip" data-id="' + esc(x) + '">' + esc(x) + '</button>').join('') + '</div>' : '') +
    (AI.imgUrl ? '<div class="row" style="margin-top:8px;align-items:center"><img src="' + esc(AI.imgUrl) + '" alt="" class="ai-thumb">' + button('Remove photo', 'aiClearImg') + '</div>' : '') +
    '<form id="aiForm" class="ai-compose"><textarea id="aiInput" name="text" maxlength="2000" placeholder="' + (nut ? 'Anything to estimate or change?' : 'Ask the AI coach…') + '"></textarea><div class="row spread" style="align-items:center">' +
    (nut ? '<span class="row" style="gap:6px"><label class="iconbtn" title="Photo library">🖼<input type="file" accept="image/*" data-change="aiPhoto" hidden></label><label class="iconbtn" title="Camera">📷<input type="file" accept="image/*" capture="environment" data-change="aiPhoto" hidden></label></span>' : '<span class="muted"><small>' + esc(AI_PROVIDERS.find(p => p[0] === D.ai.provider)?.[1] || '') + '</small></span>') +
    '<span class="row" style="gap:6px">' + (th.length ? button('Clear', 'aiClear') : '') + '<button class="primary"' + (AI.busy ? ' disabled' : '') + '>Send</button></span></div></form></section>' +
    '<p class="muted"><small>AI suggestions are estimates. Review every change before applying it; you stay the coach.</small></p>';
}
async function aiSend(text) {
  text = textValue(text, 2000);
  if (AI.busy) return;
  if (!text && !AI.img) { notify('Type a message' + (AI.mode === 'nutrition' ? ' or add a photo.' : '.'), true); return; }
  const th = aiThread(), img = AI.img;
  th.push({ role: 'user', content: text || 'Estimate this meal.', imgUrl: AI.imgUrl });
  AI.img = ''; AI.imgUrl = ''; AI.busy = true; render();
  try {
    const body = { client_id: AI.cid, mode: AI.mode, messages: th.map(m => ({ role: m.role, content: m.role === 'assistant' && m.meal ? m.content + ' Estimate: ' + JSON.stringify(m.meal) : m.role === 'assistant' && m.proposal ? m.content + ' Proposal: ' + JSON.stringify(m.proposal) : m.content })), image: img || undefined };
    const { data, error } = await sb.functions.invoke('ai-coach', { body });
    if (error || data?.error) { let msg = data?.error || error?.message; try { msg = (await error?.context?.json())?.error || msg; } catch { /* keep */ } throw new Error(msg || 'The AI did not answer. Try again.'); }
    th.push({ role: 'assistant', content: data.reply || (data.meal ? 'Here is my estimate.' : 'Done.'), proposal: data.proposal && Array.isArray(data.proposal.exercises) && data.proposal.exercises.length ? data.proposal : null, meal: data.meal && data.meal.totals ? data.meal : null });
  } catch (err) { th.pop(); notify(friendly(err), true); if (!$('aiInput')?.value) setTimeout(() => { const t = $('aiInput'); if (t) t.value = text; }, 0); }
  finally { AI.busy = false; if (route().name === 'ai') render(); }
}
function aiExercise(e) {
  const name = textValue(e.exercise, 80) || 'Exercise', eq = textValue(e.equipment, 120), lib = D.exercises.find(x => x.exercise.toLowerCase() === name.toLowerCase());
  const rpe = Math.min(10, Math.max(5, number(e.targetRpe, 7))), rMin = Math.max(1, Math.round(number(e.repMin, 8))), rMax = Math.max(rMin, Math.round(number(e.repMax, rMin)));
  return { exercise: name, movementPattern: textValue(e.movementPattern, 30) || lib?.movementPattern || '', equipment: eq || lib?.equipment || '', regression: textValue(e.regression, 120) || lib?.regression || '', progression: textValue(e.progression, 120) || lib?.progression || '',
    videoURL: lib?.videoURL || 'https://www.youtube.com/results?search_query=' + encodeURIComponent(name + ' exercise form'), instructions: textValue(e.instructions, 300) || lib?.instructions || '',
    loaded: /dumbbell|kettlebell|barbell|cable|machine|plate/i.test(eq || lib?.equipment || ''), timed: !!e.timed, sets: Math.min(8, Math.max(1, Math.round(number(e.sets, 3)))), repMin: rMin, repMax: rMax,
    rest: Math.min(300, Math.max(15, Math.round(number(e.rest, 75)))), tempo: e.timed ? 'Breathe steadily' : 'Lower in 2 seconds, pause, then return with control', targetWeight: null, targetRpe: rpe, rir: 10 - rpe, group: '', method: textValue(e.method, 40) };
}
async function aiApply(i) {
  const m = aiThread()[Number(i)], p = m?.proposal; if (!p) return;
  const c = client(AI.cid), list = blocks(AI.cid), block = list[list.length - 1];
  const label = textValue(p.day_label, 30) || 'Day 1';
  const day = { label, focus: textValue(p.focus, 60) || 'AI adjusted', warmup: '3 min easy movement, then RAMP warm-up (mobility + activation).', cooldown: '2–4 min easy walking, relaxed breathing and gentle stretches.', methodNote: textValue(p.methodNote, 300), exercises: p.exercises.slice(0, 10).map(aiExercise) };
  if (block) {
    const plan = structuredClone(block.plan || {}); plan.days ||= [];
    const idx = plan.days.findIndex(d => String(d.label).toLowerCase() === label.toLowerCase());
    if (!await confirmBox((idx >= 0 ? 'Replace ' + label + ' in ' : 'Add ' + label + ' to ') + c.name + '’s program (block ' + block.blockNumber + ')?', 'Apply')) return;
    if (idx >= 0) plan.days[idx] = { ...plan.days[idx], ...day, warmupList: plan.days[idx].warmupList, cooldownMode: plan.days[idx].cooldownMode }; else plan.days.push(day);
    await savePlan(block, plan);
  } else {
    if (!await confirmBox('Create a new draft program for ' + c.name + ' with ' + label + '?', 'Create')) return;
    await q(sb.from('coachpilot_programs').insert({ workspace_id: c.workspace_id, client_id: AI.cid, block_number: 1, start_date: manilaDate(), weeks: 4, status: 'draft', plan: { minutes: c.sessionMinutes || 60, model: 'Foundation', requestedMethod: '', blockGoal: c.goal || '', days: [day] } }));
  }
  m.applied = true; await loadAll(); notify('Applied to ' + c.name.split(' ')[0] + '’s program.');
}
async function aiSaveMeal(i) {
  const m = aiThread()[Number(i)], meal = m?.meal; if (!meal) return;
  const t = meal.totals || {}, c = client(AI.cid), sel = $('aiMealSel' + i);
  const desc = textValue((meal.title || 'Meal') + ': ' + (meal.items || []).map(x => x.name + (x.portion ? ' (' + x.portion + ')' : '')).join(', '), 300);
  const g = v => Math.min(400, Math.max(0, round(number(v))));
  await q(sb.from('coachpilot_nutrition_logs').insert({ workspace_id: c.workspace_id, client_id: AI.cid, log_date: manilaDate(), meal: sel?.value || aiMeal(), description: desc + ' · AI estimate', calories: Math.min(5000, Math.max(0, Math.round(number(t.calories)))), protein_g: g(t.protein_g), carbs_g: Math.min(900, Math.max(0, round(number(t.carbs_g)))), fat_g: Math.min(300, Math.max(0, round(number(t.fat_g)))) }));
  m.saved = true; await loadAll(); notify('Saved to ' + c.name.split(' ')[0] + '’s food log.');
}
function aiPhoto(file) {
  if (!file) return;
  if (!/^image\//.test(file.type)) { notify('Pick a photo.', true); return; }
  const img = new Image(), url = URL.createObjectURL(file);
  img.onload = () => {
    const s = Math.min(1, 1024 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
    cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    const d = cv.toDataURL('image/jpeg', 0.8); URL.revokeObjectURL(url);
    AI.imgUrl = d; AI.img = d.split(',')[1]; render();
  };
  img.onerror = () => { URL.revokeObjectURL(url); notify('That photo could not be opened. Try a JPG or PNG.', true); };
  img.src = url;
}
function aiSettingsCard() {
  const a = D.ai, prov = a?.provider || 'anthropic';
  return '<section class="card"><h2>AI assistant</h2>' +
    (a ? '<p>Connected: <b>' + esc(AI_PROVIDERS.find(p => p[0] === a.provider)?.[1]) + '</b> · key ' + esc(a.key_hint || '') + '<br><small class="muted">Model ' + esc(a.model) + ' · limit ' + a.daily_limit + ' requests/day</small></p>' : '<p class="muted">Not connected. The AI Coach uses your own AI account, billed by the provider.</p>') +
    '<form id="aiSettings"><div class="fields">' + '<label>Provider<select name="provider" data-change="aiProvider">' + options(AI_PROVIDERS, prov) + '</select></label>' + field('Model', 'model', a?.model || AI_MODELS[prov], 'text', 'maxlength="80" required') +
    field(a ? 'New API key (leave blank to keep)' : 'API key', 'key', '', 'password', 'autocomplete="off" maxlength="300"' + (a ? '' : ' required')) + field('Daily request limit', 'daily_limit', a?.daily_limit || 150, 'number', 'min="1" max="2000" required') + '</div>' +
    '<div class="row"><button class="primary">' + (a ? 'Save' : 'Connect AI') + '</button>' + (a ? button('Remove key', 'aiRemoveKey', '', 'danger') : '') + '</div></form>' +
    '<p class="line muted"><small>Get a key: <a href="' + AI_KEYS[prov] + '" target="_blank" rel="noopener" id="aiKeyLink">' + esc(AI_KEYS[prov].replace('https://', '')) + '</a>. Set a monthly spending limit there too. Your key is stored encrypted on the server and is never shown again or sent to clients. When you use the AI, the client’s first name, goal, coach notes, program and recent logs are sent to that provider.</small></p></section>';
}
// ---------- Event wiring ----------
const actions = {
  aiMode: m => { AI.mode = m === 'nutrition' ? 'nutrition' : 'workout'; AI.img = ''; AI.imgUrl = ''; }, aiChip: t => aiSend(t), aiApply, aiSaveMeal,
  aiClear: () => { AI.threads[AI.cid + '|' + AI.mode] = []; }, aiClearImg: () => { AI.img = ''; AI.imgUrl = ''; }, goSettings: () => go('settings'),
  goAI: id => { AI.mode = 'workout'; go('ai/' + id); }, goAINutrition: id => { AI.mode = 'nutrition'; go('ai/' + id); },
  aiRemoveKey: async () => { if (!await confirmBox('Remove the AI key? The AI Coach will stop working until you connect a key again.', 'Remove', true)) return; await q(sb.rpc('cp_clear_ai_key', { ws: S.ws.id })); await loadAISettings(); notify('AI key removed.'); },
  retry: () => boot(), skipPassword: () => { history.replaceState(null, '', location.pathname); return boot(); }, sync: () => refresh(false), signOut: async () => { await sb.auth.signOut(); },
  changePassword: () => modal('Change password', field('New password (8+ characters)', 'password', '', 'password', 'required minlength="8" autocomplete="new-password"'), async f => { await q(sb.auth.updateUser({ password: f.get('password') })); notify('Password changed.'); }),
  goClient: id => go('client/' + id), gotoProgram: id => go('program/' + id), gotoHabits: id => go('habits/' + id), goProgram: () => go('myprogram'),
  editClient: id => editClient(id), setClientPassword: id => setClientPassword(id), noop: () => {},
  quickLift, pasteLifts, deleteLift: async id => { if (!await confirmBox('Delete this past lift?', 'Delete', true)) return; await q(sb.from('coachpilot_historical_lifts').delete().eq('id', id)); await loadAll(); },
  addMetric: id => metricDialog(id), addPhoto: id => photoDialog(id),
  deletePhoto: async id => { const p = D.photos.find(x => x.id === id); if (!await confirmBox('Delete this photo permanently?', 'Delete', true)) return; await q(sb.storage.from('coachpilot-photos').remove([p.storage_path])); await q(sb.from('coachpilot_progress_photos').delete().eq('id', id)); await loadAll(); },
  weeklyForm: id => weeklyForm(id), reviewCheckin: id => reviewCheckin(id), targetsDialog: id => targetsDialog(id), mealDialog: id => mealDialog(id),
  water: id => addWater(id, 250), water500: id => addWater(id, 500), deleteFood: async id => { await q(sb.from('coachpilot_nutrition_logs').delete().eq('id', id)); await loadAll(); },
  goChat: id => go('chat/' + id), goChatSelf: () => go('chat'), goCheckins: id => go('checkins/' + id), goNutrition: id => go('nutrition/' + id),
  startWorkout: async ref => { const [blk, day] = ref.split('|'); const sid = await q(sb.rpc('cp_client_start_workout', { p_block: Number(blk), p_day: day, p_date: manilaDate() })); await loadAll(); go('workout/' + sid); },
  finishWorkout: id => finishDialog(id), addCredits: id => creditsDialog(id, 1), removeCredits: id => creditsDialog(id, -1), invite: id => inviteClient(id),
  revoke: async id => { if (!await confirmBox('Revoke ' + client(id).name + '’s access? They will no longer see their program or sessions. Their records stay with you.', 'Revoke', true)) return; await q(sb.rpc('cp_revoke_client', { cid: id })); await loadAll(); notify('Access revoked.'); },
  bookFor: id => editSession('', id), openSession: id => go('workout/' + id), openWorkout: id => go('workout/' + id),
  generate, editExercise, swap: ref => swapExercise(ref), addExercise: ref => swapExercise(ref, true), moveUp: r => changeOrder(r, 'moveUp'), moveDown: r => changeOrder(r, 'moveDown'), deleteExercise: r => changeOrder(r, 'deleteExercise'),
  approve: async id => { await q(sb.from('coachpilot_programs').update({ status: 'approved', approved_at: new Date().toISOString() }).eq('id', id)); await loadAll(); notify('Approved. Your client can now see this block.'); },
  unapprove: async id => { await q(sb.from('coachpilot_programs').update({ status: 'draft' }).eq('id', id)); await loadAll(); notify('Moved back to draft.'); },
  deleteBlock: async id => { if (!await confirmBox('Delete this program block? Logged workouts stay saved.', 'Delete', true)) return; await q(sb.from('coachpilot_programs').delete().eq('id', id)); await loadAll(); },
  printProgram, editSession: id => editSession(id),
  removeSession: async id => { const s = session(id); if (!await confirmBox('Delete this session' + (s.creditCharged ? ' and restore its credit' : '') + '?', 'Delete', true)) return;
    if (s.creditCharged) await q(sb.from('coachpilot_sessions').update({ status: 'cancelled' }).eq('id', id)); await q(sb.from('coachpilot_sessions').delete().eq('id', id)); $('dialog').close(); await loadAll(); notify('Session deleted.'); },
  done: id => attendance(id, 'done'), noShow: id => attendance(id, 'no-show'), cancel: id => attendance(id, 'cancelled'), sessionMessage: id => copy(sessionMessage(session(id))),
  checkIn: checkInDialog, confirmAttend: async id => { await q(sb.rpc('cp_client_confirm', { sid: id })); await loadAll(); notify('Thanks! Your coach can see you attended.'); },
  wkTab: id => { wk(route().id).tab = (id === 'w' || id === 'c') ? id : Number(id); window.scrollTo({ top: 0, behavior: 'smooth' }); },
  wkBack: () => { if (history.length > 1) history.back(); else go(S.mode === 'client' ? 'workouts' : 'today'); },
  startTimer: async id => { await saveMeta(session(id), null, new Date().toISOString()); },
  setDone: async ref => { const row = document.querySelector('[data-set="' + ref + '"]'); if (!row) return; await recordSet(row, row.dataset.done !== '1'); },
  addSet: i => { const s = session(route().id), e = workout(s).exercises[Number(i)], st = wk(s.sessionId); st.added[e.exercise] = (st.added[e.exercise] || 0) + 1; },
  unit: async ref => { const [i, u] = ref.split('|'), s = session(route().id), e = workout(s).exercises[Number(i)]; await saveMeta(s, { units: { ...(metaOf(s).units || {}), [e.exercise]: u } }); },
  exTimer: i => { const s = session(route().id), e = workout(s).exercises[Number(i)], st = wk(s.sessionId), t = st.exT[e.exercise] || (st.exT[e.exercise] = { start: 0, elapsed: 0 });
    if (t.start) { t.elapsed += Date.now() - t.start; t.start = 0; } else t.start = Date.now(); },
  restAdd: () => { const st = wk(route().id); if (st.rest) { st.rest.end += 15000; st.rest.buzzed = false; } }, restSkip: () => { wk(route().id).rest = null; },
  warmDone: async name => { const s = session(route().id), cur = metaOf(s).warm || []; await saveMeta(s, { warm: cur.includes(name) ? cur.filter(x => x !== name) : [...cur, name] }, cur.length ? null : new Date().toISOString()); },
  warmAll: async id => { const s = session(id); await saveMeta(s, { warm: warmupFor(planFor(s) || workout(s)).map(x => x.n) }, new Date().toISOString()); wk(id).tab = 0; },
  warmSwitch: async i => {
    const s = session(route().id), ref = planRef(s); if (!ref) return; i = Number(i);
    const plan = structuredClone(definition(ref.b)), day = plan.days[ref.di], list = warmupFor(day).map(x => x.n);
    const cat = WARM.mobility.some(x => x.n === list[i]) ? WARM.mobility : WARM.activation;
    const opts = cat.filter(x => !list.includes(x.n)); if (!opts.length) return;
    const cur = cat.findIndex(x => x.n === list[i]); list[i] = (cat.slice(cur + 1).find(x => !list.includes(x.n)) || opts[0]).n;
    day.warmupList = list; await savePlan(ref.b, plan); notify('Warm-up updated for this program.');
  },
  coolMode: async mode => { const s = session(route().id); await saveMeta(s, { cooldownMode: mode });
    const ref = planRef(s); if (S.mode === 'coach' && ref) { const plan = structuredClone(definition(ref.b)); plan.days[ref.di].cooldownMode = mode; await savePlan(ref.b, plan); } },
  coolDone: async k => { const s = session(route().id), cur = metaOf(s).cool || []; await saveMeta(s, { cool: cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k] }); },
  wkMenu: i => wkMenu(session(route().id), Number(i)),
  wkAdd: id => { const ref = planRef(session(id)); if (ref) swapExercise(ref.b.id + ':' + ref.di, true); },
  toggleTheme: () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'),
  editLibrary: id => editLibrary(id), habitCell, editHabits, habitWeek: n => { habitWeek = shift(habitWeek, Number(n)); },
  habitDone: async hid => { await habitCell(hid + '|' + manilaDate()); const cur = D.habitLogs.find(l => l.habit_id === hid && l.log_date === manilaDate()); if (cur?.status === 2) await habitCell(hid + '|' + manilaDate()); },
  backup, loadAudit: async () => { const rows = await q(sb.from('coachpilot_audit_logs').select('*').eq('workspace_id', S.ws.id).order('at', { ascending: false }).limit(25));
    $('audit').innerHTML = rows.map(r => '<p class="line"><small>' + esc(new Date(r.at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })) + ' · ' + esc(r.action) + ' · ' + esc(r.table_name.replace('coachpilot_', '')) + (r.actor === S.user.id ? ' · you' : '') + '</small></p>').join('') || '<p class="muted">No activity yet.</p>'; }
};
const noRedraw = new Set(['aiChip', 'goAI', 'goAINutrition', 'goSettings', 'finishWorkout', 'wkMenu', 'wkAdd', 'toggleTheme', 'quickLift', 'pasteLifts', 'noop', 'addMetric', 'addPhoto', 'weeklyForm', 'reviewCheckin', 'targetsDialog', 'mealDialog', 'startWorkout', 'finishWorkout', 'goChat', 'goChatSelf', 'goCheckins', 'goNutrition', 'setClientPassword', 'skipPassword', 'retry', 'sessionMessage', 'invite', 'printProgram', 'backup', 'loadAudit', 'changePassword', 'stopwatch', 'resetClock', 'copyText']);
document.addEventListener('click', async e => {
  const auth = e.target.closest('[data-auth]'); if (auth) { authView(auth.dataset.auth); return; }
  const nav = e.target.closest('[data-go]'); if (nav) { go(nav.dataset.go); return; }
  const c = e.target.closest('button[data-action]'); if (!c || !actions[c.dataset.action]) return;
  const a = c.dataset.action;
  c.disabled = true;
  try { await actions[a](c.dataset.id); if (!$('dialog').open && !noRedraw.has(a)) render(); }
  catch (err) { notify(friendly(err), true); }
  finally { if (c.isConnected) c.disabled = false; }
});
document.addEventListener('change', async e => {
  const t = e.target;
  try {
    const ch = t.dataset.change;
    if (ch === 'pickProgramClient') go('program/' + t.value);
    if (ch === 'pickHabitClient') go('habits/' + t.value);
    if (ch === 'pickChatClient') go('chat/' + t.value);
    if (ch === 'pickNutritionClient') go('nutrition/' + t.value);
    if (ch === 'aiClient') go('ai/' + t.value);
    if (ch === 'aiPhoto') { aiPhoto(t.files?.[0]); t.value = ''; }
    if (ch === 'aiProvider') { const f = t.form, m = f.elements.model; if (!m.value || Object.values(AI_MODELS).includes(m.value)) m.value = AI_MODELS[t.value]; const l = $('aiKeyLink'); if (l) { l.href = AI_KEYS[t.value]; l.textContent = AI_KEYS[t.value].replace('https://', ''); } }
    if (ch === 'filterClient') { sessionFilter.client = t.value; render(); }
    if (ch === 'filterDate') { sessionFilter.date = t.value; render(); }
    if (ch === 'libPattern') { libraryFilter.p = t.value; render(); }
    const row = t.closest('[data-set]');
    if (row && t.dataset.log && row.dataset.done === '1') { await recordSet(row, true); notify('Set updated.'); }
    if (row && t.dataset.log === 'rpe') t.classList.toggle('on', !!t.value);
    if (t.dataset.exnote !== undefined) { const s = session(route().id); await saveMeta(s, { notes: { ...(metaOf(s).notes || {}), [t.dataset.exnote]: textValue(t.value, 500) } }); notify('Note saved.'); }
  } catch (err) { notify(friendly(err), true); }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'memberSearch' || t.id === 'libSearch') {
    if (t.id === 'memberSearch') memberSearch = t.value; else libraryFilter.q = t.value;
    const pos = t.selectionStart; render(); const n = $(t.id); if (n) { n.focus(); n.setSelectionRange(pos, pos); }
  }
});
document.addEventListener('submit', async e => {
  const f = e.target;
  if (f.id === 'chatForm') { e.preventDefault(); await sendMessage(f); return; }
  if (f.id === 'aiForm') { e.preventDefault(); await aiSend($('aiInput')?.value); return; }
  if (f.id === 'aiSettings') {
    e.preventDefault(); const v = Object.fromEntries(new FormData(f)), btn = f.querySelector('button.primary'); btn.disabled = true;
    try { await q(sb.rpc('cp_set_ai_key', { ws: S.ws.id, p_provider: v.provider, p_model: textValue(v.model, 80), p_key: String(v.key || '').trim(), p_daily_limit: Math.round(number(v.daily_limit, 150)) })); await loadAISettings(); notify(v.key ? 'AI connected. Open AI Coach to try it.' : 'AI settings saved.'); render(); }
    catch (err) { notify(friendly(err), true); } finally { btn.disabled = false; }
    return;
  }
  if (f.id === 'wsForm') {
    e.preventDefault(); const btn = f.querySelector('button'); btn.disabled = true;
    try { await q(sb.rpc('cp_create_workspace', { ws_name: textValue(new FormData(f).get('name'), 120) })); await boot(); go('today'); } catch (err) { notify(friendly(err), true); } finally { btn.disabled = false; }
  }
  if (f.id === 'wsSettings') {
    e.preventDefault(); const v = Object.fromEntries(new FormData(f));
    try { S.ws = await q(sb.from('coachpilot_workspaces').update({ name: textValue(v.name, 120), coach_mobile: textValue(v.coach_mobile, 40), coach_email: textValue(v.coach_email, 200), load_step: number(v.load_step, 2.5) }).eq('id', S.ws.id).select().single()); notify('Saved.'); render(); }
    catch (err) { notify(friendly(err), true); }
  }
});
window.addEventListener('online', () => { notify('Back online.'); flushLogs().then(() => refresh()); });
// Never leave a blank screen: show unexpected errors as a message.
window.addEventListener('error', e => { if (e.message && !/ResizeObserver|Script error/i.test(e.message)) notify('Something went wrong: ' + friendly(e.message) + ' Pull down to refresh.', true); });
window.addEventListener('unhandledrejection', e => { notify(friendly(e.reason), true); });
// Auto-update: when a new version is deployed, reload once so phones never run an old copy.
async function checkVersion() {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) return;
    const v = (await r.json()).version;
    if (v && v !== C.appVersion && !busy()) {
      const key = 'cp-updated-to-' + v;
      if (safeStorage.getItem(key)) return;
      safeStorage.setItem(key, '1');
      location.replace(location.pathname + '?v=' + encodeURIComponent(v) + location.hash);
    }
  } catch { /* offline */ }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkVersion(); });
window.addEventListener('offline', () => notify('You are offline. Changes can’t be saved until you reconnect.', true));

// Auto-update: if a newer version is published, reload once so phones never run stale code.
async function checkForUpdate() {
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const { version } = await r.json();
    if (version && version !== C.appVersion && !sessionStorage.getItem('cp-reloaded-' + version)) {
      sessionStorage.setItem('cp-reloaded-' + version, '1');
      location.replace(location.pathname + '?v=' + encodeURIComponent(version) + location.hash);
    }
  } catch { /* offline or blocked: keep running */ }
}
if (!linkTokens) checkForUpdate();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !linkTokens) checkForUpdate(); });
function setTheme(t) { document.documentElement.dataset.theme = t; safeStorage.setItem('cp-theme', t); const b = $('themeBtn'); if (b) b.textContent = t === 'dark' ? '☀︎' : '☾'; }
setTheme(safeStorage.getItem('cp-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
checkVersion();
if (linkError) { history.replaceState(null, '', location.pathname); setTimeout(() => notify(linkError.replace(/\+/g, ' ') + '. Ask your coach for a new link.', true), 300); }
boot();
})();
