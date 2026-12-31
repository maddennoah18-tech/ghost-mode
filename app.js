// Ghost Mode: the screens. Scoring rules live in score.js, saved data in data.js,
// and everything the ghost says in lines.txt.

const KEY = 'ghost-mode-v1';
const LONG_REST = 3 * 60;          // seconds before the ghost complains
const MISSED_DAYS = 5;             // days away before it is a comeback
const FORGOTTEN = 6 * 3600 * 1000; // an unfinished workout this old ended at its last set
const KINDS = { last: 'Last session', 90: '90 days ago', best: 'All-time best' };
const KIND_ORDER = ['last', '90', 'best'];

const $ = id => document.getElementById(id);
const app = $('app'), sheet = $('sheet'), toastBox = $('toast');
const esc = text => String(text).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

let S;                        // everything that is saved
let view = { name: 'home' };  // which screen is showing
let draft = {};               // weight and reps typed but not logged yet, by exercise
let undo = null;              // the saved data before the last risky change
let LINES = {};
let line = '';                // what the ghost is saying now
let split = 50;               // how much of the arena is yours, in percent
let restSaidFor = 0;          // the set the ghost already complained about
let lastLog = 0;

/* ---------- saving ---------- */

function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
    if (raw) return Data.clean(JSON.parse(raw)).state;
  } catch {
    // Unreadable data is set aside, never thrown away.
    try { if (raw) localStorage.setItem(KEY + '-unreadable', raw); } catch {}
    setTimeout(() => toast('Your saved data could not be read. Import a backup if you have one.'), 0);
    if (raw) return Data.blank();
  }
  return Data.fresh(Date.now());
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(S));
    return true;
  } catch {
    toast('Not saved! This phone is blocking storage or is full. Export a backup now.');
    return false;
  }
}

// Every change goes through here. Give `message` to offer an Undo button.
function change(fn, message) {
  const before = message ? JSON.stringify(S) : null;
  fn();
  const saved = save();
  undo = before;
  render();
  if (saved && message) toast(message, true);
  else if (saved) hideToast();
}

/* ---------- small helpers ---------- */

const exercise = id => S.exercises.find(e => e.id === id);
const isBw = id => !!(exercise(id) || {}).bw;
const hasSets = w => !!w && w.rounds.some(r => r.sets.length);
const allSets = w => w.rounds.flatMap(r => r.sets);
const lastSetTime = w => Math.max(0, ...allSets(w).map(s => s.t));
const isLight = () => S.lightUntil > Date.now();
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function num(n, bodyweight) {
  const digits = bodyweight ? 1 : 0;
  return (Math.abs(n) < 0.05 ? 0 : n).toLocaleString(undefined, { maximumFractionDigits: digits });
}
const weight = w => w.toLocaleString(undefined, { maximumFractionDigits: 2 });
const setText = (s, bw) => bw ? plural(s.r, 'rep') : `${weight(s.w)} × ${s.r}`;

function day(t) {
  const d = new Date(t), now = new Date();
  const options = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== now.getFullYear()) options.year = 'numeric';
  return d.toLocaleDateString(undefined, options);
}

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function ghostName(ghost, kind) {
  if (ghost.oldest) return `Oldest session, ${day(ghost.date)}`;
  return `${KINDS[kind]}, ${day(ghost.date)}`;
}

// Picks a line without repeating until the whole group has been used.
const bags = {};
function say(group) {
  const all = LINES[group] || [];
  if (!all.length) { line = 'Do the set.'; return; }
  if (!bags[group] || !bags[group].length) {
    bags[group] = all.filter(l => all.length === 1 || l !== line).sort(() => Math.random() - 0.5);
  }
  line = bags[group].pop();
}

let toastTimer;
function toast(message, canUndo) {
  toastBox.innerHTML = `<span>${esc(message)}</span>${canUndo ? '<button data-act="undo">Undo</button>' : ''}`;
  toastBox.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, canUndo ? 8000 : 6000);
}
function hideToast() { toastBox.hidden = true; }

function go(name, more) {
  view = { name, ...more };
  render();
  scrollTo(0, 0);
}

/* ---------- pieces used on several screens ---------- */

