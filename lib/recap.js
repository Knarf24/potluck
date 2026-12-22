// The end of a project: what each person's work was like, and the camp name it earned them.
// Every name comes with the fact it is based on. Names describe a way of working. They are
// never a ranking, and nobody goes without one.
import { creditsView } from './credits.js';

const BURST = 10 * 60000; // the same thing again within 10 minutes counts once
const HOUR = 3600000;

const KINDS = [
  ['pages', /\.html?$/i], ['styles', /\.css$/i], ['code', /\.(m?js|ts|py|json)$/i],
  ['media', /\.(png|jpe?g|gif|webp|avif|svg|ico|mp3|wav|ogg|m4a|mp4|webm)$/i],
];
const kindOf = (path) => KINDS.find(([, re]) => re.test(path))?.[0] || 'notes';
const fresh = () => ({ n: {}, hours: {}, days: [], last: {} });

// Called for every line that goes into the room's feed, so it needs no other hooks.
export function countDeed(room, { by, ai, kind, text, ref, at }) {
  if (!by) return;
  const all = (room.deeds ||= {});
  const d = Object.hasOwn(all, by) ? all[by] : (all[by] = fresh());
  const what = kind === 'say' ? (ai ? null : 'talk')
    : ref && /^(changed|added) /.test(text) ? kindOf(ref)
      : text.startsWith('added the task ') ? 'plans'
        : text.startsWith('finished ') ? 'tasks'
          : text.startsWith('undid ') ? 'mends'
            : /^(published|sent the project|updated the project) /.test(text) ? 'ships'
              : text === 'talked on a call' ? 'calls' : null;
  if (!what) return;
  if (ref || what === 'calls') {
    const mark = `${what} ${ref || ''}`;
    d.last = Object.fromEntries(Object.entries(d.last).filter(([, t]) => at - t < BURST));
    if (mark in d.last) return;
    d.last[mark] = at;
  }
  d.n[what] = (d.n[what] || 0) + 1;
  const hour = new Date(at).getUTCHours();
  d.hours[hour] = (d.hours[hour] || 0) + 1;
  const day = Math.floor(at / (24 * HOUR));
  if (!d.days.includes(day)) d.days = [...d.days, day].slice(-60);
}

export function deedsFromFeed(room) {
  room.deeds = {};
  for (const e of room.feed) countDeed(room, e);
  // A long feed has lost its start, so then nobody can say who was first.
  if (room.feed.length < 200) room.first ||= room.feed.find((e) => e.ref && e.text.startsWith('added '))?.by;
}

const some = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// What someone did most. Two names each, so that two people who did the same still differ.
const CRAFTS = {
  pages: { names: ['Cabin Builder', 'Trail Maker'], weigh: 1, why: (n) => `Built the pages, with ${some(n, 'change')} to them.` },
  styles: { names: ['Gardener', 'Quilt Maker'], weigh: 1, why: (n) => `Made it beautiful, with ${some(n, 'change')} to the styles.` },
  code: { names: ['Clockmaker', 'Tinkerer'], weigh: 1, why: (n) => `Made it work, with ${some(n, 'change')} to the code.` },
  media: { names: ['Lantern Painter', 'Treasure Finder'], weigh: 1.2, why: (n) => `Brought ${some(n, 'picture or sound', 'pictures and sounds')} to the project.` },
  notes: { names: ['Scribe', 'Librarian'], weigh: 1, why: (n) => `Kept the notes, with ${some(n, 'change')} to them.` },
  plans: { names: ['Mapmaker', 'Pathfinder'], weigh: 1, why: (n) => `Planned the way by adding ${some(n, 'task')}.` },
  tasks: { names: ['Fire Keeper', 'Log Splitter'], weigh: 1.4, why: (n) => `Fed the fire by finishing ${some(n, 'task')}.` },
  talk: { names: ['Storyteller', 'Songbird'], weigh: 0.35, why: (n) => `Kept the team talking with ${some(n, 'message')}.` },
  calls: { names: ['Campfire Host', 'Bell Ringer'], weigh: 1, why: (n) => `Brought people together on ${some(n, 'call')}.` },
  mends: { names: ['Mender', 'Night Watch'], weigh: 1, why: (n) => `Kept things safe by undoing ${some(n, 'change')}.` },
  ships: { names: ['Messenger', 'Star Sailor'], weigh: 1.2, why: (n) => `Sent the project out into the world ${n === 1 ? 'once' : `${n} times`}.` },
};
const GUESTS = ['Stargazer', 'Firefly', 'Wayfarer', 'Moon Watcher', 'Trail Friend', 'Cloud Reader'];

