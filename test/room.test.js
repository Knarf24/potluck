import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { start } from '../server.js';
import { MemoryStore, storeFromEnv } from '../lib/store.js';
import { Rooms, cleanPath, toolsOf } from '../lib/rooms.js';
import { network, siteFromEnv } from '../lib/app.js';
import { toolName, whichTool } from '../lib/mcp.js';
import { stores } from './stores.js';

for (const [kind, make] of Object.entries(stores)) {
  test(`two people and two AI tools share a room (${kind})`, async (t) => {
    const { store, stop } = await make();
    const server = await start(0, store);
    const base = `http://127.0.0.1:${server.address().port}`;
    const open = [];
    t.after(async () => { for (const c of open) await c.close(); server.closeAllConnections(); server.close(); stop(); });

    const post = async (path, body, token) => {
      const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) });
      return { status: r.status, ...(await r.json()) };
    };
    const as = (p) => (action, more = {}) => post('/api/room', { room: p.room, me: p.me, action, ...more }, p.token);
    const connect = async (key, name, header) => {
      const c = new Client({ name, version: '1' });
      await c.connect(new StreamableHTTPClientTransport(new URL(header ? `${base}/mcp` : `${base}/mcp/${key}`), header ? { requestInit: { headers: { authorization: `Bearer ${key}` } } } : {}));
      open.push(c);
      return async (tool, args = {}) => {
        const r = await c.callTool({ name: tool, arguments: args });
        return r.isError ? { error: r.content[0].text } : JSON.parse(r.content[0].text);
      };
    };

    const a = await post('/api/create', { name: 'Bake sale', goal: 'One page', you: 'Ada' });
    const ada = as(a);
    const { state } = await ada('sync', { rev: 0, beat: true });
    assert.equal(state.members.length, 1);
    assert.ok(!JSON.stringify(state).includes('Hash'), 'hashes stay on the server');

    assert.equal((await post('/api/join', { room: a.room, invite: 'wrong', you: 'Bo' })).status, 403);
    assert.equal((await post('/api/join', { room: a.room, invite: state.invite, you: 'ada' })).status, 400);
    const b = await post('/api/join', { room: a.room, invite: state.invite, you: 'Bo' });
    const bo = as(b);

    // One room's token must not open another room, or act as another person.
    const other = await post('/api/create', { name: 'Other', you: 'Eve' });
    assert.equal((await post('/api/room', { room: a.room, me: a.me, action: 'sync' }, other.token)).status, 401);
    assert.equal((await post('/api/room', { room: a.room, me: a.me, action: 'sync' }, b.token)).status, 401);
    assert.equal((await post('/api/room', { room: a.room, me: a.me, action: 'sync' })).status, 401);

    const ka = await ada('newKey');
    const kb = await bo('newKey');
    const claude = await connect(ka.key, 'claude-ai');
    const cursor = await connect(kb.key, 'cursor-vscode', true);

    // Both AIs see the same project, each working for its own person.
    assert.equal((await claude('get_project')).you_work_for, 'Ada');
    assert.equal((await cursor('get_project')).you_work_for, 'Bo');

    // A claimed task cannot be claimed twice.
    const task = await claude('add_task', { title: 'Price list' });
    await claude('update_task', { task_id: task.id, status: 'doing' });
    assert.match((await cursor('update_task', { task_id: task.id, status: 'doing' })).error, /Ada is already doing/);

    // Files: create, stale write refused, small edit, undo.
    assert.equal((await claude('write_file', { path: 'index.html', content: '<h1>Hi é $& </h1>', base_version: 0 })).version, 1);
    assert.match((await cursor('write_file', { path: 'index.html', content: 'x', base_version: 0 })).error, /now version 1/);
    assert.equal((await cursor('edit_file', { path: 'index.html', old_text: 'Hi', new_text: '$& Sale' })).version, 2);
    assert.equal((await ada('read', { path: 'index.html' })).content, '<h1>$& Sale é $& </h1>');
    assert.equal((await bo('write', { path: 'index.html', content: 'y', base: 1 })).status, 409);
    await ada('undo', { path: 'index.html', base: 2 });
    assert.equal((await claude('read_file', { path: 'index.html' })).content, '<h1>Hi é $& </h1>');
    assert.match((await claude('read_file', { path: 'constructor' })).error, /no file/);

    // One person can use two AI tools with the same key, and each keeps its own name.
    const chatgpt = await connect(ka.key, 'openai-mcp');
    await chatgpt('add_task', { title: 'From ChatGPT' });
    assert.deepEqual((await ada('sync', { rev: 0 })).state.members[0].ai.tools, ['ChatGPT', 'Claude']);

    // An AI that gives no name we know is named by the end of its address.
    const grok = await connect(`${ka.key}/Grok`, 'mcp');
    await grok('add_task', { title: 'From Grok' });
    let ai = (await ada('sync', { rev: 0 })).state;
    assert.equal(ai.feed.at(-1).ai, 'Grok');
    assert.equal(ai.members[0].ai.tools[0], 'Grok');

    // A key from a second device leaves the first one working, and switching off stops both.
    const kc = await ada('newKey');
    const phone = await connect(kc.key, 'claude-ai');
    assert.equal((await phone('get_project')).you_work_for, 'Ada');
    assert.equal((await grok('get_project')).you_work_for, 'Ada');

    // Many saves at once all land.
    await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? ada : bo)('say', { text: `m${i}` })));
    const now = (await bo('sync', { rev: 0 })).state;
    assert.equal(now.feed.filter((e) => e.kind === 'say').length, 6);
    assert.equal(now.members[0].ai.tools.toSorted().join(), 'ChatGPT,Claude,Grok');
    assert.equal(now.members[1].ai.tools.join(), 'Cursor');
    assert.equal(now.files['index.html'].by, a.me);

    // Call messages reach the other person once.
    await ada('signal', { to: '*', data: { hello: 1 } });
    await ada('signal', { to: b.me, data: { sdp: 'z' } });
    const got = (await bo('sync', { rev: now.rev })).signals;
    assert.deepEqual(got.map((s) => s.data), [{ hello: 1 }, { sdp: 'z' }]);
    assert.equal((await bo('sync', { rev: now.rev })).signals, undefined);

    // Two callers on one connection are told, so they can stop the echo.
    await ada('sync', { beat: true, inCall: true });
    const call = await bo('sync', { beat: true, inCall: true });
    assert.deepEqual(call.near, [a.me]);
    assert.equal(call.here[a.me], 'call');

    // A key that is switched off stops working, on every device.
    await bo('dropKey');
    await assert.rejects(cursor('get_project'));
    await ada('dropKey');
    await assert.rejects(claude('get_project'));
    await assert.rejects(phone('get_project'));

    // Deleting a file and replacing the invite link.
    await ada('delete', { path: 'index.html' });
    assert.equal((await ada('read', { path: 'index.html' })).status, 404);
    await ada('newInvite');
    assert.equal((await post('/api/join', { room: a.room, invite: state.invite, you: 'Cy' })).status, 403);
  });
}