const GHOST_SVG = `<svg class="ghost-mark" viewBox="0 0 64 64" aria-hidden="true">
  <path class="solid" d="M32 6C19 6 11 16 11 29v28l7-6 7 6 7-6z"/>
  <path class="faded" d="M32 6c13 0 21 10 21 23v28l-7-6-7 6-7-6z"/>
  <circle cx="25" cy="28" r="4"/><circle cx="39" cy="28" r="4"/></svg>`;

const speech = () => `<p class="line" id="line">${esc(line)}</p>`;

const kindPicker = (selected, act) => `
  <div class="segments" role="group" aria-label="Choose your ghost">
    ${KIND_ORDER.map(k =>
      `<button data-act="${act}" data-kind="${k}" aria-pressed="${k === selected}">${KINDS[k]}</button>`).join('')}
  </div>`;

const stepper = (id, label, value, step, decimals) => `
  <div class="stepper">
    <button data-act="step" data-for="${id}" data-by="${-step}" aria-label="${label}: minus ${step}">−</button>
    <label><input id="${id}" value="${value}" inputmode="${decimals ? 'decimal' : 'numeric'}"
      autocomplete="off" enterkeyhint="done"><span>${label}</span></label>
    <button data-act="step" data-for="${id}" data-by="${step}" aria-label="${label}: plus ${step}">+</button>
  </div>`;

const steppers = (prefix, set, bw) =>
  (bw ? '' : stepper(prefix + 'w', 'pounds', set.w, 5, true)) + stepper(prefix + 'r', 'reps', set.r, 1, false);

// Reads the number boxes. Returns null, and says why, if they make no sense.
function readSteppers(prefix, bw) {
  const read = id => Number($(id).value.trim().replace(',', '.') || NaN);
  const r = read(prefix + 'r');
  const w = bw ? 0 : Math.round(read(prefix + 'w') * 100) / 100;
  if (!bw && !(w > 0 && w <= 2000)) { toast('Enter a weight from 1 to 2,000 pounds.'); return null; }
  if (!Number.isInteger(r) || r < 1 || r > 1000) { toast('Enter whole reps, from 1 to 1,000.'); return null; }
  return { w, r };
}

/* ---------- home ---------- */

function homeScreen() {
  const record = Score.record(S.workouts, isBw);
  const latest = Math.max(0, ...S.workouts.map(w => w.end));
  const away = Math.floor((Date.now() - latest) / Score.DAY);
  if (!line) say(latest && away >= MISSED_DAYS ? 'coming back' : S.workouts.length ? 'starting' : 'creating');
  const running = hasSets(S.active);
  const light = isLight();
  return `
    <header class="brand">${GHOST_SVG}<h1><span>Ghost</span> Mode</h1></header>
    ${installNote()}
    ${S.workouts.some(w => w.sample) ? `
      <div class="note"><p><b>These are sample workouts.</b> Look around, then clear them to start your own record.</p>
      <button data-act="clear-sample">Clear sample data</button></div>` : ''}
    <dl class="record" aria-label="Your overall record">
      <div class="w"><dd>${record.win}</dd><dt>Wins</dt></div>
      <div class="l"><dd>${record.loss}</dd><dt>Losses</dt></div>
      <div class="t"><dd>${record.tie}</dd><dt>Ties</dt></div>
    </dl>
    ${speech()}
    <button class="big" data-act="start">${running ? 'Resume workout' : 'Start workout'}</button>
    ${!S.workouts.length && !running ? `<p class="hint">First workout. You're creating the ghost. Next time, you fight it.</p>` : ''}
    <h2>Your ghost</h2>
    ${kindPicker(S.kind, 'kind')}
    <button class="switch" role="switch" aria-checked="${light}" data-act="light">
      <span><b>Planned light week</b><small>${light
        ? `On until ${day(S.lightUntil)}. Losses don't count.`
        : 'Lasts 7 days. Losses won\'t count.'}</small></span><i></i>
    </button>
    <nav class="pair">
      <button data-act="go" data-to="history">History</button>
      <button data-act="go" data-to="backup">Backup</button>
    </nav>
    <p class="fine">Sore is fine. Pain is not. If something hurts, stop.</p>`;
}

function installNote() {
  if (navigator.standalone !== false) return ''; // only iPhone Safari, before installing
  return `<div class="note"><p><b>Add this to your Home Screen before you log anything.</b>
    Tap Share, then Add to Home Screen. Workouts saved here in Safari don't move to the icon.</p></div>`;
}

