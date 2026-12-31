// Ghost Mode: what gets saved, the sample workouts, and reading lines.txt.

const Data = (() => {
  const STARTERS = [
    ['bench', 'Bench Press', false],
    ['squat', 'Squat', false],
    ['deadlift', 'Deadlift', false],
    ['press', 'Overhead Press', false],
    ['row', 'Barbell Row', false],
    ['pulldown', 'Lat Pulldown', false],
    ['pushup', 'Push-ups', true],
    ['pullup', 'Pull-ups', true],
  ];

  // Sample workouts: days ago, then "weight x reps" sets (just reps for push-ups).
  const SAMPLES = [
    [98, { bench: '95x10 95x9 95x8', squat: '135x8 135x8 135x7', pushup: '15 12 10' }],
    [90, { bench: '95x10 95x10 95x9', squat: '135x10 135x9 135x8', pushup: '16 13 11' }],
    [62, { bench: '105x9 105x8 105x8', squat: '155x8 155x8 155x8', pushup: '18 15 12' }],
    [41, { bench: '115x10 115x9 115x8', squat: '165x8 165x8 165x8', pushup: '20 16 14' }],
    [24, { bench: '95x8 95x8', squat: '115x8 115x8', pushup: '12 10' }, 'light'],
    [13, { bench: '115x8 115x8 115x7', squat: '155x8 155x7 155x7', pushup: '20 18 15' }],
    [6, { bench: '115x8 115x8 115x7', squat: '155x8 155x7 155x7', pushup: '20 18 15' }],
    [2, { bench: '115x9 115x9 115x8', squat: '175x8 175x8 175x7', pushup: '18 15 14' }],
  ];

  function sampleWorkouts(now) {
    return SAMPLES.map(([daysAgo, lifts, light], i) => {
      const start = now - daysAgo * Score.DAY;
      let t = start, n = 0;
      const rounds = Object.entries(lifts).map(([ex, text]) => ({
        ex, kind: 'last',
        sets: text.split(' ').map(part => {
          const [a, b] = part.split('x').map(Number);
          return { id: `sample-${i}-${n++}`, w: b ? a : 0, r: b || a, t: t += 120000 };
        }),
      }));
      return { id: `sample-${i}`, start, end: t, light: !!light, sample: true, rounds };
    });
  }

  const blank = () => ({
    v: 1,
    exercises: STARTERS.map(([id, name, bw]) => ({ id, name, bw })),
    workouts: [], active: null, kind: 'last', lightUntil: 0, lastBackup: 0,
  });

  const fresh = now => ({ ...blank(), workouts: sampleWorkouts(now) });

  const clearSample = state => ({ ...state, workouts: state.workouts.filter(w => !w.sample) });

  // Backups are files, so they could be damaged or hand-edited. Everything is
  // checked here before the app uses it. Unusable entries are dropped and counted.
  function clean(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.exercises) || !Array.isArray(raw.workouts)) {
      throw new Error('not a Ghost Mode backup');
    }
    let skipped = 0;
    const time = v => Number.isFinite(v) && v > 0 && v < 8e15 ? v : 0;
    const kind = v => ['last', '90', 'best'].includes(v) ? v : 'last';
    const id = v => typeof v === 'string' && v.length > 0 && v.length <= 60;
    const keep = (list, fn) => (Array.isArray(list) ? list : []).flatMap(item => {
      const good = item && typeof item === 'object' ? fn(item) : null;
      if (!good) skipped++;
      return good ? [good] : [];
    });

    const seen = new Set();
    const exercises = keep(raw.exercises, e => {
      const name = typeof e.name === 'string' ? e.name.trim().slice(0, 40) : '';
      if (!id(e.id) || !name || seen.has(e.id)) return null;
      seen.add(e.id);
      return { id: e.id, name, bw: e.bw === true };
    });

    const used = new Set();
    const workout = (w, active) => {
      const start = time(w.start), end = time(w.end);
      if (!id(w.id) || used.has(w.id) || !start || (!active && end < start)) return null;
      const taken = new Set();
      const rounds = keep(w.rounds, r => {
        if (!seen.has(r.ex) || taken.has(r.ex)) return null;
        taken.add(r.ex);
        const sets = keep(r.sets, s =>
          id(s.id) && Number.isFinite(s.w) && s.w >= 0 && s.w <= 5000 &&
          Number.isInteger(s.r) && s.r >= 1 && s.r <= 5000
            ? { id: s.id, w: s.w, r: s.r, t: time(s.t) } : null);
        return { ex: r.ex, kind: kind(r.kind), sets };
      }).filter(r => active || r.sets.length);
      if (!active && !rounds.length) return null;
      used.add(w.id);
      return { id: w.id, start, end: active ? null : end, light: w.light === true, sample: w.sample === true, rounds };
    };

    const workouts = keep(raw.workouts, w => workout(w, false));
    const active = raw.active && typeof raw.active === 'object' ? workout(raw.active, true) : null;
    return {
      skipped,
      state: {
        v: 1, exercises, workouts, active, kind: kind(raw.kind),
        lightUntil: time(raw.lightUntil), lastBackup: time(raw.lastBackup),
      },
    };
  }

  function parseLines(text) {
    const groups = {};
    let group = null;
    for (const rawLine of text.replace(/^\ufeff/, '').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const heading = line.match(/^\[(.+)\]$/);
      if (heading) {
        group = heading[1].trim().toLowerCase();
        groups[group] = groups[group] || [];
      } else if (group) {
        groups[group].push(line);
      }
    }
    return groups;
  }

  return { blank, fresh, clean, clearSample, parseLines };
})();
