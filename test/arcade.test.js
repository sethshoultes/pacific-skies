// The game's side of the arcade (client/arcade.js, client/progress.js) against a stub arcade API:
// the save, its size and shape, the event order, the dirty flag, and play going on when the arcade
// says no or says nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi, createAccount, norm, encodeSave, MAX_SAVE_BYTES, BOARDS } from '../client/arcade.js';
import { newRun, tally, matchTypeOf, resultFor } from '../client/progress.js';
import { ACHIEVEMENTS } from '../shared/achievements.js';
import { createStubArcade } from './helpers/stub-arcade.mjs';

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), map: m };
}
const DIRTY = 'stormglass.save-dirty';

function account(stub, { storage = memoryStorage(), timeoutMs } = {}) {
  return { acct: createAccount({ api: createApi({ fetch: stub.fetch, timeoutMs }), storage }), storage };
}

/** A run that brought down a drone and a thunderhead and cleared the first stage untouched. */
function aRun(seat = 0) {
  return tally(newRun({ seat }), [
    { t: 'kill', seat, kind: 'drone' }, { t: 'kill', seat, kind: 'heavy' }, { t: 'kill', seat: seat + 1, kind: 'drone' },
    { t: 'dash', seat }, { t: 'stage-clear', stage: 0 },
  ]);
}
const ended = (run, over = {}) => ({ result: 'loss', run, score: 1700, stage: 2, type: 'solo', ...over });

test('a signed-in run is saved to the arcade, and a fresh browser loads the same save', async () => {
  const stub = createStubArcade({ handle: 'Raven' });
  const { acct } = account(stub);
  await acct.boot();
  assert.equal(acct.state, 'in');
  assert.equal(acct.handle, 'Raven');
  const m = acct.begin('human-vs-ai');
  await acct.finish(m, ended(aRun()));
  assert.deepEqual(stub.state.save, acct.save, 'the PUT carried the whole save');
  assert.equal(stub.state.save.stats.kills, 2, 'the other seat\'s kill is not this player\'s');
  assert.deepEqual(stub.state.save.best, { score: 1700, stage: 2, streak: 1 });

  const other = account(stub).acct;
  await other.boot();
  assert.deepEqual(other.save, acct.save, 'round trip: what went up comes back');
  assert.equal(stub.log.filter((e) => e.method === 'PUT').length, 1, 'adopting the account\'s save does not send it back');
});

test('a save over 4 KB is refused here and never sent', async () => {
  const stub = createStubArcade({ handle: 'Raven' });
  const api = createApi({ fetch: stub.fetch });
  const big = { v: 1, pad: 'x'.repeat(MAX_SAVE_BYTES) };
  assert.equal(encodeSave(big), null);
  const r = await api.putSave(big);
  assert.deepEqual([r.status, r.tooBig], [0, true]);
  assert.equal(stub.log.length, 0, 'no request left');
  const fits = { v: 1, pad: 'x'.repeat(MAX_SAVE_BYTES - 40) };
  assert.ok(encodeSave(fits), 'control: a save just under the cap is encoded');
  assert.equal((await api.putSave(fits)).status, 200);
});

test('norm() rebuilds hostile input into a small, typed save', () => {
  const hostile = JSON.parse(`{"__proto__":{"polluted":1},"v":99,"evil":"<script>","stats":{"kills":"500","dashes":1e400,
    "runs":-4,"bosses":3.9,"untouched":NaN,"constructor":{"x":1}},"best":{"score":9e15,"stage":{"n":3},"streak":7},
    "got":["first-spark","first-spark","not-a-key",{"k":1},"wingman"],
    "recent":[${Array(500).fill('{"score":5,"stage":2,"type":"<b>","result":"win","x":1}').join(',')}]}`.replace(/NaN/, 'null'));
  const s = norm(hostile);
  assert.equal(s.v, 1);
  assert.deepEqual(Object.keys(s).sort(), ['best', 'got', 'recent', 'stats', 'v']);
  assert.deepEqual(s.stats, { runs: 0, kills: 0, thunderheads: 0, dashes: 0, untouched: 0, bosses: 3, together: 0, continues: 0 });
  assert.deepEqual(s.best, { score: BOARDS.score.max, stage: 0, streak: 7 });
  assert.deepEqual(s.got, ['first-spark', 'wingman'], 'known keys once each, in catalogue order');
  assert.equal(s.recent.length, 8, 'the list is capped');
  assert.deepEqual(s.recent[0], { score: 5, stage: 2, type: 'solo', result: 'win' });
  assert.equal(({}).polluted, undefined);
  for (const junk of [null, 7, 'save', [1, 2], true]) assert.deepEqual(norm(junk), norm({}), String(junk));
  assert.ok(encodeSave(norm(hostile)), 'what norm() returns always fits');
});