/* ---------- choose an exercise ---------- */

function pickScreen() {
  const a = S.active;
  const lastDone = {};
  for (const w of S.workouts) for (const r of w.rounds) lastDone[r.ex] = Math.max(lastDone[r.ex] || 0, w.start);
  const inPlay = id => a && a.rounds.find(r => r.ex === id && r.sets.length);
  const list = [...S.exercises].sort((x, y) =>
    !!inPlay(y.id) - !!inPlay(x.id) || (lastDone[y.id] || 0) - (lastDone[x.id] || 0) || x.name.localeCompare(y.name));
  return `
    <header class="bar"><button data-act="go" data-to="home">‹ Home</button>
      ${a && a.light ? '<span class="tag">Light week</span>' : ''}</header>
    <h1 class="title">Pick an exercise</h1>
    <ul class="list">${list.map(e => {
      const r = inPlay(e.id);
      let note = lastDone[e.id] ? `Last done ${day(lastDone[e.id])}` : 'No ghost yet';
      let mood = '';
      if (r) {
        const { compare } = standing(r);
        mood = compare ? compare.verdict : '';
        note = `${plural(r.sets.length, 'set')} · ${compare ? leadText(compare, e.bw) : 'Creating the ghost'}`;
      }
      const removable = !r && !lastDone[e.id];
      return `<li><button class="row" data-act="open" data-ex="${esc(e.id)}"><b>${esc(e.name)}</b><small class="${mood}">${esc(note)}</small></button>
        ${removable ? `<button class="remove" data-act="remove-exercise" data-ex="${esc(e.id)}" aria-label="Remove ${esc(e.name)}">×</button>` : ''}</li>`;
    }).join('')}</ul>
    <button class="plain" data-act="new-exercise">+ New exercise</button>
    ${hasSets(a) ? '<div class="dock"><button class="big" data-act="finish">Finish workout</button></div>' : ''}`;
}

/* ---------- the fight ---------- */

const currentRound = () => S.active && S.active.rounds.find(r => r.ex === view.ex);

function standing(round) {
  const bw = isBw(round.ex);
  const ghost = Score.pickGhost(S.workouts, round.ex, bw, round.kind, S.active.start);
  return { bw, ghost, compare: ghost && Score.compare(round.sets, ghost.sets, bw, false) };
}

function leadText(c, bw) {
  if (c.verdict === 'win') return `You lead by ${num(c.lead, bw)}`;
  if (c.verdict === 'loss') return `Ghost leads by ${num(-c.lead, bw)}`;
  return 'Tied';
}

