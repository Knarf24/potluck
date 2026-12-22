// Everything that can happen in a room. People (the website) and their AI tools
// (the MCP endpoint) both go through this file, so both follow the same rules.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { MEDIA, checkMedia, isMedia } from './media.js';
import { countDeed, deedsFromFeed, recapView } from './recap.js';
import { addTallies, countChange, countTask, creditsFromFeed, creditsView, uncountTask } from './credits.js';

export const DAY = 86400;
export const ROOM_TTL = 30 * DAY;
export const LIMITS = { members: 6, files: 100, fileBytes: 200_000, history: 15, tasks: 100, feed: 200, text: 4000 };
const COLORS = ['tomato', 'blue', 'mustard', 'green', 'plum', 'teal'];
// Each colour has its own animal to start with. Anyone can swap to one that nobody here has.
const ANIMALS = ['fox', 'owl', 'frog', 'raccoon', 'rabbit', 'hedgehog', 'bear', 'cat', 'panda', 'deer', 'penguin', 'dog'];

export class Oops extends Error {
  constructor(message, status = 400, extra = {}) { super(message); this.status = status; this.extra = extra; }
}

const id = (bytes = 6) => randomBytes(bytes).toString('base64url');
export const hash = (s) => createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));

function text(value, max, what) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new Oops(`${what} is empty.`);
  if (s.length > max) throw new Oops(`${what} is too long. The limit is ${max} characters.`);
  return s;
}

