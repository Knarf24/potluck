import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../lib/store.js';
import { Rooms } from '../lib/rooms.js';
import { Publisher } from '../lib/publish.js';

test('credits count people and their AIs apart, and survive a full chat', async () => {
  const store = new MemoryStore(), rooms = new Rooms(store);
  const a = await rooms.create({ name: 'Team', you: 'Ada' });
  const invite = (await rooms.load(a.room)).invite;
  const b = await rooms.join(a.room, invite, 'Bo');
  const c = await rooms.join(a.room, invite, 'Cy');
  const ada = { member: a.me }, bot = { member: b.me, ai: 'Claude' };
  const see = async () => rooms.view(await rooms.load(a.room));
  const of = (v, p) => v.credits.people.find((x) => x.id === p.me);
  assert.deepEqual((await see()).credits.people.map((p) => p.share), [0, 0, 0]);

  await rooms.write(a.room, ada, 'index.html', '1', 0);
  await rooms.write(a.room, ada, 'index.html', '2', 1); // same file right away: one change
  await rooms.write(a.room, bot, 'style.css', '1', 0);
  const t = await rooms.addTask(a.room, ada, 'Build the form');
  await rooms.updateTask(a.room, bot, t.id, 'done');
  let v = await see();
  assert.deepEqual(of(v, a).own, { tasks: 0, changes: 1 });
  assert.deepEqual(of(v, b).ai, { tasks: 1, changes: 1 });
  assert.deepEqual(v.credits.people.map((p) => p.share), [33, 67, 0]);
  assert.equal(of(v, b).part, 'Finished “Build the form”. Worked on style.css.');

  // Someone who switches AIs sees each one's work on its own, also after rebuilding from the chat.
  await rooms.write(a.room, { member: c.me, ai: 'ChatGPT' }, 'c.css', '1', 0);
  await rooms.write(a.room, { member: c.me, ai: 'Gemini' }, 'c.css', '2', 1);
  assert.deepEqual(of(await see(), c).by, { ChatGPT: { tasks: 0, changes: 1 }, Gemini: { tasks: 0, changes: 1 } });
  await rooms.change(a.room, (r) => { for (const p of Object.values(r.credits.people)) delete p.by; });
  assert.equal(of(await see(), c).by.Gemini.changes, 1);
  await rooms.change(a.room, (r) => { r.feed = r.feed.filter((e) => e.by !== c.me); delete r.credits; });

  // Putting it back and finishing it yourself moves the credit. Rebuilding from the chat agrees.
  await rooms.updateTask(a.room, ada, t.id, 'todo');
  await rooms.updateTask(a.room, ada, t.id, 'done');
  v = await see();
  assert.deepEqual([of(v, a).own.tasks, of(v, b).ai.tasks], [1, 0]);
  await rooms.change(a.room, (r) => { delete r.credits; });
  assert.deepEqual((await see()).credits, v.credits);

  await rooms.removeTask(a.room, ada, t.id);
  await rooms.change(a.room, (r) => { r.feed = []; });
  assert.deepEqual((await see()).credits.people, v.credits.people);

  await rooms.setPart(a.room, { member: c.me }, 'Planned it all');
  assert.equal(of(await see(), c).part, 'Planned it all');
  await rooms.setPart(a.room, { member: c.me }, '');
  assert.equal(of(await see(), c).written, false);

  // The public page shows names only when the team turns it on.
  const pages = new Publisher(rooms);
  const { slug } = await pages.publish(a.room, ada);
  assert.equal((await pages.about(slug)).team, undefined);
  await rooms.setLink(a.room, ada, 'video', 'youtu.be/abc');
  await rooms.setShowTeam(a.room, ada, true);
  await pages.refresh(a.room);
  const shown = await pages.about(slug);
  assert.equal(shown.links.video, 'https://youtu.be/abc');
  assert.deepEqual(shown.team.map((p) => p.name), ['Ada', 'Bo', 'Cy']);
  await rooms.setShowTeam(a.room, ada, false);
  await pages.refresh(a.room);
  assert.equal((await pages.about(slug)).team, undefined);

  for (const [which, url] of [['video', 'javascript:alert(1)'], ['video', 'http://x.com'], ['devpost', 'https://evildevpost.com/x'], ['devpost', 'https://devpost.com.evil.io/']]) assert.throws(() => rooms.setLink(a.room, ada, which, url));
});