function battleScreen() {
  const round = currentRound(), ex = exercise(view.ex);
  const { bw, ghost, compare: c } = standing(round);
  const n = round.sets.length;
  const next = ghost && ghost.sets[n];
  const start = draft[view.ex] || Score.startingNumbers(S.workouts, round, S.active.start);
  const you = c ? c.you : Score.volume(round.sets, bw);

  let headline, detail;
  if (!ghost) {
    headline = n ? 'Building the ghost' : "You're creating the ghost";
    detail = S.active.light ? 'Light sessions never become ghosts.' : 'Whatever you log here is what you must beat next time.';
  } else if (!n) {
    headline = `Beat ${setText(ghost.sets[0], bw)}`;
    detail = `Ghost did ${plural(ghost.sets.length, 'set')}`;
  } else {
    headline = leadText(c, bw);
    const left = c.setsLeft ? `Ghost has ${plural(c.setsLeft, 'set')} left` : 'Ghost is done';
    detail = c.verdict === 'tie'
      ? `${c.lead < 0 ? `${num(-c.lead, bw)} back` : `${num(c.lead, bw)} up`}, too close to call. ${left}`
      : left;
  }

  const rows = Math.max(n + 1, ghost ? ghost.sets.length : 0);
  return `<section class="battle">
    <header class="bar">
      <button data-act="go" data-to="pick">‹ Exercises</button>
      <span id="rest" class="rest"></span>
      <button data-act="finish" ${hasSets(S.active) ? '' : 'hidden'}>Finish</button>
    </header>
    <h1 class="title"><span>${esc(ex.name)}</span> <small>Set ${n + 1}</small>${S.active.light ? '<span class="tag">Light week</span>' : ''}</h1>
    <div class="arena" id="arena" style="--split:${split}%">
      <div class="you"><h2>You</h2>${bigNumber(you, bw)}
        <small>${n && c ? `includes +${num(c.showing, bw)} for showing up${c.extra ? `, +${num(c.extra, bw)} extra reps` : ''}` : bw ? 'reps' : 'weight × reps'}</small></div>
      <div class="ghost"><h2>Ghost</h2>${ghost ? bigNumber(c.ghost, bw) : '<strong>?</strong>'}
        <small>${ghost ? esc(ghostName(ghost, round.kind)) : 'Nobody here yet'}</small></div>
    </div>
    <div class="lead ${n && c ? c.verdict : ''}" aria-live="polite"><strong>${headline}</strong><span>${detail}</span></div>
    ${speech()}
    ${!n && ghost ? kindPicker(round.kind, 'round-kind') : ''}
    <ol class="sets" id="sets">${Array.from({ length: rows }, (_, i) => {
      const mine = round.sets[i], theirs = ghost && ghost.sets[i];
      return `<li class="${i === n ? 'now' : ''}">
        ${mine ? `<button data-act="edit" data-set="${esc(mine.id)}" aria-label="Edit set ${i + 1}: ${setText(mine, bw)}">${setText(mine, bw)}</button>` : '<span class="empty">–</span>'}
        <i>${i + 1}</i><span class="theirs">${theirs ? setText(theirs, bw) : '–'}</span></li>`;
    }).join('')}</ol>
    <div class="controls">
      ${steppers('draft-', start, bw)}
      <button class="big" data-act="log">Log set${next ? ` <small>Ghost: ${setText(next, bw)}</small>` : ''}</button>
    </div>
  </section>`;
}

function bigNumber(n, bw) {
  const text = num(n, bw);
  return `<strong class="${text.length > 6 ? 'long' : text.length > 4 ? 'mid' : ''}">${text}</strong>`;
}

// The line between you and the ghost slides toward whoever is losing.
function moveSplit() {
  const arena = $('arena');
  if (!arena) return;
  const round = currentRound(), { compare: c } = standing(round);
  const target = c && round.sets.length ? 50 + Math.max(-8, Math.min(8, c.lead / c.full * 60)) : 50;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    split = target;
    arena.style.setProperty('--split', target + '%');
  }));
  const now = app.querySelector('.sets .now'), box = $('sets');
  if (now && box) {
    const top = now.offsetTop - box.offsetTop;
    box.scrollTop = Math.min(top, top - box.clientHeight + now.offsetHeight * 1.5);
  }
}

function startWorkout() {
  if (!hasSets(S.active)) {
    S.active = { id: uid(), start: Date.now(), end: null, light: isLight(), sample: false, rounds: [] };
    draft = {};
  }
  go('pick');
}

function openExercise(id) {
  if (!S.active) return startWorkout();
  if (!S.active.rounds.some(r => r.ex === id)) S.active.rounds.push({ ex: id, kind: S.kind, sets: [] });
  save();
  const round = S.active.rounds.find(r => r.ex === id), { ghost, compare: c } = standing(round);
  split = 50;
  if (!ghost) say(S.active.light ? 'light week' : 'creating');
  else if (round.sets.length) say(groupFor(c));
  else say(S.active.light ? 'light week' : 'starting');
  go('battle', { ex: id });
}

const groupFor = c =>
  c.verdict === 'win' ? 'winning' : c.verdict === 'tie' ? 'tied' : S.active.light ? 'light week' : 'losing';

