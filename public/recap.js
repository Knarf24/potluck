// Looking back at the end: what the team did, then a reward card for each person.
// The card is drawn as a picture, so what people see is exactly what they download.
import { h, toast, zip } from './ui.js';

const W = 1080, H = 1512;
const FRAME = { tomato: '#e5452c', blue: '#2f7de1', mustard: '#f2a516', green: '#35a862', plum: '#b455c4', teal: '#1fa7a4' };
const INK = '#1a1d47', SHEET = '#fbedd0', LINEN = '#edd6a8';
const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const names = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const month = (t) => new Date(t).toLocaleDateString('en', { month: 'long', year: 'numeric' });

const pictures = new Map();
function picture(name) {
  if (!pictures.has(name)) {
    const i = new Image();
    i.src = `/art/${name}.webp`;
    pictures.set(name, i.decode().then(() => i, (e) => { pictures.delete(name); throw e; }));
  }
  return pictures.get(name);
}

function wrap(g, text, width, max) {
  const lines = [''];
  for (let word of text.split(/\s+/)) {
    const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (g.measureText(next).width <= width) { lines[lines.length - 1] = next; continue; }
    while (g.measureText(word).width > width) word = word.slice(0, -1); // one endless word
    if (lines.at(-1)) lines.push(word); else lines[0] = word;
  }
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  while (g.measureText(`${kept[max - 1]}…`).width > width) kept[max - 1] = kept[max - 1].slice(0, -1);
  kept[max - 1] += '…';
  return kept;
}

export async function drawCard(state, person) {
  const m = state.members.find((x) => x.id === person.id);
  const title = '900 100px Londrina', bold = '700 34px Atkinson', body = '400 34px Atkinson';
  const [night, animal, flame] = await Promise.all([picture('night'), picture(`big-${m.avatar}`), picture('flame'), ...[title, bold, body].map((f) => document.fonts.load(f))]);
  const c = h('canvas', { width: W, height: H }), g = c.getContext('2d');
  const text = (s, x, y, font, fill = INK, align = 'left') => { g.font = font; g.fillStyle = fill; g.textAlign = align; g.fillText(s, x, y); };
  const box = (x, y, w, hh, r, fill) => { g.beginPath(); g.roundRect(x, y, w, hh, r); g.fillStyle = fill; g.fill(); };

  // What goes on the lower half decides how much room the picture gets.
  const tools = (m.ai?.tools || []).map((t) => (t === 'AI' ? 'an AI' : t));
  g.font = body;
  const why = wrap(g, person.why, W - 200, 4), part = person.part ? wrap(g, `“${person.part}”`, W - 200, 2) : [];
  const stats = [
    person.share && [`${person.share}%`, 'of tasks and files'], person.tasks && [person.tasks, person.tasks === 1 ? 'task finished' : 'tasks finished'],
    person.changes && [person.changes, person.changes === 1 ? 'file change' : 'file changes'], person.plans && [person.plans, person.plans === 1 ? 'task planned' : 'tasks planned'],
    person.talk && [person.talk, person.talk === 1 ? 'message' : 'messages'], person.calls && [person.calls, person.calls === 1 ? 'call' : 'calls'],
  ].filter(Boolean).slice(0, 4);
  const low = 178 + (why.length + part.length) * 45 + (part.length ? 14 : 0) + (stats.length ? 168 : 0) + 100;
  const top = H - 40 - low;

  box(0, 0, W, H, 64, FRAME[m.color]);
  g.save();
  g.beginPath(); g.roundRect(40, 40, W - 80, H - 80, 36); g.clip();
  const s = Math.max((W - 80) / night.width, (top + 40) / night.height);
  g.drawImage(night, W / 2 - (night.width * s) / 2, 40 + (top + 40 - night.height * s), night.width * s, night.height * s);
  const glow = g.createRadialGradient(W / 2, top - 120, 20, W / 2, top - 120, 560);
  glow.addColorStop(0, 'rgb(255 170 70 / .95)'); glow.addColorStop(0.45, 'rgb(255 122 44 / .42)'); glow.addColorStop(1, 'rgb(255 122 44 / 0)');
  g.fillStyle = glow; g.fillRect(40, 40, W - 80, top);
  // A small fire on each side, partly behind the animal.
  for (const x of [150, W - 150]) g.drawImage(flame, x - 80, top - 210, 160, 228);
  const size = Math.min(800, top - 60);
  g.drawImage(animal, (W - size) / 2, top - size + 22, size, size);
  g.fillStyle = SHEET; g.fillRect(40, top, W - 80, low);
  g.restore();

  let px = 100;
  do { g.font = `900 ${px}px Londrina`; px -= 4; } while (g.measureText(person.title).width > W - 180);
  text(person.title, W / 2, top + 104, g.font, INK, 'center');
  text(wrap(g, `${m.name}${tools.length ? `, with ${names(tools)}` : ''}`, 1e4, 1)[0], W / 2, top + 156, bold, INK, 'center');
  let y = top + 218;
  for (const l of why) { text(l, W / 2, y, body, INK, 'center'); y += 45; }
  if (part.length) y += 14;
  for (const l of part) { text(l, W / 2, y, bold, INK, 'center'); y += 45; }
  if (stats.length) {
    const w = (W - 160 - (stats.length - 1) * 16) / stats.length;
    stats.forEach(([n, what], i) => {
      const x = 80 + i * (w + 16);
      box(x, y - 16, w, 136, 24, LINEN);
      text(String(n), x + w / 2, y + 56, '900 74px Londrina', INK, 'center');
      text(what, x + w / 2, y + 98, `400 ${stats.length > 3 ? 25 : 28}px Atkinson`, INK, 'center');
    });
  }
  g.font = '700 27px Atkinson';
  text(wrap(g, state.name, 560, 1)[0], 80, H - 68, '700 27px Atkinson');
  text(`Potluck, ${month(Date.now())}`, W - 80, H - 68, '400 27px Atkinson', INK, 'right');
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/png'));
}

