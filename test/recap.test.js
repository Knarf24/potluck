import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../lib/store.js';
import { Rooms } from '../lib/rooms.js';

test('camp names come from what people did, and nobody shares one', async () => {
  const rooms = new Rooms(new MemoryStore());
  const a = await rooms.create({ name: 'Team', you: 'Ada' });
  const invite = (await rooms.load(a.room)).invite;
  const others = [];
  for (const n of ['Bo', 'Cy', 'Di', 'Ed', 'Flo']) others.push(await rooms.join(a.room, invite, n));
  const [b, c, d] = others;
  const see = async () => rooms.view(await rooms.load(a.room)).recap;
  const of = (v, p) => v.people.find((x) => x.id === p.me);

  // With nothing done yet, everyone still has a name of their own.
  assert.equal(new Set((await see()).people.map((p) => p.title)).size, 6);

  for (const [who, files] of [[a, ['a.css', 'b.css', 'c.css']], [b, ['d.css', 'e.css']]]) for (const f of files) await rooms.write(a.room, { member: who.me, ai: 'Claude' }, f, 'x', 0);
  await rooms.write(a.room, { member: a.me }, 'a.css', 'y', 1); // the same file right away
  for (const t of ['One', 'Two']) await rooms.addTask(a.room, { member: c.me }, t);
  for (let i = 0; i < 6; i++) await rooms.say(a.room, { member: d.me }, 'Hello');
  // Ada's clock: it is 11 pm right now.
  await rooms.setTz(a.room, a.me, (new Date().getUTCHours() - 23) * 60);
  let v = await see();
  assert.equal(of(v, a).title, 'The Night Gardener');
  assert.equal(of(v, a).why, 'Made it beautiful, with 3 changes to the styles. All of it happened between 9 pm and 5 am.');
  assert.match(of(v, b).title, /Quilt Maker$/);
  assert.match(of(v, c).title, /Mapmaker$/);
  assert.equal(of(v, d).title, 'The Merry Storyteller');
  assert.equal(new Set(v.people.map((p) => p.title)).size, 6);

  // Rooms from before this existed get the same names from their messages.
  await rooms.change(a.room, (r) => { delete r.deeds; delete r.first; });
  assert.deepEqual(await see(), v);
});

test('each animal sits at the fire once', async () => {
  const rooms = new Rooms(new MemoryStore());
  const a = await rooms.create({ name: 'Team', you: 'Ada' });
  const invite = (await rooms.load(a.room)).invite;
  const b = await rooms.join(a.room, invite, 'Bo', 'panda');
  const c = await rooms.join(a.room, invite, 'Cy', 'panda'); // taken, so Cy gets a free one
  const avatars = async () => (await rooms.load(a.room)).members.map((m) => m.avatar);
  assert.deepEqual(await avatars(), ['fox', 'panda', 'frog']);
  await assert.rejects(rooms.setAvatar(a.room, a.me, 'panda'), /Bo just picked/);
  assert.throws(() => rooms.setAvatar(a.room, a.me, '../x'));
  await rooms.setAvatar(a.room, a.me, 'raccoon');
  await rooms.join(a.room, invite, 'Di'); // Di's colour usually brings the raccoon
  assert.equal(new Set(await avatars()).size, 4);
  await rooms.change(a.room, (r) => { for (const m of r.members) delete m.avatar; });
  assert.deepEqual(await avatars(), ['fox', 'owl', 'frog', 'raccoon']);
  assert.ok(b && c);
});
