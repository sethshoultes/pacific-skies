// The dashboard's markup from the arcade's data: the save, the achievements, the two leaderboards.
// Pure, so a test renders it from a stub arcade. Everything that came from outside is escaped; a board
// the arcade could not answer says so, and nothing stands in for missing data.
import { ACHIEVEMENTS } from '../shared/achievements.js';
import { ARCADE, BOARDS } from './arcade.js';

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const fmt = (n) => Number(n).toLocaleString('en-US');
const TYPE_LABEL = { solo: 'Solo', coop: 'Co-op', race: 'Race', wingman: 'AI wingman', rival: 'AI rival' };
const RESULT_LABEL = { win: 'Won', loss: 'Lost', draw: 'Level' };

function who(signedIn, handle) {
  if (signedIn) return `<p class="who">Flying as <b>${esc(handle)}</b> · saved to your arcade account</p>`;
  return `<p class="who">Progress is kept in this browser. <a href="${ARCADE}/">Sign in on the arcade</a> to keep it everywhere and reach the leaderboards.</p>`;
}

function record(save) {
  const s = save.stats;
  if (!s.runs) return '<p class="empty">No runs yet. Fly one and it shows here.</p>';
  const rows = [
    ['Runs', s.runs], ['Best score', save.best.score], ['Deepest stage', save.best.stage], ['Stages in one run', save.best.streak],
    ['Drones down', s.kills], ['Thunderheads down', s.thunderheads], ['Dreadnoughts down', s.bosses],
    ['Stages untouched', s.untouched], ['Stages flown together', s.together], ['Dashes', s.dashes], ['Continues', s.continues],
  ];
  return `<dl class="stats">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${fmt(v)}</dd></div>`).join('')}</dl>`;
}

function recent(save) {
  if (!save.recent.length) return '';
  const rows = save.recent.slice().reverse().map((r) =>
    `<tr><td>${fmt(r.score)}</td><td>${r.stage}</td><td>${TYPE_LABEL[r.type]}</td><td>${RESULT_LABEL[r.result]}</td></tr>`).join('');
  return `<table class="runs"><thead><tr><th>Score</th><th>Stage</th><th>Flight</th><th>Result</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function achievements(earned) {
  const have = new Set(earned);
  return `<ul class="ach">${ACHIEVEMENTS.map((a) => `<li class="${have.has(a.key) ? 'got' : ''}">`
    + `<b>${esc(a.title)}</b><span>${esc(a.description)}</span></li>`).join('')}</ul>`
    + `<p class="count">${have.size} of ${ACHIEVEMENTS.length}</p>`;
}

function board(b, res) {
  const head = `<h3>${esc(b.label)}</h3>`;
  if (!res || res.status !== 200 || !Array.isArray(res.data?.entries)) return `${head}<p class="empty">The leaderboard is out of reach right now.</p>`;
  if (!res.data.entries.length) return `${head}<p class="empty">No scores yet.</p>`;
  const rows = res.data.entries.slice(0, 10).map((e) =>
    `<li><span class="rank">${esc(e.rank)}</span><span class="name">${esc(e.name)}</span><span class="score">${esc(fmt(e.score))}</span></li>`).join('');
  return `${head}<ol class="board">${rows}</ol>`;
}

/** `boards` maps BOARDS' keys (score, stage) to the arcade's answer; `earned` is the achievement keys
 *  the arcade holds for this game when signed in, or the save's own when not. */
export function dashboardHtml({ signedIn, handle, save, earned, boards }) {
  return `<header class="top"><a class="brand" href="/">Stormglass</a><a href="/settings.html">Settings</a></header>
<h1>Flight log</h1>
${who(signedIn, handle)}
<div class="panels">
  <section class="panel"><h2>Your record</h2>${record(save)}${recent(save)}</section>
  <section class="panel"><h2>Achievements</h2>${achievements(earned)}</section>
  <section class="panel boards"><h2>Leaderboards</h2>${board(BOARDS.score, boards.score)}${board(BOARDS.stage, boards.stage)}</section>
</div>
<p class="back"><a class="button" href="/">Fly</a></p>`;
}