test('a match posts started, finished, both scores, then new achievements, then the save', async () => {
  const stub = createStubArcade({ handle: 'Raven' });
  const { acct } = account(stub);
  await acct.boot();
  stub.log.length = 0;
  const fresh = await acct.finish(acct.begin('human-vs-ai'), ended(aRun()));
  assert.deepEqual(fresh.map((a) => a.key), ['first-spark', 'untouchable']);
  assert.deepEqual(stub.log.map((e) => e.type ?? e.method), ['started', 'finished', 'score', 'score', 'achievement', 'achievement', 'PUT']);
  assert.deepEqual(stub.log.filter((e) => e.type === 'score').map((e) => e.board), [BOARDS.score.key, BOARDS.stage.key]);
  assert.deepEqual(stub.state.earned, ['first-spark', 'untouchable']);

  stub.log.length = 0;
  await acct.finish(acct.begin('human-vs-ai'), ended(aRun()));
  assert.equal(stub.log.filter((e) => e.type === 'achievement').length, 0, 'an achievement is sent once');

  stub.log.length = 0;
  const m = acct.begin('human-vs-ai');
  acct.abandon(m);
  await m.started;
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(stub.log.map((e) => [e.type, e.result]), [['started', undefined], ['finished', 'abandoned']], 'a match left early carries nothing');

  stub.log.length = 0;
  await acct.finish(acct.begin('ai-vs-ai'), { result: 'win', run: null });
  assert.deepEqual(stub.log.map((e) => e.type ?? e.method), ['started', 'finished'], 'a watched match records no score and no save');
});

test('match types and results', () => {
  assert.deepEqual([matchTypeOf('watch', 0), matchTypeOf('solo', 1), matchTypeOf('coop', 1), matchTypeOf('coop', 2), matchTypeOf('race', 2), matchTypeOf('rival', 1)],
    ['ai-vs-ai', 'human-vs-ai', 'human-vs-ai', 'human-vs-human', 'human-vs-human', 'human-vs-ai']);
  assert.equal(resultFor({ type: 'race', won: false, scores: [500, 300], seat: 0 }), 'win');
  assert.equal(resultFor({ type: 'rival', won: true, scores: [500, 900], seat: 0 }), 'loss');
  assert.equal(resultFor({ type: 'race', won: false, scores: [400, 400], seat: 1 }), 'draw');
  assert.equal(resultFor({ type: 'coop', won: true, scores: [1, 2], seat: 0 }), 'win');
  assert.equal(resultFor({ type: 'solo', won: false, scores: [9], seat: 0 }), 'loss');
});

test('the dirty flag is set only while signed in, and cleared only by the arcade taking the save', async () => {
  const out = account(createStubArcade());
  await out.acct.boot();
  assert.equal(out.acct.state, 'out');
  await out.acct.finish(out.acct.begin('human-vs-ai'), ended(aRun()));
  assert.equal(out.acct.save.stats.runs, 1, 'signed out, the run is kept in this browser');
  assert.equal(out.storage.getItem(DIRTY), null, 'and never marked for upload');

  const stub = createStubArcade({ handle: 'Raven' });
  const { acct, storage } = account(stub);
  await acct.boot();
  stub.state.handle = null; // the PUT is refused (401), as if the cookie went
  await acct.finish(acct.begin('human-vs-ai'), ended(aRun()));
  assert.equal(storage.getItem(DIRTY), '1', 'signed-in progress the arcade has not taken stays dirty');

  stub.state.handle = 'Raven';
  const again = account(stub, { storage }).acct;
  await again.boot();
  assert.equal(storage.getItem(DIRTY), null, 'the next boot uploads it and only the 200 clears it');
  assert.equal(stub.state.save.stats.runs, 1);
});

test('a 403 or a silent arcade leaves the game playing in this browser', async () => {
  const no = account(createStubArcade({ handle: 'Raven', fail: 403 }));
  await no.acct.boot();
  assert.equal(no.acct.state, 'out');
  const fresh = await no.acct.finish(no.acct.begin('human-vs-ai'), ended(aRun()));
  assert.equal(fresh.length, 2, 'achievements still unlock in the game');
  assert.equal(no.acct.save.stats.runs, 1);

  const started = Date.now();
  const silent = account(createStubArcade({ handle: 'Raven', hang: true }), { timeoutMs: 50 });
  await silent.acct.boot();
  assert.equal(silent.acct.state, 'out', 'a call that never answers is given up');
  assert.ok(Date.now() - started < 1000);
  await silent.acct.finish(silent.acct.begin('human-vs-ai'), ended(aRun()));
  assert.equal(silent.acct.save.stats.runs, 1);

  const none = createAccount({ api: createApi({ fetch: null }), storage: null });
  await none.boot();
  assert.equal(none.state, 'out', 'no fetch and no storage at all still plays');
});

test('the tally counts this seat, shared stage clears and a continue', () => {
  const r = tally(newRun({ seat: 1, team: true, continued: true }), [
    { t: 'kill', seat: 1, kind: 'boss' }, { t: 'boss-down', seat: 1 }, { t: 'death', seat: 1 }, { t: 'stage-clear', stage: 0 },
    { t: 'kill', seat: 0, kind: 'heavy' }, { t: 'stage-clear', stage: 1 },
  ]);
  assert.deepEqual([r.kills, r.thunderheads, r.bosses, r.untouched, r.together, r.streak], [1, 0, 1, 1, 2, 2]);
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.key)).size, ACHIEVEMENTS.length);
  for (const a of ACHIEVEMENTS) assert.match(a.key, /^[a-z0-9][a-z0-9-]{0,39}$/, 'the arcade\'s key format');
});