function logSet() {
  if (Date.now() - lastLog < 600) return; // ignore an accidental double tap
  const round = currentRound(), bw = isBw(round.ex);
  const set = readSteppers('draft-', bw);
  if (!set) return;
  lastLog = Date.now();
  document.activeElement.blur();
  change(() => {
    if (!hasSets(S.active)) S.active.start = lastLog;
    const wasRecord = Score.isRecord(S.workouts, S.active, round, bw);
    round.sets.push({ id: uid(), w: set.w, r: set.r, t: lastLog });
    delete draft[round.ex];
    const { ghost, compare: c } = standing(round);
    if (!ghost) say(S.active.light ? 'light week' : 'creating');
    else if (!wasRecord && Score.isRecord(S.workouts, S.active, round, bw)) say('new record');
    else say(groupFor(c));
  });
}

function tickRest() {
  const box = $('rest');
  if (!box || !S.active) return;
  const last = lastSetTime(S.active);
  const seconds = (Date.now() - last) / 1000;
  if (!last || seconds < 0 || seconds > 3600) { box.textContent = ''; return; }
  box.textContent = 'Rest ' + clock(seconds);
  box.classList.toggle('over', seconds >= LONG_REST);
  if (seconds >= LONG_REST && restSaidFor !== last) {
    restSaidFor = last;
    say('long rest');
    $('line').textContent = line;
  }
}

/* ---------- finishing ---------- */

function finishSheet() {
  const short = S.active.rounds.filter(r => r.sets.length).map(r => ({ r, ...standing(r) }))
    .filter(x => x.compare && x.compare.setsLeft);
  openSheet(`
    <h2>Finish workout?</h2>
    ${short.length ? `<p>The ghost still has sets left. Finish now and they all count for the ghost:</p>
      <ul class="left">${short.map(x => `<li><b>${esc(exercise(x.r.ex).name)}</b> ${plural(x.compare.setsLeft, 'set')} left</li>`).join('')}</ul>`
      : '<p>Time to see who won.</p>'}
    <button class="big" data-act="finish-now">Finish</button>
    <button class="plain" data-act="close">Keep going</button>
    <button class="quiet" data-act="discard">Throw this workout away</button>`);
}

function finishWorkout() {
  closeSheet();
  const a = S.active;
  change(() => {
    const last = lastSetTime(a);
    a.rounds = a.rounds.filter(r => r.sets.length);
    a.end = Math.max(a.start, Date.now() - last > FORGOTTEN ? last : Date.now());
    S.workouts.push(a);
    S.active = null;
    draft = {};
    const j = Score.judge(S.workouts, a, isBw);
    say({ win: j.rounds.some(r => r.record) ? 'new record' : 'winning', loss: 'losing', tie: 'tied', light: 'light week', new: a.light ? 'light week' : 'creating' }[j.verdict]);
    view = { name: 'result', id: a.id };
  });
  scrollTo(0, 0);
}

const VERDICTS = {
  win: ['WIN', 'You beat your past self.'],
  loss: ['LOSS', 'Your past self took this one.'],
  tie: ['TIE', 'Dead even with your past self.'],
  light: ['LIGHT', "Planned light week. This one can't count as a loss."],
  new: ['GHOST MADE', 'Next time, this is who you fight.'],
};

function roundRows(j) {
  return `<ul class="rounds">${j.rounds.map(({ round, bw, ghost, result, verdict, record }) => `
    <li class="${verdict}"><b>${esc(exercise(round.ex).name)}${record ? ' <em>New record</em>' : ''}</b>
      ${result ? `<span>${num(result.you, bw)} <i>vs ${num(result.ghost, bw)}</i></span>
        <small>${verdict === 'win' ? `Won by ${num(result.lead, bw)}` : verdict === 'loss' ? `Lost by ${num(-result.lead, bw)}` : 'Tied'} · ${esc(ghostName(ghost, round.kind))}</small>`
      : `<span>${num(Score.volume(round.sets, bw), bw)}</span><small>First time. Doesn't count toward your record.</small>`}
    </li>`).join('')}</ul>`;
}

