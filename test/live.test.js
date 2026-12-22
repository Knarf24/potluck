import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from '../server.js';
import { stores } from './stores.js';

const until = async (what, fn) => {
  for (let i = 0; i < 200; i++) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 15)); }
  assert.fail(`never happened: ${what}`);
};

for (const [kind, make] of Object.entries(stores)) {
  test(`changes, people and call messages arrive by themselves (${kind})`, async (t) => {
    const { store, stop, shim } = await make();
    const server = await start(0, store);
    t.after(() => { server.closeAllConnections(); server.close(); stop(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const send = (path, body, token, signal) => fetch(base + path, { method: 'POST', signal, headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    const as = (p) => async (action, more) => (await send('/api/room', { room: p.room, me: p.me, action, ...more }, p.token)).json();
    const listen = async (p, more) => {
      const ctl = new AbortController(), got = [];
      const res = await send('/api/room', { room: p.room, me: p.me, action: 'listen', rev: 0, tab: `tab-${p.me}`, ...more }, p.token, ctl.signal);
      (async () => {
        let rest = '';
        for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
          const lines = (rest + part).split('\n');
          rest = lines.pop();
          for (const l of lines) if (l) got.push(JSON.parse(l));
        }
      })().catch(() => {});
      await until('first answer', () => got[0]);
      return { got, close: () => ctl.abort(), status: res.status };
    };

    const a = await (await send('/api/create', { name: 'Live', you: 'Ada' })).json();
    const la = await listen(a);
    const b = await (await send('/api/join', { room: a.room, invite: la.got[0].state.invite, you: 'Bo' })).json();
    await until('Ada sees Bo join', () => la.got.find((m) => m.state?.members.length === 2));
    const lb = await listen(b, { inCall: true });
    assert.equal(lb.got[0].here[a.me], 'here');
    const seen = await until('Ada sees Bo on the call', () => la.got.find((m) => m.who === b.me && m.here1 === 'call'));
    assert.equal(seen.near1, true);

    // A burst of changes always ends on the newest state, for both.
    await Promise.all([1, 2, 3, 4, 5].map((n) => as(n % 2 ? a : b)('say', { text: `m${n}` })));
    for (const l of [la, lb]) await until('all five messages', () => l.got.at(-1).state?.feed.filter((e) => e.kind === 'say').length === 5);
    const revs = la.got.filter((m) => m.rev).map((m) => m.rev);
    assert.deepEqual(revs, [...revs].sort((x, y) => x - y));

    await as(b)('signal', { to: a.me, data: { hi: 1 } });
    assert.deepEqual((await until('call message', () => la.got.find((m) => m.signals?.length))).signals[0].data, { hi: 1 });

    // Quiet connections ask Redis for nothing.
    if (shim) {
      await new Promise((r) => setTimeout(r, 100));
      const before = shim.commands;
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(shim.commands, before);
    }

    lb.close();
    await until('Ada sees Bo leave', () => la.got.find((m) => m.who === b.me && m.here1 === null));

    // If Redis drops the connection, the page is told to come back by the answer ending.
    if (shim) {
      for (const c of shim.streams) c.destroy();
      const again = await listen(a);
      await as(a)('say', { text: 'after' });
      await until('messages after coming back', () => again.got.some((m) => m.state?.feed.at(-1).text === 'after'));
    }
    assert.equal((await send('/api/room', { room: a.room, me: a.me, action: 'listen' }, 'wrong')).status, 401);
  });
}