test('file names stay inside the project', () => {
  for (const bad of ['../x', 'a/../b', '/', 'a//b', '..', 'a\\b', '']) assert.throws(() => cleanPath(bad), bad);
  assert.equal(cleanPath('/css/style.css'), 'css/style.css');
  assert.equal(cleanPath('.gitignore'), '.gitignore');
});

test('AI tools are named from what they call themselves', () => {
  assert.equal(toolName('claude-code'), 'Claude');
  assert.equal(toolName('codex-mcp-client'), 'Codex');
  assert.equal(toolName('openai-mcp'), 'ChatGPT');
  assert.equal(toolName('<b>x'), 'bx');
});

test('a hosted site without storage says so instead of losing rooms', () => {
  assert.equal(storeFromEnv({ VERCEL: '1' }), null);
});

test('shared links use the main address of the hosted site', () => {
  assert.equal(siteFromEnv({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'example.com' }), 'https://example.com');
  assert.equal(siteFromEnv({ VERCEL_ENV: 'preview', VERCEL_PROJECT_PRODUCTION_URL: 'example.com' }), null);
  assert.equal(siteFromEnv({}), null);
});

test('each request is credited to the tool that sent it', () => {
  const tools = { Claude: 1, ChatGPT: 2 };
  const call = (name) => ({ method: 'tools/call', params: name ? { _meta: { 'io.modelcontextprotocol/clientInfo': { name } } } : {} });
  assert.equal(whichTool({ headers: {} }, call('Anthropic/ClaudeAI'), tools), 'Claude');
  assert.equal(whichTool({ headers: { 'user-agent': 'Claude-User' } }, call(), tools), 'Claude');
  assert.equal(whichTool({ headers: { 'user-agent': 'node' } }, call(), tools), 'ChatGPT');
  assert.equal(whichTool({ headers: {} }, call(), {}), 'AI');
  assert.equal(whichTool({ headers: { 'user-agent': 'curl/8.5.0' } }, call(), { Claude: 1 }, 'ChatGPT'), 'AI');
  assert.equal(whichTool({ headers: { 'user-agent': 'node' } }, call(), tools, 'ChatGPT', 'codex'), 'Codex');
  assert.equal(whichTool({ headers: {} }, call('mcp'), tools, null, 'grok'), 'Grok');
  assert.equal(whichTool({ headers: {} }, call('cursor'), tools, null, 'Le-Chat'), 'Le Chat');
  assert.equal(whichTool({ headers: {} }, call(), tools, null, encodeURIComponent('Чат-2')), 'Чат 2');
  assert.equal(whichTool({ headers: {} }, call('mcp'), tools, null, '__proto__'), 'proto');
  assert.equal(whichTool({ headers: {} }, call(), {}, null, '%E0%A4%A'), 'E0 A4 A');
  assert.equal(whichTool({ headers: {} }, call('claude-ai'), tools, null, 'chatgpt'), 'Claude');
  assert.equal(whichTool({ headers: {} }, call(), {}, null, 'AI'), 'AI');
  assert.deepEqual(toolsOf({ ai: { tools: { AI: 1 } } }), ['AI']);
  assert.deepEqual(toolsOf({ ai: { tools: { AI: 1, Claude: 1 } } }), ['Claude']);
  assert.deepEqual(toolsOf({ ai: { tools: { AI: 1, Claude: 1 }, app: 'ChatGPT' } }).toSorted(), ['ChatGPT', 'Claude']);
  assert.deepEqual(toolsOf({ ai: { tools: { AI: 1, ChatGPT: 1 }, app: 'ChatGPT' } }), ['ChatGPT']);
});