const fileName = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'card';
function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

export async function openRecap(state, me) {
  const { recap, members } = state;
  const nameOf = (id) => members.find((m) => m.id === id).name;
  // Your own card comes last, right before everyone sits together.
  const people = [...recap.people].sort((a, b) => (a.id === me) - (b.id === me));
  const dlg = h('dialog', { class: 'recap', 'aria-label': 'Looking back' });
  document.body.append(dlg);
  const urls = [];
  dlg.addEventListener('close', () => { dlg.remove(); urls.forEach((u) => URL.revokeObjectURL(u)); });
  dlg.append(h('p', { class: 'loading' }, 'Painting the cards.'));
  dlg.showModal();

  let cards;
  try { cards = await Promise.all(people.map(async (p) => { const blob = await drawCard(state, p); const url = URL.createObjectURL(blob); urls.push(url); return { p, blob, url, file: `${fileName(`${nameOf(p.id)} ${p.title}`)}.png` }; })); } catch {
    dlg.close();
    return toast('The cards did not load. Check your connection and try again.');
  }
  const face = ({ p, url }) => h('img', { src: url, alt: `${nameOf(p.id)}: ${p.title}. ${p.why}` });
  const t = recap.totals, days = recap.since && Math.floor((Date.now() - recap.since) / 86400000) + 1;
  const facts = [[t.tasks, 'task finished', 'tasks finished'], [t.changes, 'file change', 'file changes'], [t.talk, 'message', 'messages'], [t.files, 'file in the project', 'files in the project']].filter(([n]) => n);

  const pages = [
    () => h('section', { class: 'opening' },
      h('h2', {}, state.name),
      h('p', { class: 'lead' }, `Built around one fire by ${names(members.map((m) => m.name))}${days ? `, in ${some(days, 'day')}` : ''}.`),
      h('ul', {}, facts.map(([n, one, many]) => h('li', {}, h('b', {}, n), n === 1 ? one : many))),
      h('p', {}, 'Each person earned a camp name from the way they worked.')),
    ...cards.map((c) => () => h('section', { class: 'reveal' },
      h('div', { class: 'flip' }, h('div', { class: 'back' }, h('span', {}, c.p.id === me ? 'You are' : `${nameOf(c.p.id)} is`)), face(c)),
      h('button', { class: 'btn', onclick: () => download(c.blob, c.file) }, c.p.id === me ? 'Download your card' : 'Download this card'))),
    () => h('section', { class: 'everyone' },
      h('h2', {}, 'You built this together'),
      h('div', { class: 'hand' }, cards.map((c, i) => h('button', { 'aria-label': `See the card of ${nameOf(c.p.id)}`, onclick: () => go(i + 1) }, face(c)))),
      cards.length > 1 && h('button', { class: 'btn', onclick: async () => {
        const files = [];
        for (const c of cards) files.push([c.file, new Uint8Array(await c.blob.arrayBuffer())]);
        download(zip(files), `${fileName(state.name)}-cards.zip`);
      } }, 'Download all the cards'),
      h('p', {}, 'Names come from what each person did in this room. They can change if you keep building.')),
  ];
  let at = 0;
  const back = h('button', { class: 'btn', onclick: () => go(at - 1) }, 'Back');
  const next = h('button', { class: 'btn main', onclick: () => (at === pages.length - 1 ? dlg.close() : go(at + 1)) });
  const where = h('span', { role: 'status' });
  const stage = h('div', { class: 'stage' });
  function go(i) {
    at = Math.max(0, Math.min(pages.length - 1, i));
    stage.replaceChildren(pages[at]());
    stage.scrollTop = 0;
    back.style.visibility = at ? '' : 'hidden';
    next.textContent = at === 0 ? 'Open the cards' : at === pages.length - 1 ? 'Done' : 'Next';
    where.textContent = at && at < pages.length - 1 ? `Card ${at} of ${cards.length}` : '';
  }
  dlg.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') go(at + 1); if (e.key === 'ArrowLeft') go(at - 1); });
  dlg.replaceChildren(h('img', { class: 'scene', src: '/art/night.webp', alt: '' }),
    h('button', { class: 'btn small shut', onclick: () => dlg.close() }, 'Close'), stage, h('nav', {}, back, where, next));
  go(0);
  next.focus();
}
