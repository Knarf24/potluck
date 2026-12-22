import { Oops, Rooms, hash } from './rooms.js';
import { handleMcp } from './mcp.js';
import { Live } from './live.js';
import { MEDIA, cleanUp } from './media.js';
import { Publisher } from './publish.js';

const MAX_BODY = 1_000_000;

async function readRaw(req, max) {
  let raw;
  if (Object.getOwnPropertyDescriptor(req, 'body') || 'body' in req) {
    try { raw = req.body; } catch { throw new Oops('That request was not valid JSON.'); }
  }
  if (raw === undefined) {
    const parts = [];
    let n = 0;
    for await (const c of req) {
      n += c.length;
      if (n > max) throw new Oops('That is too big to send.', 413);
      parts.push(c);
    }
    raw = Buffer.concat(parts);
  }
  return raw;
}
async function readBody(req) {
  const raw = await readRaw(req, MAX_BODY);
  if (raw && typeof raw === 'object' && !Buffer.isBuffer(raw)) return raw;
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

export function createApp(store, media = null, site = siteFromEnv()) {
  const rooms = store && new Rooms(store, media);
  const live = store && new Live(rooms);
  const pages = store && new Publisher(rooms);

  // Everyone at a school or an event can share one address, so these only stop floods.
  async function limit(req, what, max) {
    const n = await store.count(`rate:${what}:${hash(ipOf(req)).slice(0, 20)}:${Math.floor(Date.now() / 3600000)}`, 3600);
    if (n > max) throw new Oops('Too many tries from here. Wait an hour.', 429);
  }

  // Who is here: "<tab> here" or "<tab> call <network>". The tab is random, so closing an
  // old tab does not mark someone as gone who has a newer one open.
  const seenKey = (room, m) => `here:${room}:${m}`;
  const HERE_TTL = 330;
  const plainHere = (v) => v?.split(' ')[1] || null;
  const tabOf = (b) => (/^[\w-]{8,40}$/.test(b.tab) ? b.tab : 'tab');
  const hereValue = (req, b) => `${tabOf(b)} ${b.inCall ? `call ${network(ipOf(req), b.room)}` : 'here'}`;
  async function arrive(b, value) {
    await store.set(seenKey(b.room, b.me), value, b.tab ? HERE_TTL : 45); // pages from before tabs check in every 20 s
    await store.publish(`room:${b.room}`, JSON.stringify({ who: b.me, here: value }));
  }
  async function depart(b) {
    if (await store.delif(seenKey(b.room, b.me), `${tabOf(b)} `)) await store.publish(`room:${b.room}`, JSON.stringify({ who: b.me, here: null }));
  }
  async function whoIsHere(req, b, room) {
    const there = await store.mget(...room.members.map((m) => seenKey(room.id, m.id)));
    const out = { here: Object.fromEntries(room.members.map((m, i) => [m.id, plainHere(there[i])]).filter(([, v]) => v)) };
    if (b.inCall) out.near = room.members.filter((m, i) => m.id !== b.me && there[i]?.endsWith(` call ${network(ipOf(req), room.id)}`)).map((m) => m.id);
    return out;
  }
  const mail = async (me) => ((await store.getdel(`sig:${me}`)) || '').split('\n').filter(Boolean).map((l) => JSON.parse(l));

  // One long answer that stays open: first everything, then each change as it happens.
  // It ends before the host's 5 minute limit, and the page opens the next one.
  async function listen(req, res, b) {
    const value = hereValue(req, b);
    const net = network(ipOf(req), b.room);
    let rev = -1, over = false, leave;
    const early = []; // what happens while the first message is still being put together
    const write = (o) => { if (!over) res.write(`${o ? JSON.stringify(o) : ''}\n`); };
    const inTurn = (fn) => (rev < 0 ? early.push(fn) : fn());
    const listener = {
      me: b.me,
      state(room) { inTurn(() => { if (room.rev > rev) { rev = room.rev; write({ rev, state: { ...rooms.view(room), site } }); } }); },
      presence(who, v) { inTurn(() => write({ who, here1: plainHere(v), near1: who !== b.me && Boolean(v?.endsWith(` call ${net}`)) })); },
      async mail() { if (rev < 0) return void early.push(() => listener.mail()); try { const signals = await mail(b.me); if (signals.length) write({ signals }); } catch (e) { console.error(e); } },
      end() { if (over) return; over = true; clearInterval(pulse); clearTimeout(last); res.end(); leave?.(); },
    };
    const pulse = setInterval(() => inTurn(() => write()), 20000);
    const last = setTimeout(() => listener.end(), 240000 + Math.random() * 40000);
    res.on('close', () => {
      const dropped = !over;
      listener.end();
      if (dropped) depart(b).catch(() => {});
    });
    try {
      leave = await live.join(b.room, listener);
      if (over) return leave();
      await arrive(b, value);
      const room = await rooms.load(b.room);
      const first = await whoIsHere(req, b, room);
      res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
      const signals = await mail(b.me);
      rev = room.rev;
      write({ rev, ...first, ...(room.rev !== b.rev && { state: { ...rooms.view(room), site } }), signals });
      for (const fn of early) fn();
      await rooms.touch(room);
    } catch (e) {
      if (res.headersSent) { console.error(e); return listener.end(); }
      over = true; clearInterval(pulse); clearTimeout(last); leave?.();
      throw e;
    }
  }

  async function memberOf(req, b) {
    const token = bearer(req);
    const tok = token && (await store.get(`tok:${hash(token)}`));
    if (!tok || tok !== `${b.room} ${b.me}`) throw new Oops('Join the room first.', 401);
    return { member: b.me };
  }

  async function act(req, res, b) {
    const token = bearer(req);
    if (!token) throw new Oops('Join the room first.', 401);
    const [tok, rev, waiting] = await store.mget(`tok:${hash(token)}`, `rev:${b.room}`, `sig:${b.me}`);
    const [roomId, me] = (tok || '').split(' ');
    if (!tok || roomId !== b.room || me !== b.me) throw new Oops('Join the room first.', 401);
    const actor = { member: me };

    switch (b.action) {
      case 'sync': {
        const out = { rev: Number(rev) };
        if (waiting) out.signals = await mail(me);
        if (b.beat) await arrive(b, hereValue(req, b));
        if (b.beat || Number(rev) !== b.rev) {
          const room = await rooms.load(roomId);
          Object.assign(out, await whoIsHere(req, b, room));
          if (room.rev !== b.rev) out.state = { ...rooms.view(room), site };
          out.rev = room.rev;
          await rooms.touch(room);
        }
        return out;
      }
      case 'listen': return listen(req, res, b);
      case 'leave': await depart(b); return {};
      case 'signal': {
        const room = await rooms.load(roomId);
        const line = JSON.stringify({ from: me, data: b.data }) + '\n';
        if (line.length > 40000) throw new Oops('That call message is too big.');
        const to = room.members.filter((m) => m.id !== me && (b.to === '*' || b.to === m.id));
        for (const m of to) {
          await store.append(`sig:${m.id}`, line, 120);
          await store.publish(`room:${roomId}`, JSON.stringify({ mail: m.id }));
        }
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
      case 'publish': return pages.publish(roomId, actor);
      case 'unpublish': return pages.unpublish(roomId, actor);
      case 'sentToGithub': return rooms.sentToGithub(roomId, actor, b);
      case 'newKey': return rooms.newKey(roomId, me);
      case 'setPart': await rooms.setPart(roomId, actor, b.part); return pages.refresh(roomId);
      case 'setLink': await rooms.setLink(roomId, actor, b.which, b.url); return pages.refresh(roomId);
      case 'setShowTeam': await rooms.setShowTeam(roomId, actor, b.on); return pages.refresh(roomId);
      case 'setAvatar': return rooms.setAvatar(roomId, me, b.avatar);
      case 'setTz': return rooms.setTz(roomId, me, b.tz);
      case 'onCall': return rooms.onCall(roomId, actor);
      case 'setApp': return rooms.setApp(roomId, me, b.app);
      case 'dropKey': return rooms.dropKey(roomId, me);
      default: throw new Oops('Unknown action.', 404);
    }
  }

  return async function handler(req, res) {
    const path = new URL(req.url, 'http://x').pathname;
    const send = (status, data, cache = 'no-store') => {
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': cache });
      res.end(JSON.stringify(data));
    };
    try {
      if (!store) throw new Oops('Potluck has no storage connected yet. Add a Redis database to this site.', 503);
      if (path === '/mcp' || path.startsWith('/mcp/')) {
        const key = path.slice(5) || bearer(req) || req.headers['x-api-key'];
        return await handleMcp(rooms, req, res, key, req.method === 'POST' ? await readBody(req) : undefined);
      }
      if (path.startsWith('/p/')) return await pages.serve(req, res, path);
      if (path.startsWith('/api/page/')) return send(200, await pages.about(path.slice(10)), 'public, max-age=0, s-maxage=10');
      if (path.startsWith('/media/') && media?.get) {
        const f = media.get(path);
        if (!f) throw new Oops('Not found.', 404);
        res.writeHead(200, { 'content-type': f.type, 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' });
        return res.end(f.bytes);
      }
      // The host calls this once a day. Extra calls on the same day do nothing.
      if (path === '/api/cleanup') {
        if (!media || (await store.count(`media:cleanup:${new Date().toISOString().slice(0, 10)}`, 86400)) > 1) return send(200, {});
        return send(200, await cleanUp(store, media));
      }
      if (req.method !== 'POST') throw new Oops('Not found.', 404);
      if (path === '/api/upload') {
        // Not named "path": the host's own rewrite adds a "path" to the address.
        const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
        const actor = await memberOf(req, q);
        await limit(req, 'upload', 300);
        if ((await store.count(`rate:upload:${q.room}:${Math.floor(Date.now() / 86400000)}`, 86400)) > 150) throw new Oops('This room has added a lot of files today. Try again tomorrow.', 429);
        return send(200, await rooms.upload(q.room, actor, q.file, await readRaw(req, MEDIA.fileBytes + 1000), q.base));
      }
      const b = await readBody(req);
      if (path === '/api/create') { await limit(req, 'create', 300); return send(200, await rooms.create(b)); }
      if (path === '/api/peek') { await limit(req, 'join', 3000); return send(200, await rooms.peek(String(b.room), b.invite)); }
      if (path === '/api/join') { await limit(req, 'join', 3000); return send(200, await rooms.join(String(b.room), b.invite, b.you, b.avatar)); }
      if (path === '/api/report') { await limit(req, 'report', 30); return send(200, await pages.report(String(b.slug), network(ipOf(req), 'report'))); }
      if (path === '/api/room') { const out = await act(req, res, b); return out && send(200, out); }
      throw new Oops('Not found.', 404);
    } catch (e) {
      if (e instanceof Oops) return send(e.status, { error: e.message, ...e.extra });
      console.error(e);
      send(500, { error: 'Something broke on our side. Try again.' });
    }
  };
}