function resultScreen() {
  const w = S.workouts.find(x => x.id === view.id);
  const j = Score.judge(S.workouts, w, isBw), rec = Score.record(S.workouts, isBw);
  const [word, meaning] = VERDICTS[j.verdict];
  const newLight = j.verdict === 'new' && w.light;
  return `<section class="result ${j.verdict}">
    <div class="verdict"><h1>${newLight ? 'LIGHT' : word}</h1>
      <p>${newLight ? 'Done. Light sessions never become ghosts.' : meaning}</p>
      ${j.verdict === 'new' ? '' : `<p class="tally">Exercises: ${j.wins} won, ${j.losses} lost, ${j.ties} tied</p>`}</div>
    ${speech()}
    ${roundRows(j)}
    <p class="overall">Overall record <b>${rec.win} W · ${rec.loss} L · ${rec.tie} T</b></p>
    <button class="big" data-act="home">Done</button>
  </section>`;
}

/* ---------- history ---------- */

function historyScreen() {
  const list = [...S.workouts].sort((a, b) => b.start - a.start);
  return `
    <header class="bar"><button data-act="go" data-to="home">‹ Home</button></header>
    <h1 class="title">History</h1>
    ${list.length ? `<ul class="list">${list.map(w => {
      const j = Score.judge(S.workouts, w, isBw);
      const word = { win: 'Win', loss: 'Loss', tie: 'Tie', light: 'Light', new: 'New' }[j.verdict];
      return `<li><button class="row" data-act="open-workout" data-id="${esc(w.id)}">
        <b>${day(w.start)}${w.sample ? ' <em>Sample</em>' : ''}</b><span class="badge ${j.verdict}">${word}</span>
        <small>${esc(w.rounds.map(r => exercise(r.ex).name).join(', '))}</small></button></li>`;
    }).join('')}</ul>` : '<p class="hint">Nothing yet. Finish a workout and it shows up here.</p>'}`;
}

function workoutScreen() {
  const w = S.workouts.find(x => x.id === view.id);
  const j = Score.judge(S.workouts, w, isBw);
  return `
    <header class="bar"><button data-act="go" data-to="history">‹ History</button></header>
    <h1 class="title">${day(w.start)} <span class="badge ${j.verdict}">${{ win: 'Win', loss: 'Loss', tie: 'Tie', light: 'Light', new: 'New' }[j.verdict]}</span></h1>
    ${roundRows(j)}
    <h2>Tap a set to fix it</h2>
    ${w.rounds.map(r => `<h3>${esc(exercise(r.ex).name)}</h3>
      <div class="chips">${r.sets.map(s => `<button data-act="edit" data-set="${esc(s.id)}">${setText(s, isBw(r.ex))}</button>`).join('')}</div>`).join('')}`;
}

// Finds a set wherever it lives: the workout in progress or an old one.
function findSet(id) {
  for (const workout of [S.active, ...S.workouts]) {
    if (!workout) continue;
    for (const round of workout.rounds) {
      const set = round.sets.find(s => s.id === id);
      if (set) return { workout, round, set };
    }
  }
}

function editSheet(id) {
  const { round, set } = findSet(id), bw = isBw(round.ex);
  openSheet(`
    <h2>Fix this set</h2><p>${esc(exercise(round.ex).name)}</p>
    ${steppers('edit-', set, bw)}
    <button class="big" data-act="save-set" data-set="${esc(id)}">Save</button>
    <button class="plain danger" data-act="delete-set" data-set="${esc(id)}">Delete set</button>
    <button class="quiet" data-act="close">Cancel</button>`);
}

function saveSet(id) {
  const { round, set } = findSet(id);
  const next = readSteppers('edit-', isBw(round.ex));
  if (!next) return;
  closeSheet();
  change(() => { set.w = next.w; set.r = next.r; refreshLine(); }, 'Set updated');
}

function deleteSet(id) {
  closeSheet();
  change(() => {
    const { workout, round } = findSet(id);
    round.sets = round.sets.filter(s => s.id !== id);
    if (workout !== S.active) {
      workout.rounds = workout.rounds.filter(r => r.sets.length);
      if (!workout.rounds.length) S.workouts = S.workouts.filter(w => w !== workout);
    }
    refreshLine();
  }, 'Set deleted');
}

