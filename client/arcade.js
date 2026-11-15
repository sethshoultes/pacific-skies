// The player's arcade account (arcade.adventurebuildr.com, docs/design/progress-hub/PROTOCOL.md in the
// arcade repo). The arcade's cookie says who the player is; this game never sees an id or a password.
//
// localStorage stays the game's own save. A signed-in player's arcade account gets a copy at run end and
// at pagehide only, never on a timer: every PUT spends the player's 20-a-minute event budget.
// The dirty flag is "1" for progress made while signed in that the account has not accepted yet; only a
// 200 clears it, so a failed PUT (429, offline, tab closed) is uploaded at the next boot instead of being
// lost to the older copy. Signed-out play never sets it, so signing in to an account that has a save
// loads that save, not this browser's play. Every call gives up after 4 s, and a failed call only means
// the game plays on in this browser: nothing is invented to fill the gap.
import { ACHIEVEMENTS, newlyUnlocked } from '../shared/achievements.js';
import { fold, RESULTS, RUN_TYPES } from './progress.js';

export const ARCADE = 'https://arcade.adventurebuildr.com';
export const GAME = 'pacific-skies';
export const MAX_SAVE_BYTES = 4096;
export const TIMEOUT_MS = 4000;
// The arcade manifest's boards (games/pacific-skies.yaml), with the same caps.
export const BOARDS = {
  score: { key: 'best-score', label: 'Best score', max: 400_000 },
  stage: { key: 'deepest-stage', label: 'Deepest stage', max: 6 },
};
const SAVE_KEY = 'stormglass.save';
const DIRTY_KEY = 'stormglass.save-dirty';
const STATS = ['runs', 'kills', 'thunderheads', 'dashes', 'untouched', 'bosses', 'together', 'continues'];
const RECENT = 8;
const COUNT_MAX = 1e9;
const STAGE_MAX = 99;

// ---------------- the save: never trusted, from either side ----------------

const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
const int = (x, max) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(max, Math.floor(x))) : 0);

/** Rebuilds a save from anything: unknown keys dropped, numbers clamped to whole numbers in range, lists capped. */
export function norm(d) {
  d = obj(d);
  const stats = obj(d.stats);
  const best = obj(d.best);
  const got = Array.isArray(d.got) ? d.got : [];
  return {
    v: 1,
    stats: Object.fromEntries(STATS.map((k) => [k, int(stats[k], COUNT_MAX)])),
    best: { score: int(best.score, BOARDS.score.max), stage: int(best.stage, STAGE_MAX), streak: int(best.streak, STAGE_MAX) },
    got: ACHIEVEMENTS.map((a) => a.key).filter((k) => got.includes(k)),
    recent: (Array.isArray(d.recent) ? d.recent.slice(-RECENT) : []).map(obj).map((r) => ({
      score: int(r.score, BOARDS.score.max),
      stage: int(r.stage, STAGE_MAX),
      type: RUN_TYPES.includes(r.type) ? r.type : 'solo',
      result: RESULTS.includes(r.result) ? r.result : 'loss',
    })),
  };
}

/** The PUT body for a save, or null when it would pass MAX_SAVE_BYTES: a save that big is refused here, not sent. */
export function encodeSave(save) {
  const body = JSON.stringify({ save });
  return new TextEncoder().encode(body).byteLength <= MAX_SAVE_BYTES ? body : null;
}

// ---------------- the arcade's API ----------------

