import { $, h, toast, copy, ago, zip } from './ui.js';
import { buildPage, resolve } from './preview.js';
import { Call } from './call.js';
import { openConnect } from './connect.js';
import { openGithub } from './github.js';
import { openCredits, openFinish } from './finish.js';
import { openAvatars, avatarChoice } from './avatars.js';
import { openRecap } from './recap.js';
import { tidyName, isMedia, shrink } from './files.js';
import { camper, draw, fire, stump } from './art.js';

const room = location.pathname.split('/')[2];
const slot = `potluck:${room}`;
let me = null, state = null, here = {}, view = 'page', open = null, page = 'index.html';
let draft = null; // { path, base, text } while someone has unsaved edits
let paintConnect = null, ringing = null, near = [], notNear = false, offline = false, stopped = false;

// ---- talking to the server

async function post(path, body, token) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({ error: 'The server did not answer properly. Try again.' }));
  if (!r.ok) throw Object.assign(new Error(d.error), { status: r.status, ...d });
  return d;
}
const raw = (action, more = {}) => post('/api/room', { room, me: me.me, action, ...more }, me.token);

// A last word while the page closes.
const tell = (action, more) => fetch('/api/room', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', authorization: `Bearer ${me.token}` }, body: JSON.stringify({ room, me: me.me, action, ...more }) }).catch(() => {});

// Do something, show any problem, then show the new state right away.
async function act(action, more) {
  try {
    const r = await raw(action, more);
    sync();
    return r;
  } catch (e) {
    toast(e instanceof TypeError ? 'No connection. Try again in a moment.' : e.message);
    return null;
  }
}

// Updates arrive over one connection that stays open (listen). sync asks once, right now:
// after your own changes, and every few seconds when the open connection isn't working.
const tabId = crypto.randomUUID();
const IDLE = 10 * 60000;
let busy = null, again = false, beat = false, timer;
let lastActive = Date.now(), line = null, live = false, fails = 0, relisten;
const idle = () => !call?.on && Date.now() - lastActive > IDLE;

function apply(r) {
  offline = false;
  const people = r.here || r.who;
  if (r.here) here = r.here;
  if (r.near) near = r.near;
  if (r.who) {
    if (r.here1) here[r.who] = r.here1; else delete here[r.who];
    near = near.filter((id) => id !== r.who);
    if (r.near1) near.push(r.who);
  }
  if (r.state && !state) shareTz();
  if (r.state && !(state?.rev >= r.state.rev)) { if (state) lastActive = Date.now(); state = r.state; paint(); }
  else if (state && (people || $('bar').dataset.off)) { paintPeople(); paintBar(); }
  for (const s of r.signals || []) call.receive(s.from, s.data);
}

// Lets the reward cards tell night work from day work. Sent once, and again after a move.
function shareTz() {
  const tz = new Date().getTimezoneOffset(), key = `${slot}:tz`;
  if (localStorage.getItem(key) === String(tz)) return;
  raw('setTz', { tz }).then(() => localStorage.setItem(key, tz)).catch(() => {});
}

function sync(announce = false) {
  if (announce) beat = true;
  if (busy) { again = true; return busy; }
  busy = (async () => {
    const say = beat;
    beat = false;
    try {
      apply(await raw('sync', { rev: state?.rev ?? 0, beat: say, inCall: call?.on, tab: tabId }));
    } catch (e) {
      if (e.status === 401 || e.status === 404) { stopped = true; line?.abort(); return gate(e.status === 404 ? e.message : null); }
      beat ||= say;
      offline = true;
      if (state) paintBar();
    }
  })().finally(() => {
    busy = null;
    clearTimeout(timer);
    if (stopped) return;
    if (again) { again = false; return void sync(); }
    if (!live) timer = setTimeout(sync, idle() ? 30000 : 3000);
  });
  return busy;
}

async function listen() {
  clearTimeout(relisten);
  if (line || stopped || !me || idle()) return;
  const mine = line = new AbortController();
  let watch;
  const alive = () => { clearTimeout(watch); watch = setTimeout(() => mine.abort(), 50000); };
  alive();
  try {
    const res = await fetch('/api/room', {
      method: 'POST', signal: mine.signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${me.token}` },
      body: JSON.stringify({ room, me: me.me, action: 'listen', rev: state?.rev ?? 0, inCall: call.on, tab: tabId }),
    });
    if (!res.ok) throw new Error(`listen ${res.status}`);
    const reader = res.body.getReader(), text = new TextDecoder();
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      alive();
      const parts = (rest + text.decode(value, { stream: true })).split('\n');
      rest = parts.pop();
      for (const p of parts) if (p) { live = true; fails = 0; clearTimeout(timer); apply(JSON.parse(p)); }
    }
  } catch { /* sync takes over until the next try */ }
  clearTimeout(watch);
  const worked = live;
  line = null; live = false;
  if (stopped) return;
  if (idle()) return void sync();
  if (!worked) { fails++; sync(); }
  relisten = setTimeout(listen, worked ? 0 : Math.min(60000, 1000 * 2 ** fails));
}

// After 10 quiet minutes the connection closes, and any sign of life opens it again.
function active() {
  const was = idle();
  lastActive = Date.now();
  if (was && !line) listen();
}
for (const e of ['pointerdown', 'keydown', 'focus']) addEventListener(e, active, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden) active(); });
setInterval(() => { if (idle()) line?.abort(); else if (!line && !live && !fails) listen(); }, 30000);
addEventListener('online', () => { fails = 0; if (me && !stopped) { sync(); listen(); } });
addEventListener('pagehide', () => { if (me && !stopped) tell('leave', { tab: tabId }); });

// ---- names

const person = (id) => state.members.find((m) => m.id === id);
const who = (id, ai) => { const n = person(id)?.name || 'Someone'; return ai ? `${n}’s ${ai}` : n; };

// ---- header

const videos = new Map();
function videoFor(id, stream, muted) {
  let v = videos.get(id);
  if (!v) { v = h('video', { autoplay: true, playsinline: true }); videos.set(id, v); }
  v.muted = muted;
  if (v.srcObject !== stream) v.srcObject = stream;
  v.play().catch(() => {});
  return v;
}

// Everyone keeps the same element, so a camper does not jump each time the room is redrawn.
// The first people sit closest to the fire, then outwards: 3 seats on each side.
const seats = new Map(), SPOTS = [3, 5, 2, 6, 1, 7];
let hearth, spare;
function seatFor(m) {
  let s = seats.get(m.id);
  if (!s) {
    const lamp = h('div', { class: 'lamp' }), name = h('b'), note = h('span');
    const swap = m.id === me.me && h('button', { class: 'swap', 'aria-label': 'Change your avatar', onclick: () => openAvatars($('dlg'), finishing()) }, 'Change');
    s = { lamp, name, note, camper: draw(camper(m.avatar)), avatar: m.avatar };
    s.el = h('div', { class: 'seat', 'data-c': m.color }, lamp, h('div', { class: 'who' }, s.camper, swap), h('p', {}, name, note));
    seats.set(m.id, s);
  }
  if (s.avatar !== m.avatar) {
    const next = draw(camper(m.avatar));
    s.camper.replaceWith(next);
    s.camper = next; s.avatar = m.avatar;
  }
  return s;
}

function paintPeople() {
  const nodes = state.members.map((m, i) => {
    const mine = m.id === me.me;
    const peer = call.peers.get(m.id);
    const inCall = mine ? call.on : peer ? peer.pc.connectionState === 'connected' : !call.on && here[m.id] === 'call';
    const stream = mine ? (call.camera ? call.stream : null) : peer?.stream;
    const showing = Boolean(stream?.getVideoTracks().length && (mine || peer.camera));
    // The video element also carries the sound, so it stays in place when the camera is off.
    const v = stream && videoFor(m.id, stream, mine || call.silent);
    const busy = state.tasks.findLast((t) => t.status === 'doing' && t.who === m.id && t.ai);
    // The AI used last, and how many others this person has connected.
    const all = (m.ai?.tools || []).map((t) => (t === 'AI' ? 'an AI' : t));
    const tools = all.length > 1 ? `${all[0]} +${all.length - 1}` : all[0];
    const s = seatFor(m);
    s.name.textContent = mine ? 'You' : m.name;
    s.name.title = m.name;
    s.note.textContent = peer?.failed ? 'call can’t connect' : peer && !inCall ? 'connecting' : tools ? busy ? `${busy.ai === 'AI' ? 'AI' : busy.ai} working` : `with ${tools}` : 'no AI yet';
    s.note.title = all.length > 1 ? `Uses ${all.join(', ')}` : '';
    s.el.className = `seat${mine || here[m.id] ? '' : ' away'}${inCall ? ' incall' : ''}${showing ? ' onvideo' : ''}${busy ? ' busy' : ''}`;
    s.el.style.gridColumn = SPOTS[i];
    if (!v) s.lamp.replaceChildren(); else if (s.lamp.firstChild !== v) { s.lamp.replaceChildren(v); v.play().catch(() => {}); }
    return s.el;
  });
  for (const id of seats.keys()) if (!person(id)) seats.delete(id);
  hearth ||= h('div', { class: 'hearth' }, draw(fire));
  spare ||= h('button', { class: 'seat spare', onclick: () => $('invite').click() }, draw(stump), h('span', {}, 'Invite someone'));
  const all = [...nodes, hearth];
  if (nodes.length < SPOTS.length) { spare.style.gridColumn = SPOTS[nodes.length]; all.push(spare); }
  const box = $('people');
  if (all.length !== box.children.length || all.some((n, i) => box.children[i] !== n)) box.replaceChildren(...all);
  for (const id of videos.keys()) if (id !== me.me && !call.peers.has(id)) videos.delete(id);
  document.body.classList.toggle('oncall', call.on);
  const others = state.members.some((m) => m.id !== me.me && here[m.id] === 'call');
  $('call').textContent = call.on ? 'Leave the call' : others ? 'Join the call' : 'Start a call';
  $('mic').hidden = $('cam').hidden = $('sound').hidden = !call.on;
  $('mic').textContent = call.muted ? 'Unmute' : 'Mute';
  $('mic').disabled = call.silent;
  $('cam').textContent = call.camera ? 'Camera off' : 'Camera on';
}

function paintBar() {
  const bar = $('bar');
  delete bar.dataset.off;
  bar.hidden = false;
  if (offline) { bar.dataset.off = 1; bar.replaceChildren('You are offline. Trying to reconnect.'); return; }
  if (ringing && !call.on && person(ringing)) {
    bar.replaceChildren(`${who(ringing)} is calling.`, h('button', { class: 'btn small main', onclick: joinCall }, 'Join the call'), h('button', { class: 'btn small', onclick: () => { ringing = null; paintBar(); } }, 'Not now'));
    return;
  }
  if (call.on && call.silent) {
    bar.replaceChildren('Sound and microphone are off on this device, because you are in the same room as someone on the call.', h('button', { class: 'btn small', onclick: () => call.setSilent(false) }, 'Turn them back on'));
    return;
  }
  // Only one device of a pair is asked, so they don't both go silent.
  const beside = call.on && !notNear && !call.muted && near.find((id) => call.peers.has(id) && id < me.me);
  if (beside && person(beside)) {
    bar.replaceChildren(`Are you in the same room as ${who(beside)}? If so, silence this device to stop the echo.`,
      h('button', { class: 'btn small main', onclick: () => call.setSilent(true) }, 'Same room, silence it'),
      h('button', { class: 'btn small', onclick: () => { notNear = true; paintBar(); } }, 'No'));
    return;
  }
  bar.hidden = true;
}

// ---- tasks, files, talk

// The fire grows with the share of tasks that are finished, and flares when one is.
let burned = null;
function paintFire() {
  const done = state.tasks.filter((t) => t.status === 'done').length;
  $('room').style.setProperty('--heat', (0.55 + (state.tasks.length ? 0.6 * done / state.tasks.length : 0)).toFixed(2));
  if (burned !== null && done > burned) {
    $('room').classList.remove('flare');
    void $('room').offsetWidth; // start the flare again if one is still running
    $('room').classList.add('flare');
  }
  burned = done;
}

function paintTasks() {
  $('tasks').replaceChildren(...(state.tasks.length ? state.tasks.map((t) => h('li', { class: `task ${t.status}` },
    h('input', { type: 'checkbox', 'aria-label': `Finished: ${t.title}`, checked: t.status === 'done', onchange: (e) => act('updateTask', { task: t.id, status: e.target.checked ? 'done' : 'todo' }) }),
    h('span', { class: 'name' }, t.title, t.status !== 'todo' && h('small', {}, `${t.status === 'done' ? 'Done by' : 'With'} ${who(t.who, t.ai)}`)),
    t.status === 'todo' ? h('button', { class: 'btn small', onclick: () => act('updateTask', { task: t.id, status: 'doing' }) }, 'Take')
      : t.status === 'done' ? h('button', { class: 'link', 'aria-label': `Remove ${t.title}`, onclick: () => act('removeTask', { task: t.id }) }, 'Remove')
        : h('button', { class: 'link', 'aria-label': `Put back ${t.title}`, onclick: () => act('updateTask', { task: t.id, status: 'todo' }) }, 'Put back'),
  )) : [h('li', { class: 'empty' }, 'Split the work into small tasks, so two AIs don’t build the same thing.')]));
}

function paintFiles() {
  const names = Object.keys(state.files).sort();
  $('files').replaceChildren(...(names.length ? names.map((p) => {
    const f = state.files[p];
    return h('li', {}, h('button', { class: 'filebtn', 'aria-current': String(view === 'code' && open === p), onclick: () => openFile(p) }, p + (draft?.path === p ? ' (not saved)' : ''), h('small', {}, `${who(f.by, f.ai)}, ${ago(f.at)}`)));
  }) : [h('li', { class: 'empty' }, 'No files yet.')]));
  paintGithub();
}

const repoLink = (repo, text = repo) => h('a', { href: `https://github.com/${repo}`, target: '_blank', rel: 'noopener' }, text);

// Where the project went on GitHub, and whether it changed since. Sending is by hand, so
// this never says that the two are connected.
function paintGithub() {
  const g = state.github;
  $('github').textContent = g ? 'Update GitHub' : 'Send to GitHub';
  $('ongit').hidden = !g;
  if (!g) return;
  const now = Object.entries(state.files);
  const n = now.filter(([p, f]) => (g.files ? g.files[p] !== f.v : f.at > g.at || !g.paths.includes(p))).length + g.paths.filter((p) => !Object.hasOwn(state.files, p)).length;
  $('ongit').className = n ? 'ongit behind' : 'ongit';
  $('ongit').replaceChildren(
    h('b', {}, 'On GitHub: ', repoLink(g.repo, g.repo.split('/')[1])),
    h('span', {}, `Sent by ${g.by === me.me ? 'you' : who(g.by)}${g.at ? `, ${ago(g.at)}` : ''}.${g.hidden ? ' The repository is private.' : ''}`),
    h('span', {}, n ? `${n === 1 ? '1 file has' : `${n} files have`} changed since.` : 'It has the latest version.'));
}

let lastFeed = null, low = true;
$('feed').onscroll = (e) => { const b = e.target; low = b.scrollHeight - b.scrollTop - b.clientHeight < 60; readAll(); };
new ResizeObserver(() => { if (low) $('feed').scrollTop = $('feed').scrollHeight; }).observe($('feed'));
// The server writes these lines, so the name in brackets is always a repository.
function didText(text) {
  const [, start, repo] = /^((?:sent the project to|updated the project on) GitHub )\(([\w.-]+\/[\w.-]+)\)$/.exec(text) || [];
  return repo ? [` ${start}(`, repoLink(repo), ')'] : [` ${text}`];
}
const lines = new Map(); // feed id -> its element
let unread = 0, peekTimer;
function paintFeed() {
  const box = $('feed');
  const end = state.feed.at(-1)?.id;
  if (end === lastFeed) return;
  const first = !lastFeed;
  lastFeed = end;
  const ids = new Set(state.feed.map((e) => e.id));
  for (const [id, el] of lines) if (!ids.has(id)) { el.remove(); lines.delete(id); }
  for (const e of state.feed) {
    if (lines.has(e.id)) continue;
    const said = e.kind === 'say', mine = e.by === me.me && !e.ai;
    const el = said
      ? h('div', { class: mine ? 'said mine' : 'said', 'data-c': person(e.by)?.color }, h('b', {}, who(e.by, e.ai)), e.text)
      : h('div', { class: 'did' }, h('b', {}, who(e.by, e.ai)), ...didText(e.text));
    lines.set(e.id, el);
    box.append(el);
    if (said && !mine && !first) arrived(el, `${who(e.by, e.ai)}: ${e.text}`);
  }
  $('quiet').hidden = state.feed.some((e) => e.kind === 'say');
  if (low) box.scrollTop = box.scrollHeight;
}

// A message from someone else glows. If the chat is out of view, it also counts as unread.
const chatOpen = () => $('feed').offsetParent !== null;
function arrived(el, text) {
  el.classList.add('fresh');
  if (chatOpen() && low && !document.hidden) return;
  unread++;
  if (!chatOpen()) {
    $('peek').textContent = text; $('peek').hidden = false;
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => { $('peek').hidden = true; }, 8000); // the count on the tab stays
  }
  paintUnread();
}
function paintUnread() {
  const n = unread > 99 ? '99+' : String(unread);
  $('unread').hidden = $('jump').hidden = !unread;
  $('unread').textContent = n;
  $('jump').textContent = unread === 1 ? '1 new message' : `${n} new messages`;
  paintTitle();
}
const paintTitle = () => { document.title = `${unread ? `(${unread}) ` : ''}${state.name} on Potluck`; };
function readAll() {
  if (!unread || !chatOpen() || !low || document.hidden) return;
  unread = 0;
  $('peek').hidden = true;
  paintUnread();
}
const openChat = () => { low = true; tab('talk'); $('feed').scrollTop = $('feed').scrollHeight; readAll(); };
$('jump').onclick = $('peek').onclick = openChat;
document.addEventListener('visibilitychange', readAll);

// ---- the middle: page or code

const cache = new Map();
async function read(path) {
  const f = path && Object.hasOwn(state.files, path) ? state.files[path] : null;
  if (!f) return null;
  const hit = cache.get(path);
  if (hit?.version === f.v) return hit.content;
  // Pictures and sounds come from file storage, as bytes. Only a download needs those.
  const got = f.url ? { version: f.v, content: new Uint8Array(await (await fetch(f.url)).arrayBuffer()) } : await raw('read', { path });
  cache.set(path, got);
  return got.content;
}

let shown = '', building = 0;
async function paintPage() {
  const print = page + JSON.stringify(Object.entries(state.files).filter(([p, f]) => f.url || /\.(html?|css|m?js|svg|json|csv|txt)$/i.test(p)).map(([p, f]) => [p, f.v]));
  if (print === shown) return;
  const turn = ++building;
  try {
    const html = await buildPage(page, read, Object.fromEntries(Object.entries(state.files).map(([p, f]) => [p, f.url ? new URL(f.url, location.origin).href : null])));
    if (turn !== building) return;
    shown = print;
    $('frame').srcdoc = html;
  } catch { /* the next sync tries again */ }
}

function paintStage() {
  if (open && !state.files[open] && draft?.path !== open) { open = null; view = 'page'; }
  if (!state.files[page]) page = 'index.html';
  const code = view === 'code' && open;
  const has = Boolean(state.files[page]);
  $('vpage').setAttribute('aria-pressed', String(!code));
  $('vcode').setAttribute('aria-pressed', String(Boolean(code)));
  $('stagetitle').textContent = code ? open : has ? (page === 'index.html' ? 'Live page' : page) : '';
  const media = code && state.files[open]?.url;
  $('code').hidden = !code || Boolean(media);
  $('media').hidden = !media;
  $('frame').hidden = Boolean(code) || !has;
  $('start').hidden = Boolean(code) || has;
  $('save').hidden = !code || Boolean(media);
  $('save').disabled = !draft;
  $('del').hidden = !code || !state.files[open];
  $('undo').hidden = !code || !(state.files[open]?.older > 0) || Boolean(draft);
  if (!code && has) paintPage();
  if (!code && !has) {
    $('start').replaceChildren(
      h('h2', {}, 'The fire is lit. What are you building?'),
      h('p', {}, 'Connect your AI and ask it to build the first page. As soon as the project has an index.html, it shows up here and updates by itself.'),
      h('button', { class: 'btn main', onclick: () => $('bring').click() }, 'Bring your AI'),
      h('button', { class: 'link', onclick: () => newFile('index.html') }, 'Or write index.html yourself'));
  }
  if (media) paintMedia(open, state.files[open]); else { $('media').replaceChildren(); if (code) paintCode(); }
}

function paintMedia(path, f) {
  $('clash').hidden = true;
  const box = $('media'), src = new URL(f.url, location.origin).href;
  if (box.firstChild && box.dataset.src === src) return;
  box.dataset.src = src;
  const kind = /\.(mp3|wav|ogg|m4a)$/i.test(path) ? 'audio' : /\.(mp4|webm)$/i.test(path) ? 'video' : 'img';
  const line = kind === 'img' ? `<img src="${path}" alt="">` : `<${kind} src="${path}" controls></${kind}>`;
  box.replaceChildren(
    h(kind, { src, ...(kind === 'img' ? { alt: path } : { controls: true }) }),
    h('p', {}, `${f.size < 1e6 ? `${Math.ceil(f.size / 1000)} KB` : `${(f.size / 1e6).toFixed(1)} MB`}. Ask your AI to use it by its name, or put this in a page:`),
    h('div', { class: 'copy' }, h('code', {}, line), h('button', { class: 'btn small', onclick: () => copy(line) }, 'Copy')));
}

async function paintCode() {
  const path = open, f = state.files[path];
  if (draft?.path === path) {
    const clash = f ? f.v !== draft.base : draft.base !== 0;
    $('clash').hidden = !clash;
    if (clash) {
      $('clash').replaceChildren(f ? `${who(f.by, f.ai)} changed this file while you were editing.` : 'Someone deleted this file while you were editing.',
        h('button', { class: 'btn small', onclick: () => { draft = null; $('code').dataset.v = ''; paint(); } }, f ? 'Show their version' : 'Drop my edits'),
        h('button', { class: 'btn small', onclick: () => { draft.base = f ? f.v : 0; save(); } }, 'Save mine over it'));
    }
    return;
  }
  $('clash').hidden = true;
  const mark = `${path}@${f.v}`;
  if ($('code').dataset.v === mark) return;
  if (!$('code').dataset.v?.startsWith(`${path}@`)) $('code').value = '';
  $('code').readOnly = true;
  let text;
  try { text = await read(path); } catch { return; }
  if (open !== path || draft?.path === path || state.files[path]?.v !== f.v) return;
  $('code').value = text;
  $('code').dataset.v = mark;
  $('code').readOnly = false;
}

function leaveDraft() {
  if (!draft || confirm(`You have edits in ${draft.path} that are not saved. Drop them?`)) { draft = null; $('code').dataset.v = ''; return true; }
  return false;
}
function openFile(path) {
  if (draft && draft.path !== path && !leaveDraft()) return;
  open = path; view = 'code'; tab('page'); paint();
}
async function newFile(path) {
  if (draft && !leaveDraft()) return;
  const text = path === 'index.html' ? '<!doctype html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>Our project</title>\n</head>\n<body>\n  <h1>Hello</h1>\n</body>\n</html>\n' : '';
  if (await act('write', { path, content: text, base: 0 })) { await sync(); openFile(path.replace(/^\.?\//, '')); }
}
async function save() {
  if (!draft) return;
  const d = draft, text = $('code').value;
  $('save').disabled = true;
  const r = await act('write', { path: d.path, content: text, base: d.base });
  if (r) {
    cache.set(r.path, { version: r.version, content: text });
    if (draft === d) {
      if ($('code').value === text) { draft = null; $('code').dataset.v = `${r.path}@${r.version}`; } else draft.base = r.version;
    }
    toast('Saved');
  }
  await sync();
  paint();
}

function paint() {
  paintTitle();
  $('pname').textContent = state.name;
  $('goal').textContent = state.goal;
  $('goal').title = state.goal;
  $('bring').hidden = false;
  $('bring').textContent = person(me.me)?.ai?.tools.length ? 'Your AIs' : 'Bring your AI';
  paintPeople(); paintBar(); paintFire(); paintTasks(); paintFiles(); paintFeed(); paintStage();
  if ($('dlg').open) paintConnect?.();
}

// ---- calls

// Calls connect a moment after someone joins. Ask the server then who is on the same network.
let linked = 0;
function callChanged() {
  if (!state) return;
  const n = [...call.peers.values()].filter((p) => p.pc.connectionState === 'connected').length;
  if (n && !linked) raw('onCall').catch(() => {});
  if (n > linked) sync(true);
  linked = n;
  paintPeople(); paintBar();
}

function openSound() {
  const dlg = $('dlg');
  const mic = call.mic;
  if (!mic) return;
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'phone' : /Mac/.test(navigator.userAgent) ? 'mac' : null;
  const tick = (text, on, change, off) => h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: on, disabled: off, onchange: (e) => change(e.target.checked) }), h('span', {}, text));
  dlg.replaceChildren(h('div', { class: 'dbody' },
    h('div', { class: 'dhead' }, h('h2', {}, 'Call sound'), h('button', { class: 'btn small', onclick: () => dlg.close() }, 'Close')),
    tick('Remove background noise', mic.canFilter ? mic.filtering : true, (on) => call.setFilter(on), !mic.canFilter),
    h('p', {}, mic.canFilter ? 'Fans, typing and street noise are removed on this device before your voice is sent.' : 'Your browser is using its own noise filter.'),
    tick('I’m in the same room as someone on the call', call.silent, (on) => call.setSilent(on)),
    h('p', {}, 'This turns off the sound and microphone here, so you hear each other once. Do it on every device in the room except one.'),
    h('p', {}, 'Still hearing an echo? Headphones on each side stop it.'),
    apple && h('p', {}, apple === 'mac'
      ? 'On a Mac, you can also try Apple’s Voice Isolation. During the call, click the video icon in the menu bar, then Mic Mode. It only appears if your browser supports it, and only you can turn it on.'
      : 'On an iPhone or iPad, you can also try Apple’s Voice Isolation. During the call, open Control Center and tap the controls for your browser. It only appears if your browser supports it, and only you can turn it on.')));
  dlg.showModal();
}

let outbox = Promise.resolve();
const call = new Call({
  me: null,
  send: (to, data) => (outbox = outbox.then(() => raw('signal', { to, data })).catch(() => {})),
  onchange: callChanged,
  onring: (from, over) => { if (over) { if (ringing === from) ringing = null; delete here[from]; } else ringing = from; paintPeople(); paintBar(); },
});
async function joinCall() {
  try {
    ringing = null; near = []; notNear = false;
    await call.join();
    sync(true);
  } catch (e) {
    toast(e.name === 'NotAllowedError' ? 'Your browser blocked the microphone. Allow it for this site and try again.' : 'No microphone found. Plug one in and try again.');
    paintBar();
  }
}
$('call').onclick = () => { if (call.on) { call.leave(); sync(true); } else joinCall(); };
$('sound').onclick = openSound;
$('mic').onclick = () => call.toggleMute();
$('cam').onclick = () => call.toggleCamera().catch(() => toast('Your browser could not open the camera.'));
addEventListener('pagehide', () => {
  if (call.on && me) tell('signal', { to: '*', data: { type: 'bye' } });
});

// ---- buttons

function tab(t) {
  $('desk').dataset.tab = t;
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', String(b.dataset.t === t));
  if (t === 'talk') { low = true; $('feed').scrollTop = $('feed').scrollHeight; readAll(); }
}
$('tabs').onclick = (e) => e.target.closest('[data-t]') && tab(e.target.closest('[data-t]').dataset.t);
tab('page');

$('vpage').onclick = () => { view = 'page'; paint(); };
$('vcode').onclick = () => {
  const p = open || (state.files[page] ? page : Object.keys(state.files)[0]);
  if (p) openFile(p); else toast('There are no files yet.');
};
$('code').oninput = () => {
  if (!draft) { draft = { path: open, base: Number($('code').dataset.v.split('@').at(-1)) }; paintFiles(); paintStage(); }
};
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 's' && view === 'code') { e.preventDefault(); save(); } });
addEventListener('beforeunload', (e) => { if (draft) e.preventDefault(); });
$('save').onclick = save;
$('undo').onclick = async () => { if (await act('undo', { path: open, base: state.files[open].v })) toast('Undone'); };
$('del').onclick = async () => {
  if (!confirm(`Delete ${open} for everyone? This can’t be undone.`)) return;
  const p = open;
  if (await act('delete', { path: p })) { draft = null; open = null; view = 'page'; cache.delete(p); await sync(); paint(); }
};
$('addtask').onsubmit = async (e) => { e.preventDefault(); const i = e.target.querySelector('input'); if (await act('addTask', { title: i.value })) i.value = ''; };
$('sayform').onsubmit = async (e) => { e.preventDefault(); const i = e.target.querySelector('textarea'); if (await act('say', { text: i.value })) i.value = ''; };
$('sayform').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('sayform').requestSubmit(); } };
$('newfile').onclick = () => {
  const dlg = $('dlg');
  const input = h('input', { class: 'field', required: true, maxlength: 120, placeholder: 'about.html or css/style.css' });
  dlg.replaceChildren(h('form', { class: 'dbody', onsubmit: (e) => { e.preventDefault(); dlg.close(); newFile(input.value.trim()); } },
    h('h2', {}, 'New file'), h('label', {}, 'File name', input),
    h('div', { class: 'pick' }, h('button', { class: 'btn main' }, 'Make the file'), h('button', { class: 'btn', type: 'button', onclick: () => dlg.close() }, 'Cancel'))));
  dlg.showModal();
};
$('upload').onclick = () => $('picker').click();
async function addFiles(list) {
  let n = 0, last = null;
  for (let f of list) {
    try {
      const wasImage = f.type.startsWith('image/');
      if (wasImage) f = await shrink(f);
      const path = tidyName(f.name);
      if (!isMedia(path)) {
        if (wasImage && !/\.svg$/i.test(path)) { toast(`${f.name} is a kind of picture browsers can’t show. Save it as JPG or PNG first.`); continue; }
        if (f.size > 200000) { toast(`${f.name} is over 200 KB, so it was skipped.`); continue; }
      } else if (f.size > 4e6) { toast(`${f.name} is over 4 MB, so it was skipped.`); continue; }
      const text = isMedia(path) ? null : await f.text();
      if (text?.includes('\0')) { toast(`Potluck can’t keep ${f.name}. It takes text files, pictures, sounds and short videos.`); continue; }
      if (state.files[path] && !confirm(`Replace ${path}?`)) continue;
      const base = state.files[path]?.v ?? 0;
      if (text === null) {
        toast(`Uploading ${path}`);
        const r = await fetch(`/api/upload?${new URLSearchParams({ room, me: me.me, file: path, base })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', authorization: `Bearer ${me.token}` }, body: f });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) { toast(d.error || 'The upload did not finish. Try again.'); continue; }
      } else if (!(await act('write', { path, content: text, base }))) continue;
      n++; last = path;
    } catch { toast(`${f.name} did not upload. Try again.`); }
  }
  if (!n) return;
  await sync();
  toast(n === 1 ? `Added ${last}` : `Added ${n} files`);
}
$('picker').onchange = async (e) => { const list = [...e.target.files]; e.target.value = ''; await addFiles(list); };
// Files can also be dropped anywhere on the room.
addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); document.body.classList.add('dropping'); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
addEventListener('drop', (e) => {
  document.body.classList.remove('dropping');
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  if (me && state) addFiles([...e.dataTransfer.files]);
});
$('zip').onclick = async () => {
  const names = Object.keys(state.files);
  if (!names.length) return toast('There are no files to download yet.');
  try {
    const all = [];
    for (const p of names) all.push([p, await read(p)]);
    const a = h('a', { href: URL.createObjectURL(zip(all)), download: `${state.name.replace(/[^\w-]+/g, '-').toLowerCase() || 'project'}.zip` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  } catch { toast('The download did not finish. Try again.'); }
};
$('bring').onclick = () => { paintConnect = openConnect({ room, site: state.site || location.origin, act: async (...a) => { const r = await act(...a); await sync(); return r; }, getMe: () => person(me.me) }); };
$('invite').onclick = () => {
  const dlg = $('dlg');
  const paintIt = () => {
    const link = `${state.site || location.origin}/r/${room}#join=${state.invite}`;
    dlg.replaceChildren(h('div', { class: 'dbody' },
      h('div', { class: 'dhead' }, h('h2', {}, 'Invite someone'), h('button', { class: 'btn small', onclick: () => dlg.close() }, 'Close')),
      h('p', {}, 'Anyone with this link can join, see everything and change it. A room holds 6 people.'),
      h('div', { class: 'copy' }, h('code', {}, link), h('button', { class: 'btn small main', onclick: () => copy(link) }, 'Copy link')),
      h('p', {}, h('button', { class: 'link', onclick: async () => { if (await act('newInvite')) { await sync(); paintIt(); toast('The old link no longer works.'); } } }, 'Make a new link and switch this one off'))));
  };
  paintIt();
  dlg.showModal();
};
$('github').onclick = () => {
  if (!Object.keys(state.files).length) return toast('There are no files to send yet.');
  let sent; // the version of each file that goes out
  openGithub($('dlg'), {
    state,
    getFiles: async () => {
      const all = [];
      sent = {};
      for (const p of Object.keys(state.files)) { const text = await read(p); if (text !== null) { all.push([p, text]); sent[p] = cache.get(p).version; } }
      return all;
    },
    done: ({ repo, hidden, same }) => act('sentToGithub', { repo, hidden, same, files: sent }),
  });
};
const finishing = () => ({
  me: me.me, act: async (...a) => { const r = await act(...a); await sync(); return r; }, getState: () => state,
  publicLink: () => state.published && `${state.site || location.origin}/p/${state.published.slug}`,
  open: (what) => { $('dlg').close(); if (what === 'recap') openRecap(state, me.me); else $(what).click(); },
});
$('credits').onclick = () => openCredits($('dlg'), finishing());
$('finish').onclick = () => openFinish($('dlg'), finishing());
$('publish').onclick = () => {
  const dlg = $('dlg');
  const go = async (e) => {
    e.target.disabled = true;
    if (await act('publish')) { await sync(); toast('Published'); }
    paintIt();
  };
  const paintIt = () => {
    const p = state.published;
    const ready = Boolean(state.files['index.html']);
    const link = p && `${state.site || location.origin}/p/${p.slug}`;
    const now = Object.entries(state.files);
    const same = p && now.length === Object.keys(p.files).length && now.every(([f, x]) => p.files[f] === x.v);
    dlg.replaceChildren(h('div', { class: 'dbody' },
      h('div', { class: 'dhead' }, h('h2', {}, p ? 'Your project is public' : 'Publish the project'), h('button', { class: 'btn small', onclick: () => dlg.close() }, 'Close')),
      p ? [
        h('p', {}, 'Anyone with this link can open it, without joining the room.'),
        h('div', { class: 'copy' }, h('code', {}, link), h('button', { class: 'btn small main', onclick: () => copy(link) }, 'Copy link')),
        h('p', {}, h('a', { href: link, target: '_blank', rel: 'noopener' }, 'Open the public page')),
        h('p', {}, same ? `It shows the latest version, published ${ago(p.at)}.` : `It shows the version from ${ago(p.at)}. The project has changed since.`),
        h('div', { class: 'pick' },
          !same && h('button', { class: 'btn main', onclick: go, disabled: !ready }, 'Publish the latest version'),
          h('button', { class: 'btn', onclick: async () => { if (confirm('Take the public page down? The link will stop working.') && await act('unpublish')) { await sync(); toast('The public page is down.'); } paintIt(); } }, 'Take it down')),
        h('p', {}, 'The page stays up for 90 days after you last publish it.'),
      ] : [
        h('p', {}, 'Get a public link for judges, friends or anyone else. The page stays as it is until you publish again, so you can keep building.'),
        h('p', {}, 'People see the pages and files of the project. They don’t see your messages, tasks or names.'),
        ready ? h('button', { class: 'btn main', onclick: go }, 'Publish') : h('p', {}, h('b', {}, 'Add an index.html first. That is the page people will see.')),
      ]));
  };
  paintIt();
  dlg.showModal();
};
$('dlg').onclick = (e) => { if (e.target === $('dlg')) $('dlg').close(); };
addEventListener('message', (e) => {
  if (e.source !== $('frame').contentWindow || typeof e.data?.potluckOpen !== 'string') return;
  const p = resolve(page, e.data.potluckOpen);
  if (p && state.files[p] && /\.html?$/i.test(p)) { page = p; paint(); } else toast(`This project has no page called ${String(e.data.potluckOpen).slice(0, 60)}.`);
});

// ---- coming in

async function gate(problem) {
  $('room').hidden = true;
  $('gate').hidden = false;
  const invite = new URLSearchParams(location.hash.slice(1)).get('join');
  const stop = (msg) => $('gate').replaceChildren(h('div', { class: 'card sheet' }, h('h2', {}, 'You can’t come in yet'), h('p', {}, msg), h('a', { href: '/' }, 'Open your own room')));
  if (problem) return stop(problem);
  if (!invite) return stop('Ask someone in the room for its invite link, and open that.');
  let info;
  try { info = await post('/api/peek', { room, invite }); } catch (e) { return stop(e.message); }
  const input = h('input', { class: 'field', required: true, maxlength: 30, autocomplete: 'given-name' });
  const choice = avatarChoice(info.members);
  const err = h('p', { class: 'error', role: 'alert', hidden: true });
  $('gate').replaceChildren(h('form', { class: 'card sheet', onsubmit: async (e) => {
    e.preventDefault();
    try {
      const d = await post('/api/join', { room, invite, you: input.value, avatar: choice.value() });
      me = { token: d.token, me: d.me };
      localStorage.setItem(slot, JSON.stringify(me));
      enter();
    } catch (x) { err.textContent = x.message; err.hidden = false; }
  } },
  h('h2', {}, info.name), info.goal && h('p', {}, info.goal),
  h('div', { class: 'already' }, info.members.map((m) => h('div', { class: 'seat', 'data-c': m.color }, draw(camper(m.avatar)), h('p', {}, m.name)))),
  h('label', {}, 'Your name', input), choice.el, err, h('button', { class: 'btn main' }, 'Join the room')));
}

function enter() {
  history.replaceState(null, '', location.pathname);
  $('gate').hidden = true;
  $('room').hidden = false;
  stopped = false; state = null; call.me = me.me;
  listen();
}

try { me = JSON.parse(localStorage.getItem(slot)); } catch { /* ask for a name instead */ }
if (me?.token) enter(); else gate();
