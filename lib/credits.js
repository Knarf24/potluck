// Who did what. The chat and the file history are trimmed, so the room keeps its own count.
// It counts finished tasks and file changes, for each person and for their AI separately.
const BURST = 10 * 60000; // saving one file again and again within 10 minutes is one change

const fresh = () => ({ own: { tasks: 0, changes: 0 }, ai: { tasks: 0, changes: 0 }, by: {}, files: [], done: [], last: {} });
const keep = (list, item, max) => [...list.filter((x) => x !== item), item].slice(-max);

function personIn(room, member) {
  const all = (room.credits ||= { people: {} }).people;
  return Object.hasOwn(all, member) ? all[member] : (all[member] = fresh());
}

// The same count for each AI by name, for people who use more than one.
function tally(p, ai, what, n = 1) {
  if (!ai) return;
  const one = Object.hasOwn(p.by, ai) ? p.by[ai] : (p.by[ai] = { tasks: 0, changes: 0 });
  one[what] = Math.max(0, one[what] + n);
}

export function countChange(room, actor, path, at = Date.now()) {
  if (!actor.member) return;
  const p = personIn(room, actor.member), side = actor.ai ? 'ai' : 'own', mark = `${actor.ai || 'own'} ${path}`;
  p.last = Object.fromEntries(Object.entries(p.last).filter(([, t]) => at - t < BURST));
  p.files = keep(p.files, path, 30);
  if (mark in p.last) return;
  p.last[mark] = at;
  p[side].changes++;
  tally(p, actor.ai, 'changes');
}

export function countTask(room, actor, title) {
  if (!actor.member) return;
  const p = personIn(room, actor.member);
  p[actor.ai ? 'ai' : 'own'].tasks++;
  tally(p, actor.ai, 'tasks');
  p.done = keep(p.done, title, 20);
}

// A finished task that is put back, or finished again by someone else, stops counting.
export function uncountTask(room, actor, title) {
  if (!actor.member) return;
  const p = personIn(room, actor.member), side = p[actor.ai ? 'ai' : 'own'];
  side.tasks = Math.max(0, side.tasks - 1);
  tally(p, actor.ai, 'tasks', -1);
  p.done = p.done.filter((t) => t !== title);
}

// Rooms from before credits existed: work it out from the messages that are left.
export function creditsFromFeed(room) {
  room.credits = { people: {}, partial: room.feed.length >= 200 };
  const by = {};
  for (const e of room.feed) {
    if (e.kind !== 'did') continue;
    const actor = { member: e.by, ai: e.ai };
    const [, did, title] = /^(finished|put back) “([^]*)”$/.exec(e.text) || [];
    if (did && by[title]) { uncountTask(room, by[title], title); delete by[title]; }
    if (did === 'finished') { countTask(room, actor, title); by[title] = actor; }
    if (e.ref && /^(changed|added) /.test(e.text)) countChange(room, actor, e.ref, e.at);
  }
}

// Rooms from before each AI had its own count: take that part from the messages.
export function addTallies(room) {
  const people = Object.entries(room.credits.people);
  if (people.every(([, p]) => p.by)) return;
  const copy = { feed: room.feed };
  creditsFromFeed(copy);
  for (const [id, p] of people) p.by ||= copy.credits.people[id]?.by || {};
}

const listed = (items, max) => (items.length > max ? `${items.slice(0, max).join(', ')} and ${items.length - max} more` : items.join(', '));

export function creditsView(room) {
  const people = room.members.map((m) => {
    const p = room.credits?.people[m.id] || fresh();
    const files = p.files.filter((f) => Object.hasOwn(room.files, f)).reverse();
    const guess = [p.done.length && `Finished ${listed(p.done.map((t) => `“${t}”`), 3)}.`, files.length && `Worked on ${listed(files, 4)}.`].filter(Boolean).join(' ');
    return { id: m.id, own: p.own, ai: p.ai, by: p.by, part: p.part || guess, written: Boolean(p.part), n: p.own.tasks + p.own.changes + p.ai.tasks + p.ai.changes };
  });
  // Whole percentages that add up to exactly 100.
  const total = people.reduce((n, p) => n + p.n, 0);
  for (const p of people) p.share = total ? Math.floor((100 * p.n) / total) : 0;
  let left = total ? 100 - people.reduce((n, p) => n + p.share, 0) : 0;
  for (const p of [...people].sort((a, b) => ((100 * b.n) % total) - ((100 * a.n) % total))) if (left-- > 0) p.share++;
  return { total, partial: Boolean(room.credits?.partial), people };
}