// After a fix, the ghost's last remark may no longer be true.
function refreshLine() {
  if (view.name !== 'battle' || !currentRound()) return;
  const round = currentRound(), { ghost, compare: c } = standing(round);
  say(!ghost ? (S.active.light ? 'light week' : 'creating') : round.sets.length ? groupFor(c) : 'starting');
}

/* ---------- backup ---------- */

function backupScreen() {
  const real = S.workouts.filter(w => !w.sample).length;
  return `
    <header class="bar"><button data-act="go" data-to="home">‹ Home</button></header>
    <h1 class="title">Backup</h1>
    <p class="hint">Your workouts live only on this phone. Export a backup now and then, and save it to Files or iCloud Drive.</p>
    <p class="fact"><b>${plural(real, 'workout')}</b> of yours saved here</p>
    <p class="fact"><b>${S.lastBackup ? day(S.lastBackup) : 'Never'}</b> last backup</p>
    <button class="big" data-act="export">Export backup</button>
    <button class="plain" data-act="import">Import backup</button>
    ${S.workouts.some(w => w.sample) ? '<button class="plain" data-act="clear-sample">Clear sample data</button>' : ''}`;
}

async function exportBackup() {
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const text = JSON.stringify({ app: 'ghost-mode', ...S, lastBackup: now.getTime() }, null, 1);
  const file = new File([text], `ghost-mode-${date}.json`, { type: 'application/json' });
  const done = () => { S.lastBackup = now.getTime(); save(); render(); toast('Backup exported'); };
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return done();
    } catch (error) {
      if (error.name === 'AbortError') return; // closed the share menu
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  done();
}

let incoming = null;
async function readBackup(file) {
  try {
    const { state, skipped } = Data.clean(JSON.parse(await file.text()));
    incoming = state;
    openSheet(`
      <h2>Use this backup?</h2>
      <p>It has <b>${plural(state.workouts.length, 'workout')}</b>. It replaces everything in the app now, which is
      <b>${plural(S.workouts.length, 'workout')}</b>${hasSets(S.active) ? ' and the one in progress' : ''}.</p>
      ${skipped ? `<p>${plural(skipped, 'damaged entry').replace('entrys', 'entries')} will be left out.</p>` : ''}
      <button class="big" data-act="import-now">Replace with backup</button>
      <button class="plain" data-act="close">Cancel</button>`);
  } catch {
    toast("That file isn't a Ghost Mode backup. Nothing was changed.");
  }
}

/* ---------- sheets and new exercises ---------- */

function openSheet(html) {
  sheet.innerHTML = html;
  if (!sheet.open) sheet.showModal();
}
function closeSheet() { if (sheet.open) sheet.close(); }

function newExerciseSheet() {
  openSheet(`
    <h2>New exercise</h2>
    <label class="field">Name<input id="new-name" maxlength="40" autocomplete="off" autocapitalize="words" enterkeyhint="done"></label>
    <div class="segments two" role="group" aria-label="How it is scored">
      <button data-act="type" aria-pressed="true" data-type="weight">Weight × reps</button>
      <button data-act="type" aria-pressed="false" data-type="bw">Bodyweight reps</button>
    </div>
    <button class="big" data-act="create-exercise">Create</button>
    <button class="quiet" data-act="close">Cancel</button>`);
}

function createExercise() {
  const name = $('new-name').value.trim();
  if (!name) { toast('Give the exercise a name.'); return; }
  const match = S.exercises.find(e => e.name.toLowerCase() === name.toLowerCase());
  const bw = !!sheet.querySelector('[data-type="bw"][aria-pressed="true"]');
  closeSheet();
  if (match) {
    openExercise(match.id);
    toast('You already have that exercise, so here it is.');
    return;
  }
  const id = uid();
  change(() => S.exercises.push({ id, name, bw }));
  openExercise(id);
}

/* ---------- buttons ---------- */

