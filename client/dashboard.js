// The dashboard: this browser's save (or the arcade account's, when signed in), the arcade's achievements
// and leaderboards. Every call is the arcade's own; a failed one shows as such.
import { createAccount, BOARDS, GAME } from './arcade.js';
import { dashboardHtml } from './dash-view.js';

const account = createAccount();
await account.boot();
const signedIn = account.state === 'in';
const [mine, score, stage] = await Promise.all([
  signedIn ? account.api.achievements() : null,
  account.api.leaderboard(BOARDS.score.key),
  account.api.leaderboard(BOARDS.stage.key),
]);
const earned = signedIn && mine.status === 200 && Array.isArray(mine.data)
  ? mine.data.filter((a) => a && a.game === GAME).map((a) => a.key)
  : account.save.got;
document.querySelector('#dash').innerHTML = dashboardHtml({ signedIn, handle: account.handle, save: account.save, earned, boards: { score, stage } });