/** Every call answers { status, data }; status 0 is offline, a timeout or a refused save. None throws. */
export function createApi({ base = ARCADE, fetch: get = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  async function call(path, { method = 'GET', body, leaving = false } = {}) {
    if (typeof get !== 'function') return { status: 0 };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await get(base + path, {
        method, body, credentials: 'include', keepalive: leaving, signal: ctl.signal,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      });
      return { status: res.status, data: await res.json().catch(() => null) };
    } catch {
      return { status: 0 };
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    me: () => call('/api/v1/me'),
    getSave: () => call(`/api/v1/me/saves/${GAME}`),
    putSave(save, leaving = false) {
      const body = encodeSave(save);
      return body ? call(`/api/v1/me/saves/${GAME}`, { method: 'PUT', body, leaving }) : Promise.resolve({ status: 0, tooBig: true });
    },
    event: (e, leaving = false) => call('/api/v1/events', { method: 'POST', body: JSON.stringify({ game: GAME, ...e }), leaving }),
    achievements: () => call('/api/v1/me/achievements'),
    leaderboard: (board, window = 'all') => call(`/api/v1/games/${GAME}/leaderboard?board=${board}&window=${window}&limit=10`),
  };
}

function browserStorage() {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

function sessionId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------------- the account: the save, its sync, and a match's events ----------------

/** `state` is 'asking' until boot answers, then 'in' (signed in at the arcade) or 'out' (this browser only). */
export function createAccount({ api = createApi(), storage = browserStorage(), onChange = () => {} } = {}) {
  let state = 'asking';
  let handle = null;
  let putLast = null;
  let busy = null;
  let again = false;
  let save = load();

  function load() {
    try { return norm(JSON.parse(storage?.getItem(SAVE_KEY) || 'null')); } catch { return norm(null); }
  }
  function store() {
    try {
      storage?.setItem(SAVE_KEY, JSON.stringify(save));
      if (state === 'in' && encodeSave(save) !== putLast) storage?.setItem(DIRTY_KEY, '1');
    } catch { /* private mode: this run is not remembered */ }
  }
  const dirty = () => { try { return storage?.getItem(DIRTY_KEY) === '1'; } catch { return false; } };
  const clean = () => { try { storage?.removeItem(DIRTY_KEY); } catch { /* stays dirty, uploads again next boot */ } };
  const set = (next) => { state = next; if (next !== 'in') handle = null; onChange(state); };

  async function boot() {
    const who = await api.me();
    if (who.status !== 200 || typeof who.data?.handle !== 'string') return set('out');
    const remote = await api.getSave();
    if (remote.status !== 200 && remote.status !== 404) return set('out');
    handle = who.data.handle.slice(0, 12);
    if (remote.status === 200 && !(dirty() && save.stats.runs > 0)) {
      save = norm(remote.data?.save);
      putLast = encodeSave(save);
      set('in');
      store();
      return;
    }
    set('in');
    if (save.stats.runs > 0) await sync();
  }

  async function sync(leaving = false) {
    if (state !== 'in') return;
    const body = encodeSave(save);
    if (!body || body === putLast) return;
    if (busy) { again = true; return busy; }
    busy = (async () => {
      const r = await api.putSave(save, leaving);
      if (r.status === 200) { putLast = body; if (encodeSave(save) === body) clean(); } else if (r.status === 401) set('out');
    })();
    await busy;
    busy = null;
    if (again) { again = false; await sync(leaving); }
  }

  /** A match starts. Only a signed-in player's matches go to the arcade; `started` is posted now. */
  function begin(matchType) {
    const m = { session: sessionId(), match_type: matchType, at: Date.now(), started: null, done: false };
    if (state === 'in') m.started = api.event({ type: 'started', session: m.session, match_type: matchType }).then((r) => r.status === 200);
    return m;
  }

  /** A match ends: the run goes into the save, then finished, its scores and any new achievements are posted
   *  in that order, then the save syncs. `run` is null for a match the player only watched. Returns the new
   *  achievements. */
  async function finish(m, { result, run = null, score = 0, stage = 0, type = 'solo' }) {
    if (m.done) return [];
    m.done = true;
    let fresh = [];
    if (run) {
      save = norm(fold(save, run, { score, stage, type, result }));
      fresh = newlyUnlocked(save);
      save.got.push(...fresh.map((a) => a.key));
      store();
    }
    if (m.started && (await m.started)) {
      const base = { session: m.session, match_type: m.match_type };
      const fin = await api.event({ ...base, type: 'finished', result, duration_ms: Math.max(0, Date.now() - m.at) });
      if (run && fin.status === 200) {
        await api.event({ ...base, type: 'score', board: BOARDS.score.key, value: score });
        await api.event({ ...base, type: 'score', board: BOARDS.stage.key, value: stage });
      }
      if (run) for (const a of fresh) await api.event({ ...base, type: 'achievement', key: a.key });
    }
    await sync();
    return fresh;
  }

  /** The player left mid-match: an abandoned match carries nothing, and it is sent with keepalive. */
  function abandon(m) {
    if (!m || m.done) return;
    m.done = true;
    m.started?.then((ok) => ok && api.event({ type: 'finished', session: m.session, match_type: m.match_type, result: 'abandoned', duration_ms: Math.max(0, Date.now() - m.at) }, true));
  }

  return {
    api,
    boot,
    sync,
    begin,
    finish,
    abandon,
    get state() { return state; },
    get handle() { return handle; },
    get save() { return save; },
  };
}