const ACTIONS = {
  go: b => go(b.dataset.to),
  home: () => { line = ''; go('home'); },
  start: startWorkout,
  open: b => openExercise(b.dataset.ex),
  log: logSet,
  finish: finishSheet,
  'finish-now': finishWorkout,
  discard: () => {
    closeSheet();
    view = { name: 'home' };
    line = '';
    change(() => { S.active = null; draft = {}; }, 'Workout thrown away');
  },
  close: closeSheet,
  kind: b => change(() => { S.kind = b.dataset.kind; }),
  'round-kind': b => change(() => { currentRound().kind = b.dataset.kind; delete draft[view.ex]; }),
  light: () => {
    if (hasSets(S.active)) { toast('Finish your workout first. A light week has to be planned.'); return; }
    change(() => { S.lightUntil = isLight() ? 0 : Date.now() + 7 * Score.DAY; });
  },
  step: b => {
    const input = $(b.dataset.for), by = Number(b.dataset.by);
    const now = Number(input.value.replace(',', '.')) || 0;
    const next = Math.round((now + by) * 100) / 100;
    if (next > 0) input.value = next;
    keepDraft();
  },
  edit: b => editSheet(b.dataset.set),
  'save-set': b => saveSet(b.dataset.set),
  'delete-set': b => deleteSet(b.dataset.set),
  'open-workout': b => go('workout', { id: b.dataset.id }),
  'new-exercise': newExerciseSheet,
  type: b => sheet.querySelectorAll('[data-type]').forEach(x => x.setAttribute('aria-pressed', x === b)),
  'create-exercise': createExercise,
  'remove-exercise': b => change(() => {
    S.exercises = S.exercises.filter(e => e.id !== b.dataset.ex);
    if (S.active) S.active.rounds = S.active.rounds.filter(r => r.ex !== b.dataset.ex);
  }, 'Exercise removed'),
  'clear-sample': () => { line = ''; change(() => { S = Data.clearSample(S); }, 'Sample data cleared'); },
  export: exportBackup,
  import: () => $('file').click(),
  'import-now': () => {
    closeSheet();
    line = '';
    view = { name: 'home' };
    change(() => { S = incoming; draft = {}; }, 'Backup restored');
  },
  undo: () => {
    if (!undo) return;
    S = Data.clean(JSON.parse(undo)).state;
    undo = null;
    save();
    refreshLine();
    render();
    toast('Undone');
  },
};

document.addEventListener('click', event => {
  const button = event.target.closest('[data-act]');
  if (button) ACTIONS[button.dataset.act](button);
  else if (event.target === sheet) closeSheet(); // tapped outside the sheet
});

// Remembers numbers you have changed but not logged, in case you switch screens.
function keepDraft() {
  if (view.name !== 'battle' || !$('draft-r')) return;
  draft[view.ex] = { w: $('draft-w') ? $('draft-w').value : 0, r: $('draft-r').value };
}
document.addEventListener('input', keepDraft);
document.addEventListener('focusin', e => { if (e.target.matches('.stepper input')) e.target.select(); });
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !e.target.matches('input')) return;
  if (e.target.id === 'new-name') createExercise();
  else e.target.blur();
});
$('file').addEventListener('change', e => {
  if (e.target.files[0]) readBackup(e.target.files[0]);
  e.target.value = '';
});

/* ---------- drawing ---------- */

const SCREENS = {
  home: homeScreen, pick: pickScreen, battle: battleScreen, result: resultScreen,
  history: historyScreen, workout: workoutScreen, backup: backupScreen,
};

function render() {
  // A screen can lose its subject, for example after deleting the last set of a workout.
  if (view.name === 'battle' && (!currentRound() || !exercise(view.ex))) view = { name: S.active ? 'pick' : 'home' };
  if (view.name === 'pick' && !S.active) view = { name: 'home' };
  if (['result', 'workout'].includes(view.name) && !S.workouts.some(w => w.id === view.id)) view = { name: 'history' };
  app.className = 'on-' + view.name;
  app.innerHTML = SCREENS[view.name]();
  moveSplit();
  tickRest();
}

async function begin() {
  S = load();
  if (S.active && !hasSets(S.active)) S.active = null;
  save();
  try {
    LINES = Data.parseLines(await (await fetch('lines.txt')).text());
  } catch { /* the app still works, the ghost just has less to say */ }
  render();
  setInterval(tickRest, 1000);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
begin();
