// Entry point: static file serving, the small REST API (/api/*) and the WebSocket protocol (/ws) that
// drives live rooms. Players, saves, achievements and leaderboards live on the arcade
// (client/arcade.js), so this server keeps no database; see README.md "Architecture".
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Lobby } from './game/lobby.js';
import { clientIp } from './client-ip.js';
import * as log from './log.js';
import { heartbeat } from './ws-heartbeat.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..');
const PORT = Number(process.env.PORT || 3001);
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// SKIES_STAGES and SKIES_TICK_MS shorten matches for the WebSocket tests; unset, rooms fly the real game.
const lobby = new Lobby({
  stageCount: process.env.SKIES_STAGES ? Number(process.env.SKIES_STAGES) : undefined,
  tickMs: process.env.SKIES_TICK_MS ? Number(process.env.SKIES_TICK_MS) : undefined,
});

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.map': 'application/json',
};

function json(res, status, body) {
  const s = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(s) });
  res.end(s);
}
function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { const v = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; resolve(v && typeof v === 'object' && !Array.isArray(v) ? v : {}); } catch { reject(new Error('Invalid JSON')); } });
    req.on('error', reject);
  });
}
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const t = Date.now(); const b = buckets.get(key) || [];
  const recent = b.filter((x) => t - x < windowMs);
  if (recent.length >= max) { buckets.set(key, recent); return false; }
  recent.push(t); buckets.set(key, recent); return true;
}
function createRoom(ip, opts) {
  if (!rateLimit('createroom:' + ip, 10, 60_000)) throw Object.assign(new Error('Slow down: too many rooms created'), { status: 429 });
  return lobby.create(opts);
}
// Public WebSocket caps, keyed per socket and in total so they hold whether or not TRUST_PROXY is set.
const MAX_SOCKETS = 500;
const MAX_SOCKETS_PER_IP = 30; // needs TRUST_PROXY=1 behind a proxy, or every visitor shares one address
const socketsByIp = new Map();
const MSGS_PER_SECOND = 90; // inputs arrive at 30/s; past this a socket's messages are dropped
const MSGS_CLOSE_AT = 180; // past this in one second the socket is closed
const CHATS_PER_10S = 5;
setInterval(() => {
  const t = Date.now();
  for (const [key, times] of buckets) if (!times.length || t - times[times.length - 1] > 10 * 60_000) buckets.delete(key);
}, 5 * 60_000).unref();

function serveStatic(req, res, urlPath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { res.writeHead(400); return res.end(); }
  if (rel.includes('\0')) { res.writeHead(400); return res.end(); }
  if (rel.endsWith('/')) rel += 'index.html';
  const isShared = rel.startsWith('/shared/');
  const base = isShared ? path.join(ROOT, 'shared') : path.join(ROOT, 'client');
  // Strip the leading slash so the join is unambiguously relative to `base` (path.join would keep
  // base either way, but this makes the containment check below obvious to readers).
  const subPath = (isShared ? rel.slice('/shared'.length) : rel).replace(/^\/+/, '');
  const file = path.normalize(path.join(base, subPath));
  const relToBase = path.relative(base, file);
  if (relToBase.startsWith('..') || path.isAbsolute(relToBase)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'Content-Length': data.length,
    });
    // HEAD must not include a body -- the headers (incl. Content-Length) are the whole point.
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

async function api(req, res, url) {
  const m = req.method;

  if (m === 'GET' && url.pathname === '/api/health') {
    const rooms = [...lobby.rooms.values()];
    return json(res, 200, { ok: true, uptime: process.uptime(), rooms: rooms.length, players: rooms.reduce((n, r) => n + r.playerCount, 0), version: PKG.version });
  }
  if (m === 'GET' && url.pathname === '/api/rooms') return json(res, 200, { rooms: lobby.list() });

  if (m === 'POST' && url.pathname === '/api/rooms') {
    const b = await readBody(req);
    const room = createRoom(clientIp(req), { name: b.name, isPublic: b.public !== false });
    return json(res, 200, { room: room.publicInfo() });
  }
  json(res, 404, { error: 'No such endpoint' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      try { await api(req, res, url); }
      catch (e) { json(res, e.status || 400, { error: e.message }); }
      return;
    }
    serveStatic(req, res, url.pathname);
  } catch (e) {
    log.error('http request failed', { url: req.url, stack: e.stack });
    if (!res.headersSent) { try { res.writeHead(500); } catch {} }
    try { res.end(); } catch {}
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', (ws, req) => {
  const ip = clientIp(req);
  const fromIp = socketsByIp.get(ip) || 0;
  // ws adds this socket to wss.clients before emitting connection, so > admits exactly MAX_SOCKETS.
  if (wss.clients.size > MAX_SOCKETS || fromIp >= MAX_SOCKETS_PER_IP) { ws.close(1013, 'Server busy'); return; }
  socketsByIp.set(ip, fromIp + 1);
  ws.on('close', () => { const n = (socketsByIp.get(ip) || 1) - 1; if (n > 0) socketsByIp.set(ip, n); else socketsByIp.delete(ip); });
  let pid = crypto.randomBytes(4).toString('hex');
  let room = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const send = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
  let second = 0, inSecond = 0, chats = [];
  ws.on('message', (data) => {
    const t = Date.now();
    if (t - second >= 1000) { second = t; inSecond = 0; }
    if (++inSecond > MSGS_CLOSE_AT) { ws.close(1008, 'Too many messages'); return; }
    if (inSecond > MSGS_PER_SECOND) return;
    let msg; try { msg = JSON.parse(data); } catch { return; }
    try {
      switch (msg.t) {
        case 'join': {
          if (room) { room.leave(pid); room = null; }
          const name = String(msg.name || 'Guest').replace(/[^\w ]/g, '').slice(0, 12) || 'Guest';
          let target = msg.roomId ? lobby.get(msg.roomId) : null;
          if (msg.roomId && !target) throw new Error('That room no longer exists');
          if (msg.resume && msg.resumePid && target) {
            const resumed = target.resume(ws, msg.resumePid, msg.resume);
            if (resumed) { pid = resumed.pid; room = target; break; }
          }
          if (!target && msg.create) target = createRoom(ip, { name: msg.roomName, isPublic: msg.public !== false });
          else if (!target) target = lobby.open() || createRoom(ip, {});
          target.join(ws, { pid, name, guestId: msg.guestId || null });
          room = target;
          break;
        }
        case 'act': if (!room) throw new Error('Join a room first'); room.act(pid, msg.a); break;
        case 'type': if (room) room.setType(pid, msg.type, msg.level); break;
        case 'chat': {
          if (!room) break;
          chats = chats.filter((c) => t - c < 10_000);
          if (chats.length >= CHATS_PER_10S) throw new Error('Slow down: 5 messages per 10 seconds');
          chats.push(t);
          room.chat(pid, msg.text);
          break;
        }
        case 'ready': if (room) room.setReady(pid, !!msg.ready); break;
        case 'start': if (room) room.start(pid); break;
        case 'continue': if (room) room.continueGame(pid); break;
        case 'kick': if (room) room.kick(pid, msg.pid); break;
        case 'leave':
          if (room) { room.leave(pid); room = null; send({ t: 'left' }); }
          break;
        default: throw new Error('Refused: unknown message');
      }
    } catch (e) { send({ t: 'error', error: e.message }); }
  });
  ws.on('close', () => { if (room) room.disconnect(pid); });
});
setInterval(() => heartbeat(wss.clients), 30000).unref();

server.listen(PORT, () => {
  console.log(`Squallkite listening on http://localhost:${PORT}`);
});
