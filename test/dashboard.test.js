// The flight log renders from the arcade's answers (a stub arcade), signed in and signed out, and
// says so when a board cannot be read rather than showing anything in its place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApi, createAccount, BOARDS, ARCADE } from '../client/arcade.js';
import { dashboardHtml } from '../client/dash-view.js';
import { ACHIEVEMENTS } from '../shared/achievements.js';
import { createStubArcade } from './helpers/stub-arcade.mjs';

const SAVE = {
  v: 1, stats: { runs: 3, kills: 41, thunderheads: 2, dashes: 12, untouched: 1, bosses: 1, together: 0, continues: 1 },
  best: { score: 23_450, stage: 3, streak: 2 }, got: ['first-spark'],
  recent: [{ score: 23_450, stage: 3, type: 'solo', result: 'loss' }],
};
const BOARD_DATA = {
  [BOARDS.score.key]: [{ rank: 1, name: 'Kestrel', score: 31_200, at: '2026-11-13T00:00:00Z' }, { rank: 2, name: '<img src=x>', score: 23_450, at: '2026-11-14T00:00:00Z' }],
  [BOARDS.stage.key]: [],
};

/** What dashboard.js does, against the stub. */
async function render(stub) {
  const acct = createAccount({ api: createApi({ fetch: stub.fetch }), storage: null });
  await acct.boot();
  const signedIn = acct.state === 'in';
  const [mine, score, stage] = await Promise.all([signedIn ? acct.api.achievements() : null, acct.api.leaderboard(BOARDS.score.key), acct.api.leaderboard(BOARDS.stage.key)]);
  const earned = signedIn ? mine.data.map((a) => a.key) : acct.save.got;
  return dashboardHtml({ signedIn, handle: acct.handle, save: acct.save, earned, boards: { score, stage } });
}

test('signed in, the flight log shows the arcade save, achievements and leaderboards', async () => {
  const html = await render(createStubArcade({ handle: 'Raven', save: SAVE, boards: BOARD_DATA, earned: ['first-spark', 'dreadnought-down'] }));
  assert.match(html, /Flying as <b>Raven<\/b>/);
  assert.match(html, /<dt>Best score<\/dt><dd>23,450<\/dd>/);
  assert.match(html, /<dt>Drones down<\/dt><dd>41<\/dd>/);
  assert.equal((html.match(/<li class="got">/g) || []).length, 2, 'the arcade\'s two achievements are lit');
  assert.match(html, new RegExp(`2 of ${ACHIEVEMENTS.length}`));
  assert.match(html, /<span class="name">Kestrel<\/span><span class="score">31,200<\/span>/);
  assert.match(html, /&lt;img src=x&gt;/, 'a name from the arcade is escaped');
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /Deepest stage<\/h3><p class="empty">No scores yet\./);
  assert.doesNotMatch(html, /Sign in/);
});

test('signed out, it links to the arcade and shows this browser\'s record', async () => {
  const html = await render(createStubArcade({ boards: BOARD_DATA }));
  assert.match(html, new RegExp(`<a href="${ARCADE}/">Sign in on the arcade</a>`));
  assert.match(html, /No runs yet/);
  assert.match(html, /0 of \d+/);
  assert.match(html, /Kestrel/, 'the public boards still show');
});

test('a board the arcade cannot answer says so', async () => {
  const html = await render(createStubArcade({ handle: 'Raven', fail: 503 }));
  assert.equal((html.match(/out of reach right now/g) || []).length, 2);
  assert.doesNotMatch(html, /Kestrel|<ol/);
});
