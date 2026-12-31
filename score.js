// Ghost Mode: the rules. No screens in here, only maths, so it can be tested on its own.
//
// A set is      {id, w: weight, r: reps, t: time}
// A round is    {ex: exercise id, kind: 'last' | '90' | 'best', sets: [...]}
// A workout is  {id, start, end, light, sample, rounds: [...]}
//
// Results are never stored. They are worked out from the sets every time, so
// fixing a typo in an old set also fixes every result that depended on it.

const Score = (() => {
  const DAY = 24 * 60 * 60 * 1000;

  // Change these to tune the scoring. All are shares of the ghost's score.
  const SHOWING_UP = 0.02;     // for logging your first set
  const PER_EXTRA_REP = 0.01;  // for each rep beyond the ghost's
  const EXTRA_REP_CAP = 0.10;  // the most that extra reps can add
  const TIE_BAND = 0.02;       // finish this close and it is a tie

  const NINETY = 90;           // target age of the "90 days ago" ghost
  const NINETY_WINDOW = 21;    // days either side that still count as 90

  const sum = (list, fn) => list.reduce((total, item) => total + fn(item), 0);
  const reps = sets => sum(sets, s => s.r);
  const volume = (sets, bodyweight) => sum(sets, s => bodyweight ? s.r : s.w * s.r);

  // Compares your sets with the ghost's. While you train, `final` is false and
  // the ghost only counts as many sets as you have done. At the end it counts all.
  function compare(mine, ghost, bodyweight, final) {
    const full = volume(ghost, bodyweight);
    const soFar = final ? ghost : ghost.slice(0, mine.length);
    const base = volume(mine, bodyweight);
    const extraReps = Math.max(0, reps(mine) - reps(soFar));
    const extra = Math.min(EXTRA_REP_CAP, extraReps * PER_EXTRA_REP) * full;
    const showing = mine.length ? SHOWING_UP * full : 0;
    const you = base + extra + showing;
    const them = volume(soFar, bodyweight);
    const lead = you - them;
    const band = TIE_BAND * full;
    const hair = full * 1e-9; // stops rounding dust from deciding a result
    const verdict = lead > band + hair ? 'win' : lead < -band - hair ? 'loss' : 'tie';
    return {
      you, ghost: them, full, base, extra, extraReps, showing, lead, band, verdict,
      setsLeft: Math.max(0, ghost.length - mine.length),
    };
  }

  const roundFor = (workout, ex) => workout.rounds.find(r => r.ex === ex && r.sets.length);

  // Every finished session of an exercise before `at`, oldest first.
  // Light weeks are left out: they never become ghosts.
  function sessions(workouts, ex, at, includeLight) {
    return workouts
      .filter(w => w.end && w.start < at && (includeLight || !w.light) && roundFor(w, ex))
      .sort((a, b) => a.start - b.start)
      .map(w => ({ workout: w.id, date: w.start, sets: roundFor(w, ex).sets }));
  }

  function pickGhost(workouts, ex, bodyweight, kind, at) {
    const past = sessions(workouts, ex, at);
    if (!past.length) return null;
    if (kind === 'best') {
      return past.reduce((best, s) =>
        volume(s.sets, bodyweight) >= volume(best.sets, bodyweight) ? s : best);
    }
    if (kind === '90') {
      const target = at - NINETY * DAY;
      const gap = s => Math.abs(s.date - target);
      const closest = past.reduce((best, s) => gap(s) < gap(best) ? s : best);
      if (gap(closest) <= NINETY_WINDOW * DAY) return closest;
      return { ...past[0], oldest: true };
    }
    return past[past.length - 1];
  }

  // A new record is more total work than any earlier session of that exercise.
  function isRecord(workouts, workout, round, bodyweight) {
    const past = sessions(workouts, round.ex, workout.start);
    if (!past.length || !round.sets.length) return false;
    return volume(round.sets, bodyweight) >
      Math.max(...past.map(s => volume(s.sets, bodyweight)));
  }

  // The whole workout. `isBodyweight(exerciseId)` says how to score each round.
  function judge(workouts, workout, isBodyweight) {
    const rounds = workout.rounds.filter(r => r.sets.length).map(round => {
      const bw = isBodyweight(round.ex);
      const ghost = pickGhost(workouts, round.ex, bw, round.kind, workout.start);
      const result = ghost && compare(round.sets, ghost.sets, bw, true);
      return {
        round, bw, ghost, result,
        verdict: result ? result.verdict : 'new',
        record: isRecord(workouts, workout, round, bw),
      };
    });
    const count = v => rounds.filter(r => r.verdict === v).length;
    const wins = count('win'), losses = count('loss'), ties = count('tie');
    let verdict = 'tie';
    if (wins + losses + ties === 0) verdict = 'new';
    else if (wins > losses) verdict = 'win';
    else if (losses > wins) verdict = workout.light ? 'light' : 'loss';
    return { rounds, wins, losses, ties, verdict };
  }

  function record(workouts, isBodyweight) {
    const total = { win: 0, loss: 0, tie: 0 };
    for (const w of workouts) {
      const { verdict } = judge(workouts, w, isBodyweight);
      if (verdict in total) total[verdict]++;
    }
    return total;
  }

  // Where the weight and reps buttons start for the next set.
  function startingNumbers(workouts, round, at) {
    if (round.sets.length) return round.sets[round.sets.length - 1];
    const past = sessions(workouts, round.ex, at);
    const any = past.length ? past : sessions(workouts, round.ex, at, true);
    return any.length ? any[any.length - 1].sets[0] : { w: 45, r: 10 };
  }

  return {
    DAY, reps, volume, compare, sessions, pickGhost, isRecord, judge, record, startingNumbers,
  };
})();