// How someone worked. A manner needs a clear reason, so not everyone gets one.
function manners(d, member, room) {
  const total = Object.values(d.n).reduce((a, b) => a + b, 0), out = [];
  if (total >= 3 && Number.isFinite(member.tz)) {
    const between = (from, to) => Object.entries(d.hours).reduce((sum, [h, n]) => {
      const local = (((Number(h) * 60 - member.tz) / 60) % 24 + 24) % 24;
      return sum + ((from < to ? local >= from && local < to : local >= from || local < to) ? n : 0);
    }, 0) / total;
    const part = (word, share, when) => { if (share >= 0.5) out.push([word, share, `${share === 1 ? 'All' : `${Math.round(share * 100)}%`} of it happened ${when}.`]); };
    part('Night', between(21, 5), 'between 9 pm and 5 am');
    part('Dawn', between(5, 9), 'between 5 and 9 in the morning');
    part('Twilight', between(17, 21), 'between 5 and 9 in the evening');
    part('Sunny', between(9, 17) - 0.1, 'in the daytime');
  }
  if (d.days.length >= 3) out.push(['Steady', 0.7, `Came back on ${d.days.length} different days.`]);
  if (room.first === member.id) out.push(['Bold', 0.62, 'Added the very first file.']);
  if ((d.n.talk || 0) >= 5) out.push(['Merry', 0.5, `Sent ${d.n.talk} messages along the way.`]);
  if (!d.n.talk && total >= 3) out.push(['Quiet', 0.45, 'Let the work do the talking.']);
  return out;
}

// Take the best matches first, and never use the same word twice in one team.
function pick(options) {
  const got = new Map(), used = new Set();
  for (const o of options.sort((a, b) => b.score - a.score)) {
    if (got.has(o.id) || used.has(o.word)) continue;
    got.set(o.id, o); used.add(o.word);
  }
  return got;
}

export function recapView(room) {
  const deeds = Object.fromEntries(room.members.map((m) => [m.id, room.deeds?.[m.id] || fresh()]));
  const credits = creditsView(room);
  const team = {};
  for (const d of Object.values(deeds)) for (const [k, n] of Object.entries(d.n)) team[k] = (team[k] || 0) + n;

  const crafts = [], ways = [];
  for (const m of room.members) {
    const d = deeds[m.id];
    const weight = Object.entries(d.n).reduce((sum, [k, n]) => sum + n * CRAFTS[k].weigh, 0);
    for (const [k, n] of Object.entries(d.n)) {
      const { names, weigh, why } = CRAFTS[k];
      // Mostly what fills this person's own time, and partly what the team would miss without them.
      const score = (0.65 * n * weigh) / weight + (0.35 * n) / team[k];
      names.forEach((word, i) => crafts.push({ id: m.id, word, score: score - i * 0.15, why: why(n) }));
    }
    for (const [word, score, why] of manners(d, m, room)) ways.push({ id: m.id, word, score, why });
  }
  const craft = pick(crafts), way = pick(ways);
  let guest = 0;
  return {
    since: room.created || null,
    totals: { tasks: team.tasks || 0, changes: ['pages', 'styles', 'code', 'media', 'notes'].reduce((n, k) => n + (team[k] || 0), 0), talk: team.talk || 0, files: Object.keys(room.files).length },
    people: room.members.map((m) => {
      const c = craft.get(m.id) || { word: GUESTS[guest++], why: 'Took a seat by the fire and joined the team.' };
      const w = c.word.startsWith('Night') && way.get(m.id)?.word === 'Night' ? null : way.get(m.id);
      const n = deeds[m.id].n, p = credits.people.find((x) => x.id === m.id);
      return {
        id: m.id, title: `The ${w ? `${w.word} ` : ''}${c.word}`, why: [c.why, w?.why].filter(Boolean).join(' '),
        share: p.share, part: p.written ? p.part : '',
        tasks: p.own.tasks + p.ai.tasks, changes: p.own.changes + p.ai.changes, plans: n.plans || 0, talk: n.talk || 0, calls: n.calls || 0,
      };
    }),
  };
}
