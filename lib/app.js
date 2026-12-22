import { Oops, Rooms, hash } from './rooms.js';
import { handleMcp } from './mcp.js';

const MAX_BODY = 1_000_000;

async function readBody(req) {
  let raw;
  if (Object.getOwnPropertyDescriptor(req, 'body') || 'body' in req) {
    try { raw = req.body; } catch { throw new Oops('That request was not valid JSON.'); }
    if (raw && typeof raw === 'object' && !Buffer.isBuffer(raw)) return raw;
  }
  if (raw === undefined) {
    const parts = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > MAX_BODY) throw new Oops('That is too big to send.', 413);
      parts.push(c);
    }
    raw = Buffer.concat(parts);
  }
  try { return JSON.parse(String(raw) || '{}'); } catch { throw new Oops('That request was not valid JSON.'); }
}

// Vercel gives each deployment its own long address, which can ask visitors to sign in
// to Vercel. Links that people share must use the site's main address instead.
export const siteFromEnv = (env = process.env) =>
  (env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : null);

// Two callers on the same internet connection are often in the same room, which causes an
// echo. Keep only a short-lived hash per room, never the address. A home shares the first
// half of an IPv6 address, so compare just that part.
export function network(ip, roomId) {
  let s = String(ip).toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');
  if (s.includes(':')) {
    const [a, b] = s.split('::').map((x) => (x ? x.split(':') : []));
    const full = b ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
    s = full.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
  }
  return hash(`${roomId} ${s}`).slice(0, 16);
}
const ipOf = (req) => req.headers['x-real-ip'] || req.socket?.remoteAddress || 'unknown';

const bearer = (req) => /^Bearer (\S+)$/i.exec(req.headers.authorization || '')?.[1];

export function createApp(store, site = siteFromEnv()) {
  const rooms = store && new Rooms(store);

  async function limit(req, what, max) {
    const n = await store.count(`rate:${what}:${hash(ipOf(req)).slice(0, 20)}:${Math.floor(Date.now() / 3600000)}`, 3600);
    if (n > max) throw new Oops('Too many tries from here. Wait an hour.', 429);
  }

  const seenKey = (room, m) => `here:${room}:${m}`;

  async function act(req, b) {
    const token = bearer(req);
    if (!token) throw new Oops('Join the room first.', 401);
    const [tok, rev, mail] = await store.mget(`tok:${hash(token)}`, `rev:${b.room}`, `sig:${b.me}`);
    const [roomId, me] = (tok || '').split(' ');
    if (!tok || roomId !== b.room || me !== b.me) throw new Oops('Join the room first.', 401);
    const actor = { member: me };

    switch (b.action) {
      case 'sync': {
        const out = { rev: Number(rev) };
        if (mail) out.signals = ((await store.getdel(`sig:${me}`)) || '').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        if (b.beat) await store.set(seenKey(roomId, me), b.inCall ? `call ${network(ipOf(req), roomId)}` : 'here', 45);
        if (b.beat || Number(rev) !== b.rev) {
          const room = await rooms.load(roomId);
          const there = await store.mget(...room.members.map((m) => seenKey(roomId, m.id)));
          out.here = Object.fromEntries(room.members.map((m, i) => [m.id, there[i]?.split(' ')[0]]).filter(([, v]) => v));
          if (b.inCall) out.near = room.members.filter((m, i) => m.id !== me && there[i] === `call ${network(ipOf(req), roomId)}`).map((m) => m.id);
          if (room.rev !== b.rev) out.state = { ...rooms.view(room), site };
          out.rev = room.rev;
          await rooms.touch(room);
        }
        return out;
      }
      case 'signal': {
        const room = await rooms.load(roomId);
        const line = JSON.stringify({ from: me, data: b.data }) + '\n';
        if (line.length > 40000) throw new Oops('That call message is too big.');
        const to = room.members.filter((m) => m.id !== me && (b.to === '*' || b.to === m.id));
        for (const m of to) await store.append(`sig:${m.id}`, line, 60);
        return {};
      }
      case 'read': return rooms.read(await rooms.load(roomId), b.path);
      case 'write': return rooms.write(roomId, actor, b.path, b.content, b.base);
      case 'undo': return rooms.undo(roomId, actor, b.path, b.base);
      case 'delete': return rooms.remove(roomId, actor, b.path);
      case 'addTask': return rooms.addTask(roomId, actor, b.title);
      case 'updateTask': return rooms.updateTask(roomId, actor, b.task, b.status);
      case 'removeTask': return rooms.removeTask(roomId, actor, b.task);
      case 'say': return rooms.say(roomId, actor, b.text);
      case 'setGoal': return rooms.setGoal(roomId, actor, b.goal);
      case 'newInvite': return rooms.newInvite(roomId, actor);
      case 'newKey': return rooms.newKey(roomId, me);
      case 'dropKey': return rooms.dropKey(roomId, me);
      default: throw new Oops('Unknown action.', 404);
    }
  }

  return async function handler(req, res) {
    const path = new URL(req.url, 'http://x').pathname;
    const send = (status, data) => {
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      if (!store) throw new Oops('Potluck has no storage connected yet. Add a Redis database to this site.', 503);
      if (path === '/mcp' || path.startsWith('/mcp/')) {
        const key = path.slice(5) || bearer(req) || req.headers['x-api-key'];
        return await handleMcp(rooms, req, res, key, req.method === 'POST' ? await readBody(req) : undefined);
      }
      if (req.method !== 'POST') throw new Oops('Not found.', 404);
      const b = await readBody(req);
      if (path === '/api/create') { await limit(req, 'create', 20); return send(200, await rooms.create(b)); }
      if (path === '/api/peek') { await limit(req, 'join', 60); return send(200, await rooms.peek(String(b.room), b.invite)); }
      if (path === '/api/join') { await limit(req, 'join', 60); return send(200, await rooms.join(String(b.room), b.invite, b.you)); }
      if (path === '/api/room') return send(200, await act(req, b));
      throw new Oops('Not found.', 404);
    } catch (e) {
      if (e instanceof Oops) return send(e.status, { error: e.message, ...e.extra });
      console.error(e);
      send(500, { error: 'Something broke on our side. Try again.' });
    }
  };
}