test('a room saved by the first version still opens', async () => {
  const store = new MemoryStore();
  const old = { id: 'r', name: 'Old', members: [{ id: 'm', name: 'Ada', ai: { keyHash: 'k', tool: 'Claude Code', seen: 5 } }, { id: 'n', name: 'Bo', ai: { keyHash: 'j', tool: null, seen: 0 } }], files: { a: { ai: 'Claude Code', hist: [] } }, tasks: [], feed: [{ ai: 'Claude Code' }] };
  await store.set('room:r', JSON.stringify(old), 60);
  const v = new Rooms(store).view(await new Rooms(store).load('r'));
  assert.deepEqual(v.members.map((m) => m.ai.tools), [['Claude'], []]);
  assert.equal(v.feed[0].ai, 'Claude');
});

test('devices in one home count as the same network, in one room only', () => {
  assert.equal(network('2001:db8:1:2:aaaa::1', 'r'), network('2001:db8:1:2:bbbb:cccc:dddd:2', 'r'));
  assert.notEqual(network('2001:db8:1:2::1', 'r'), network('2001:db8:1:3::1', 'r'));
  assert.equal(network('::ffff:10.0.0.1', 'r'), network('10.0.0.1', 'r'));
  assert.notEqual(network('10.0.0.1', 'r'), network('10.0.0.2', 'r'));
  assert.notEqual(network('10.0.0.1', 'r'), network('10.0.0.1', 's'));
});

test('the room remembers what went to GitHub, who sent it and when', async () => {
  const store = new MemoryStore(), rooms = new Rooms(store);
  const a = await rooms.create({ name: 'Git', you: 'Ada' });
  const actor = { member: a.me };
  await rooms.write(a.room, actor, 'index.html', 'x', 0);
  await rooms.sentToGithub(a.room, actor, { repo: 'ada/git', files: { 'index.html': 1 }, hidden: true });
  await rooms.sentToGithub(a.room, actor, { repo: 'ada/git', files: { 'index.html': 1 }, same: true });
  await rooms.sentToGithub(a.room, actor, { repo: 'ada/git', files: { 'index.html': 1 } });
  let v = rooms.view(await rooms.load(a.room));
  assert.equal(v.github.by, a.me);
  assert.deepEqual(v.feed.slice(-2).map((e) => e.text), ['sent the project to GitHub (ada/git)', 'updated the project on GitHub (ada/git)']);
  assert.throws(() => rooms.sentToGithub(a.room, actor, { repo: 'evil"/x', files: {} }), /not a GitHub/);
  // Rooms that sent before this was kept find it in their messages.
  await rooms.change(a.room, (r) => { r.github = { repo: 'ada/git', paths: ['index.html'] }; });
  v = rooms.view(await rooms.load(a.room));
  assert.equal(v.github.by, a.me);
  assert.ok(v.github.at > 0);
});
