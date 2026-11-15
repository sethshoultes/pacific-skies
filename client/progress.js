// One run's tally, read from the engine's events for the seat this page flies, and how a finished run
// folds into the save. Pure: the same events give the same tally, offline or from the room's snapshots.
export const RUN_TYPES = ['solo', 'coop', 'race', 'wingman', 'rival'];
export const RESULTS = ['win', 'loss', 'draw'];

/** A run for `seat`. `team` is true when the kites share one score with another kite; `offset` is the
 *  stages flown before this credit; `continued` marks a credit taken after the kites were lost. */
export function newRun({ seat, team = false, offset = 0, continued = false }) {
  return { seat, team, offset, continued, kills: 0, thunderheads: 0, dashes: 0, bosses: 0, untouched: 0, together: 0, streak: 0, hit: false };
}

export function tally(run, events) {
  for (const e of events) {
    const mine = e.seat === run.seat;
    if (e.t === 'kill' && mine) {
      run.kills++;
      if (e.kind === 'heavy') run.thunderheads++;
    } else if (e.t === 'dash' && mine) run.dashes++;
    else if (e.t === 'death' && mine) run.hit = true;
    else if (e.t === 'boss-down') run.bosses++;
    else if (e.t === 'stage-clear') {
      run.streak++;
      if (!run.hit) run.untouched++;
      if (run.team) run.together++;
      run.hit = false;
    }
  }
  return run;
}

/** The save after a finished run (a new object; the caller normalizes it). */
export function fold(save, run, { score, stage, type, result }) {
  const s = save.stats;
  return {
    ...save,
    stats: {
      runs: s.runs + 1,
      kills: s.kills + run.kills,
      thunderheads: s.thunderheads + run.thunderheads,
      dashes: s.dashes + run.dashes,
      untouched: s.untouched + run.untouched,
      bosses: s.bosses + run.bosses,
      together: s.together + run.together,
      continues: s.continues + (run.continued ? 1 : 0),
    },
    best: { score: Math.max(save.best.score, score), stage: Math.max(save.best.stage, stage), streak: Math.max(save.best.streak, run.streak) },
    got: [...save.got],
    recent: [...save.recent, { score, stage, type, result }],
  };
}

/** The arcade's match type for a run: who flew the kites. */
export function matchTypeOf(type, humans) {
  if (type === 'watch') return 'ai-vs-ai';
  return humans > 1 ? 'human-vs-human' : 'human-vs-ai';
}

/** win, loss or draw for `seat`: a race is won on the top score alone, a shared flight by sealing every storm. */
export function resultFor({ type, won, scores, seat }) {
  if (type === 'race' || type === 'rival') {
    const best = Math.max(...scores);
    if (scores[seat] < best) return 'loss';
    return scores.filter((x) => x === best).length > 1 ? 'draw' : 'win';
  }
  return won ? 'win' : 'loss';
}