export function cleanPath(value) {
  const p = text(value, 120, 'The file name').replace(/^\.?\//, '');
  if (!/^[A-Za-z0-9_.-][A-Za-z0-9_. -]*(\/[A-Za-z0-9_.-][A-Za-z0-9_. -]*)*$/.test(p) || p.split('/').some((s) => /^\.+$/.test(s))) {
    throw new Oops('File names can use letters, numbers, spaces, dots, dashes and folders like css/style.css.');
  }
  return p;
}

const plain = (tool) => (tool === 'Claude Code' ? 'Claude' : tool || 'AI');

// The AI tools someone uses here. Some don't say which app they are. Those are kept as
// "AI", and shown as the app that the person said they were connecting.
// The one used last comes first.
export const toolsOf = (m) => {
  const all = Object.entries(m.ai?.tools || {}).sort((a, b) => b[1] - a[1]).map(([t]) => t);
  const named = all.map((t) => (t === 'AI' && m.ai.app) || t);
  return [...new Set(named.some((t) => t !== 'AI') ? named.filter((t) => t !== 'AI') : named)];
};
const fileOf = (room, path) => (Object.hasOwn(room.files, path) ? room.files[path] : null);

export class Rooms {
  constructor(store, media = null) { this.store = store; this.media = media; }

  async load(roomId) {
    const raw = await this.store.get(`room:${roomId}`);
    if (!raw) throw new Oops('This room does not exist, or nobody used it for 30 days and it was cleared.', 404);
    const room = JSON.parse(raw);
    // Rooms saved before one key could serve several AI tools kept a single tool name.
    for (const { ai } of room.members) {
      if (ai && !ai.keys) { ai.keys = [ai.keyHash]; delete ai.keyHash; }
      if (ai && !ai.tools) { ai.tools = ai.seen ? { [plain(ai.tool)]: ai.seen } : {}; delete ai.tool; delete ai.seen; }
    }
    // The first version kept only where the project went on GitHub. The messages say who and when.
    const g = room.github;
    if (g && !g.at) {
      const e = room.feed.findLast((x) => x.text?.startsWith('sent the project to GitHub'));
      Object.assign(g, { at: e?.at || 0, by: e?.by || null });
    }
    if (!room.credits) creditsFromFeed(room);
    addTallies(room);
    if (!room.deeds) deedsFromFeed(room);
    for (const m of room.members) m.avatar ||= ANIMALS[COLORS.indexOf(m.color)];
    for (const e of [...room.feed, ...room.tasks, ...Object.values(room.files)]) if (e.ai) e.ai = plain(e.ai);
    return room;
  }

  // Read, change, save. If someone else saved in between, start again from their version.
  async change(roomId, fn) {
    for (let i = 0; i < 12; i++) {
      const room = await this.load(roomId);
      const out = await fn(room);
      const old = room.rev;
      room.rev = old + 1;
      if (await this.store.cas(`rev:${roomId}`, `room:${roomId}`, old, room.rev, JSON.stringify(room), ROOM_TTL)) {
        // The change is saved. If telling the others fails, their next check finds it.
        await this.store.publish(`room:${roomId}`, JSON.stringify({ rev: room.rev })).catch((e) => console.error(e));
        return out;
      }
      await new Promise((r) => setTimeout(r, 15 + Math.random() * 40 * (i + 1)));
    }
    throw new Oops('The room is very busy. Try that again.', 409);
  }

  log(room, actor, kind, body, ref) {
    const e = { id: id(), at: Date.now(), kind, by: actor.member, ai: actor.ai || null, text: body, ...(ref && { ref }) };
    room.feed.push(e);
    countDeed(room, e);
    room.feed = room.feed.slice(-LIMITS.feed);
  }

  #member(room, name, avatar) {
    if (room.members.length >= LIMITS.members) throw new Oops(`This room is full. It holds ${LIMITS.members} people.`);
    name = text(name, 30, 'Your name');
    if (room.members.some((m) => m.name.toLowerCase() === name.toLowerCase())) throw new Oops(`Someone here is already called ${name}. Pick another name.`);
    const token = id(24);
    const color = COLORS.find((c) => !room.members.some((x) => x.color === c));
    const free = ANIMALS.filter((a) => !room.members.some((x) => x.avatar === a));
    const usual = ANIMALS[COLORS.indexOf(color)];
    const m = { id: id(), name, color, avatar: [avatar, usual].find((a) => free.includes(a)) || free[0], tokenHash: hash(token), ai: null };
    room.members.push(m);
    return { m, token };
  }

  async create({ name, goal, you }) {
    const room = { id: id(8), name: text(name, 60, 'The project name'), goal: goal ? text(goal, 500, 'The goal') : '', invite: id(12), rev: 0, created: Date.now(), touched: Date.now(), members: [], files: {}, tasks: [], feed: [] };
    const { m, token } = this.#member(room, you);
    this.log(room, { member: m.id }, 'did', 'opened the room');
    room.rev = 1;
    await this.store.cas(`rev:${room.id}`, `room:${room.id}`, 0, 1, JSON.stringify(room), ROOM_TTL);
    await this.store.set(`tok:${m.tokenHash}`, `${room.id} ${m.id}`, ROOM_TTL);
    return { room: room.id, token, me: m.id };
  }

  async peek(roomId, invite) {
    const room = await this.load(roomId);
    if (!same(invite || '', room.invite)) throw new Oops('This invite link no longer works. Ask for a new one.', 403);
    return { name: room.name, goal: room.goal, members: room.members.map((m) => ({ name: m.name, color: m.color, avatar: m.avatar })) };
  }

  async join(roomId, invite, you, avatar) {
    const { m, token } = await this.change(roomId, (room) => {
      if (!same(invite || '', room.invite)) throw new Oops('This invite link no longer works. Ask for a new one.', 403);
      const made = this.#member(room, you, avatar);
      this.log(room, { member: made.m.id }, 'did', 'joined');
      return made;
    });
    await this.store.set(`tok:${m.tokenHash}`, `${roomId} ${m.id}`, ROOM_TTL);
    return { room: roomId, token, me: m.id };
  }

  // Keep a room that is still in use from expiring.
  async touch(room) {
    if (Date.now() - (room.touched || 0) < DAY * 1000) return;
    await this.change(room.id, (r) => { r.touched = Date.now(); });
    await this.store.expire(`files:${room.id}`, ROOM_TTL);
    for (const m of room.members) {
      await this.store.expire(`tok:${m.tokenHash}`, ROOM_TTL);
      for (const k of m.ai?.keys || []) await this.store.expire(`ai:${k}`, ROOM_TTL);
    }
  }

  // What members are allowed to see. Key and token hashes stay on the server.
  view(room) {
    return {
      id: room.id, name: room.name, goal: room.goal, invite: room.invite, rev: room.rev,
      members: room.members.map((m) => ({ id: m.id, name: m.name, color: m.color, avatar: m.avatar, ai: m.ai && { tools: toolsOf(m), seen: m.ai.tools, app: m.ai.app } })),
      files: Object.fromEntries(Object.entries(room.files).map(([p, f]) => [p, { v: f.v, by: f.by, ai: f.ai, at: f.at, size: f.size, older: f.hist.length - 1, ...(f.blob?.url && { url: f.blob.url }) }])),
      tasks: room.tasks, feed: room.feed,
      github: room.github || null, credits: creditsView(room), recap: recapView(room), links: room.links || {}, showTeam: Boolean(room.showTeam),
      published: room.published ? { slug: room.published.slug, at: room.published.at, files: room.published.files } : null,
    };
  }

  // ---- files

  async read(room, path) {
    path = cleanPath(path);
    const f = fileOf(room, path);
    if (!f) throw new Oops(`There is no file called ${path}.`, 404);
    if (f.blob.url) return { path, version: f.v, bytes: f.size, url: f.blob.url, note: `This is a picture, sound or video. Use it in the project by its name, ${path}.` };
    return { path, version: f.v, content: (await this.store.hget(`files:${room.id}`, f.blob)) ?? '' };
  }

  async write(roomId, actor, path, content, base) {
    path = cleanPath(path);
    if (isMedia(path)) throw new Oops(`${path} can't be written as text. A person can add pictures and sounds with Upload in the room. For drawings you make yourself, write an .svg file.`);
    if (typeof content !== 'string') throw new Oops('The file content must be text.');
    const size = Buffer.byteLength(content);
    if (size > LIMITS.fileBytes) throw new Oops(`That file is too big. The limit is ${LIMITS.fileBytes / 1000} KB.`);
    const blob = id(9);
    await this.store.hset(`files:${roomId}`, blob, content, ROOM_TTL);
    return this.#put(roomId, actor, path, base, blob, size, LIMITS.history);
  }

  // Pictures and sounds follow the same version rules as text, but live in file storage.
  async upload(roomId, actor, path, bytes, base) {
    path = cleanPath(path);
    if (!this.media) throw new Oops('This site has no file storage yet, so it can only keep text files.', 503);
    checkMedia(path, bytes);
    const used = (room) => Object.values(room.files).flatMap((f) => f.hist).reduce((n, b) => n + (b.size || 0), 0);
    if (used(await this.load(roomId)) + bytes.length > MEDIA.roomBytes) throw new Oops(`This room's pictures and sounds are at the limit of ${MEDIA.roomBytes / 1e6} MB. Delete some first.`);
    const month = await this.store.count(`media:month:${new Date().toISOString().slice(0, 7)}`, 32 * DAY);
    const total = await this.store.add('media:bytes', bytes.length, 90 * DAY);
    if (month > MEDIA.monthUploads || total > MEDIA.siteBytes) {
      await this.store.add('media:bytes', -bytes.length, 90 * DAY);
      throw new Oops('Potluck has used up its free file storage for now. Text files still work.', 507);
    }
    const blob = { url: await this.media.put(roomId, path, bytes), size: bytes.length };
    return this.#put(roomId, actor, path, base, blob, bytes.length, MEDIA.history);
  }

  // Throw away stored content that no version of a file, and no public page, uses any more.
  async forget(roomId, blobs) {
    const text = blobs.filter((b) => !b.url);
    let media = blobs.filter((b) => b.url);
    if (media.length) {
      const room = await this.load(roomId);
      const used = new Set([...Object.values(room.files).flatMap((f) => f.hist), ...(room.published?.media || [])].map((b) => b.url));
      media = media.filter((b) => !used.has(b.url));
    }
    if (text.length) await this.store.hdel(`files:${roomId}`, ...text);
    if (media.length) {
      await this.media?.del(media.map((b) => b.url));
      await this.store.add('media:bytes', -media.reduce((n, b) => n + b.size, 0), 90 * DAY);
    }
  }

  async #put(roomId, actor, path, base, blob, size, keep) {
    let drop = [];
    try {
      return await this.change(roomId, (room) => {
        const f = fileOf(room, path);
        const now = f ? f.v : 0;
        if (Number(base) !== now) {
          throw new Oops(f ? `${path} changed since you read it. It is now version ${now}.` : `${path} no longer exists.`, 409, { version: now });
        }
        if (!f && Object.keys(room.files).length >= LIMITS.files) throw new Oops(`This room already has ${LIMITS.files} files.`);
        const hist = [...(f?.hist || []), blob];
        drop = hist.splice(0, Math.max(0, hist.length - keep));
        room.files[path] = { v: now + 1, blob, by: actor.member, ai: actor.ai || null, at: Date.now(), size, hist };
        room.first ||= actor.member;
        countChange(room, actor, path);
        this.log(room, actor, 'did', f ? `changed ${path}` : `added ${path}`, path);
        return { path, version: now + 1 };
      });
    } catch (e) {
      drop = [blob];
      throw e;
    } finally {
      // The change itself is done, so a failure here only leaves something behind.
      if (drop.length) await this.forget(roomId, drop).catch((e) => console.error(e));
    }
  }

  async edit(roomId, actor, path, find, replace) {
    const room = await this.load(roomId);
    const f = await this.read(room, path);
    if (f.url) throw new Oops(`${path} is not a text file.`);
    if (typeof find !== 'string' || !find) throw new Oops('Say which text to replace.');
    if (typeof replace !== 'string') throw new Oops('Say what to replace it with.');
    const n = f.content.split(find).length - 1;
    if (n !== 1) throw new Oops(n ? `That text appears ${n} times in ${path}. Include more of the lines around it.` : `That text is not in ${path}. Read the file again.`);
    return this.write(roomId, actor, path, f.content.replace(find, () => replace), f.version);
  }

  // Step a file back to the version before this one.
  async undo(roomId, actor, path, base) {
    path = cleanPath(path);
    let gone;
    const out = await this.change(roomId, async (room) => {
      const f = fileOf(room, path);
      if (!f) throw new Oops(`There is no file called ${path}.`, 404);
      if (Number(base) !== f.v) throw new Oops(`${path} just changed again. Look at it before you undo.`, 409, { version: f.v });
      if (f.hist.length < 2) throw new Oops('There is no older version of this file.');
      const hist = f.hist.slice(0, -1);
      gone = f.hist.at(-1);
      const blob = hist.at(-1);
      const size = blob.size ?? Buffer.byteLength((await this.store.hget(`files:${roomId}`, blob)) ?? '');
      room.files[path] = { v: f.v + 1, blob, by: actor.member, ai: null, at: Date.now(), size, hist };
      this.log(room, actor, 'did', `undid the last change to ${path}`, path);
      return { path, version: f.v + 1 };
    });
    await this.forget(roomId, [gone]);
    return out;
  }

  async remove(roomId, actor, path) {
    path = cleanPath(path);
    const hist = await this.change(roomId, (room) => {
      const f = fileOf(room, path);
      if (!f) throw new Oops(`There is no file called ${path}.`, 404);
      delete room.files[path];
      this.log(room, actor, 'did', `deleted ${path}`);
      return f.hist;
    });
    await this.forget(roomId, hist);
    return { deleted: path };
  }

  // ---- tasks and talk

  addTask(roomId, actor, title) {
    title = text(title, 200, 'The task');
    return this.change(roomId, (room) => {
      if (room.tasks.length >= LIMITS.tasks) throw new Oops('The task list is full. Remove some finished tasks.');
      const t = { id: id(4), title, status: 'todo', who: null, ai: null };
      room.tasks.push(t);
      this.log(room, actor, 'did', `added the task “${title}”`);
      return t;
    });
  }

  updateTask(roomId, actor, taskId, status) {
    if (!['todo', 'doing', 'done'].includes(status)) throw new Oops('A task is todo, doing or done.');
    return this.change(roomId, (room) => {
      const t = room.tasks.find((x) => x.id === taskId);
      if (!t) throw new Oops('That task is gone.', 404);
      if (status === 'doing' && t.status === 'doing' && t.who !== actor.member) {
        throw new Oops(`${room.members.find((m) => m.id === t.who)?.name || 'Someone'} is already doing this task. Pick another one.`, 409);
      }
      if (t.status === 'done') uncountTask(room, { member: t.who, ai: t.ai }, t.title);
      if (status === 'done') countTask(room, actor, t.title);
      t.status = status;
      if (status === 'todo') { t.who = null; t.ai = null; }
      else { t.who = actor.member; t.ai = actor.ai || null; }
      this.log(room, actor, 'did', { todo: 'put back', doing: 'started', done: 'finished' }[status] + ` “${t.title}”`);
      return t;
    });
  }

  removeTask(roomId, actor, taskId) {
    return this.change(roomId, (room) => {
      room.tasks = room.tasks.filter((t) => t.id !== taskId);
      return {};
    });
  }

  say(roomId, actor, body) {
    body = text(body, LIMITS.text, 'The message');
    return this.change(roomId, (room) => { this.log(room, actor, 'say', body); return { posted: true }; });
  }

  setGoal(roomId, actor, goal) {
    goal = text(goal, 500, 'The goal');
    return this.change(roomId, (room) => { room.goal = goal; this.log(room, actor, 'did', 'changed the goal'); return {}; });
  }

  newInvite(roomId, actor) {
    return this.change(roomId, (room) => { room.invite = id(12); this.log(room, actor, 'did', 'made a new invite link'); return {}; });
  }

  // ---- each person's place at the fire

  setAvatar(roomId, memberId, avatar) {
    if (!ANIMALS.includes(avatar)) throw new Oops('Potluck does not have that animal.');
    return this.change(roomId, (room) => {
      const owner = room.members.find((m) => m.avatar === avatar);
      if (owner && owner.id !== memberId) throw new Oops(`${owner.name} just picked that one. Choose another.`, 409);
      room.members.find((m) => m.id === memberId).avatar = avatar;
      return {};
    });
  }

  // Minutes from UTC, as the browser gives it. Only used to tell night work from day work.
  setTz(roomId, memberId, tz) {
    if (!Number.isInteger(tz) || Math.abs(tz) > 900) throw new Oops('That is not a time zone.');
    return this.change(roomId, (room) => { room.members.find((m) => m.id === memberId).tz = tz; return {}; });
  }

  // Calls go between browsers, so the browser says when one connected.
  onCall(roomId, actor) {
    return this.change(roomId, (room) => {
      countDeed(room, { by: actor.member, kind: 'did', text: 'talked on a call', at: Date.now() });
      return {};
    });
  }

  // ---- finishing: credits and links

  setPart(roomId, actor, part) {
    part = part?.trim() ? text(part, 300, 'Your part') : null;
    return this.change(roomId, (room) => {
      const all = room.credits.people;
      all[actor.member] ||= { own: { tasks: 0, changes: 0 }, ai: { tasks: 0, changes: 0 }, files: [], done: [], last: {} };
      all[actor.member].part = part;
      return {};
    });
  }

  setLink(roomId, actor, which, url) {
    if (!['video', 'devpost'].includes(which)) throw new Oops('Unknown link.');
    let link = null;
    if (url?.trim()) {
      const s = text(url, 500, 'The link');
      try { link = new URL(/^[a-z]+:/i.test(s) ? s : `https://${s}`); } catch { throw new Oops('That is not a web link.'); }
      if (link.protocol !== 'https:' || link.username) throw new Oops('Paste a link that starts with https.');
      if (which === 'devpost' && !/(^|\.)devpost\.com$/.test(link.hostname)) throw new Oops('Paste a link from devpost.com.');
    }
    return this.change(roomId, (room) => {
      room.links = { ...room.links, [which]: link?.href };
      this.log(room, actor, 'did', `${link ? 'added' : 'removed'} the ${which === 'video' ? 'video' : 'Devpost'} link`);
      return {};
    });
  }

  setShowTeam(roomId, actor, on) {
    return this.change(roomId, (room) => {
      room.showTeam = Boolean(on);
      this.log(room, actor, 'did', on ? 'put the team credits on the public page' : 'took the team credits off the public page');
      return {};
    });
  }

  // The browser sends the project to GitHub by itself. The room only remembers where it went,
  // so that the next time anyone sends it, deleted files are deleted there too.
  sentToGithub(roomId, actor, { repo, files, hidden, same }) {
    const paths = Object.keys(files || {});
    if (!/^[\w.-]{1,40}\/[\w.-]{1,100}$/.test(repo) || paths.length > LIMITS.files) throw new Oops('That is not a GitHub repository.');
    files = Object.fromEntries(paths.map((p) => [cleanPath(p), Number(files[p]) || 0]));
    return this.change(roomId, (room) => {
      const again = room.github?.repo === repo;
      room.github = { repo, paths, files, hidden: Boolean(hidden), by: actor.member, at: Date.now() };
      if (!same) this.log(room, actor, 'did', `${again ? 'updated' : 'sent'} the project ${again ? 'on' : 'to'} GitHub (${repo})`);
      return {};
    });
  }

  // ---- each person's own AI

  // One key works in all of a person's AI tools. A second device can't see the first one's
  // key, so it gets another, and the AIs that are already connected stay connected.
  async newKey(roomId, memberId) {
    const key = `pl_${id(24)}`;
    await this.change(roomId, (room) => {
      const m = room.members.find((x) => x.id === memberId);
      m.ai ||= { keys: [], tools: {} };
      if (m.ai.keys.length >= 5) throw new Oops('You have 5 keys already. Switch off your AIs first, then start again.');
      m.ai.keys.push(hash(key));
    });
    await this.store.set(`ai:${hash(key)}`, `${roomId} ${memberId}`, ROOM_TTL);
    return { key };
  }

  async dropKey(roomId, memberId) {
    const old = await this.change(roomId, (room) => {
      const m = room.members.find((x) => x.id === memberId);
      const before = m.ai?.keys;
      m.ai = null;
      return before;
    });
    for (const k of old || []) await this.store.del(`ai:${k}`);
    return {};
  }

  async whoIsAi(key) {
    const hit = key && (await this.store.get(`ai:${hash(key)}`));
    if (!hit) throw new Oops('This connection key is not valid. Make a new one in the room.', 401);
    const [roomId, member] = hit.split(' ');
    const room = await this.load(roomId);
    const m = room.members.find((x) => x.id === member);
    if (!m?.ai || !m.ai.keys.includes(hash(key))) throw new Oops('This connection key was switched off.', 401);
    return { room, roomId, member, name: m.name, tools: m.ai.tools, app: m.ai.app };
  }

  // Which app the person says they are connecting, for AI tools that don't name themselves.
  setApp(roomId, memberId, app) {
    if (!['Claude', 'ChatGPT', 'Codex', 'Cursor', 'Gemini', 'Grok'].includes(app)) throw new Oops('Potluck does not know that app.');
    return this.change(roomId, (room) => {
      const m = room.members.find((x) => x.id === memberId);
      if (m.ai) m.ai.app = app;
      return {};
    });
  }

  aiArrived(roomId, member, tool) {
    return this.change(roomId, (room) => {
      const m = room.members.find((x) => x.id === member);
      if (!m?.ai) return;
      const first = !Object.hasOwn(m.ai.tools, tool);
      if (first && Object.keys(m.ai.tools).length >= 8) return;
      m.ai.tools[tool] = Date.now();
      if (first) this.log(room, { member }, 'did', `connected ${tool === 'AI' ? m.ai.app || 'their AI' : tool}`);
    });
  }
}
