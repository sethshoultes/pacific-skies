// A stand-in for the arcade's API (arcade repo, worker/src/app.ts), holding just enough of its rules
// for the game's side to be tested without the network: a player or none, one save per game (16 KB,
// replaced whole), the event order (finished needs started, a score needs a finished match that was
// not abandoned), achievements and two leaderboards. `fail` answers every call with that status;
// `hang` never answers, so the caller's own timeout is what ends the call.
const ORIGIN = 'https://skies.adventurebuildr.com';

export function createStubArcade({ handle = null, save = null, boards = {}, earned = [], fail = 0, hang = false } = {}) {
  const log = [];
  const matches = new Map();
  const state = { handle, save, earned: [...earned], boards: structuredClone(boards) };

  function respond(method, url, body) {
    const u = new URL(url);
    const path = u.pathname;
    let data = null;
    try { data = body ? JSON.parse(body) : null; } catch { return [400, { error: 'body must be a JSON object' }]; }
    log.push({ method, path, type: data?.type, board: data?.board, key: data?.key, result: data?.result });
    if (fail) return [fail, { error: 'refused' }];
    if (path === '/api/v1/games/pacific-skies/leaderboard') {
      const entries = state.boards[u.searchParams.get('board')] ?? [];
      return [200, { board: u.searchParams.get('board'), entries }];
    }
    if (!state.handle) return [path === '/api/v1/me' ? 404 : 401, { error: 'no player' }];
    if (path === '/api/v1/me' && method === 'GET') return [200, { handle: state.handle, linked: false, matches: matches.size }];
    if (path === '/api/v1/me/saves/pacific-skies') {
      if (method === 'GET') return state.save ? [200, { save: state.save, at: '2026-11-14T00:00:00Z' }] : [404, { error: 'no save' }];
      if (body.length > 16_448) return [413, { error: 'body too large' }];
      state.save = data.save;
      return [200, { at: '2026-11-14T00:00:00Z' }];
    }
    if (path === '/api/v1/me/achievements') return [200, state.earned.map((key) => ({ game: 'pacific-skies', key, title: key, at: '2026-11-14T00:00:00Z' }))];
    if (path === '/api/v1/events' && method === 'POST') {
      const m = matches.get(data.session);
      if (data.type === 'started') { if (!m) matches.set(data.session, { type: data.match_type }); return [200, { ok: true, duplicate: !!m }]; }
      if (!m) return [400, { error: 'send started for this match before finished' }];
      if (m.type !== data.match_type) return [400, { error: 'match_type differs' }];
      if (data.type === 'finished') { m.result = data.result; return [200, { ok: true, duplicate: false }]; }
      if (data.type === 'score') return m.result && m.result !== 'abandoned' ? [200, { ok: true, duplicate: false }] : [400, { error: 'send finished first' }];
      if (data.type === 'achievement') {
        if (m.result === 'abandoned') return [400, { error: 'abandoned' }];
        if (!state.earned.includes(data.key)) state.earned.push(data.key);
        return [200, { ok: true, duplicate: false }];
      }
    }
    return [404, { error: 'not found' }];
  }

  /** A fetch for node:test, answering like the arcade over CORS. */
  async function stubFetch(url, init = {}) {
    if (hang) {
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    }
    const [status, json] = respond(init.method ?? 'GET', url, init.body);
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
  }

  /** A Playwright route handler for the same answers. */
  async function route(r) {
    const req = r.request();
    const cors = { 'access-control-allow-origin': req.headers().origin ?? ORIGIN, 'access-control-allow-credentials': 'true', 'access-control-allow-methods': 'GET, POST, PUT', 'access-control-allow-headers': 'content-type' };
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    const [status, json] = respond(req.method(), req.url(), req.postData());
    return r.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(json) });
  }

  return { fetch: stubFetch, route, log, state };
}
