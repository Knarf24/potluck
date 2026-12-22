import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from '../server.js';
import { MEDIA, MemoryMedia, cleanUp, mediaFromEnv } from '../lib/media.js';
import { stores } from './stores.js';

const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(100, 1)]);

for (const [kind, make] of Object.entries(stores)) {
  test(`pictures and sounds are kept, versioned and cleared (${kind})`, async (t) => {
    const { store, stop } = await make();
    const media = new MemoryMedia();
    const server = await start(0, store, media);
    t.after(() => { server.closeAllConnections(); server.close(); stop(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (path, body, token) => {
      const r = await fetch(base + path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) });
      return { status: r.status, ...(await r.json()) };
    };
    const a = await post('/api/create', { name: 'Art', you: 'Ada' });
    const act = (action, more) => post('/api/room', { room: a.room, me: a.me, action, ...more }, a.token);
    const up = (path, bytes, v = 0, token = a.token) => post(`/api/upload?path=upload&${new URLSearchParams({ room: a.room, me: a.me, file: path, base: v })}`, bytes, token);
    const files = async () => (await act('sync', { rev: 0 })).state.files;

    assert.equal((await up('hero.png', PNG)).version, 1);
    const { url } = (await files())['hero.png'];
    const got = await fetch(base + url);
    assert.equal(got.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await got.arrayBuffer()), PNG);

    assert.equal((await up('hero.png', PNG, 0)).status, 409);
    assert.equal(media.m.size, 1, 'a refused upload leaves nothing behind');
    assert.equal((await up('hero.png', PNG, 0, 'wrong')).status, 401);
    assert.equal((await up('page.html', Buffer.from('<script>'))).status, 400);
    assert.match((await up('fake.png', Buffer.from('<script>alert(1)</script>'))).error, /not really a png/);
    assert.equal((await up('big.png', Buffer.concat([PNG, Buffer.alloc(MEDIA.fileBytes)]))).status, 413);
    assert.match((await act('write', { path: 'x.png', content: 'hi', base: 0 })).error, /can't be written as text/);
    assert.match((await act('read', { path: 'hero.png' })).note, /by its name/);

    const second = Buffer.concat([PNG, Buffer.from('2')]);
    assert.equal((await up('hero.png', second, 1)).version, 2);
    assert.equal((await act('undo', { path: 'hero.png', base: 2 })).version, 3);
    assert.equal((await files())['hero.png'].url, url);
    assert.equal(media.m.size, 1);
    for (let v = 3; v < 8; v++) await up('hero.png', PNG, v);
    assert.equal(media.m.size, MEDIA.history);
    assert.equal(Number(await store.get('media:bytes')), MEDIA.history * PNG.length);

    // Files of rooms that are gone are deleted. Files of living rooms stay.
    await media.put('goneroom', 'old.png', PNG);
    assert.deepEqual(await cleanUp(store, media), { gone: 1, kept: MEDIA.history * PNG.length });

    await act('delete', { path: 'hero.png' });
    assert.equal(media.m.size, 0);

    await store.set(`media:month:${new Date().toISOString().slice(0, 7)}`, MEDIA.monthUploads, 100);
    assert.equal((await up('late.png', PNG)).status, 507);
    assert.equal(media.m.size, 0);
  });
}

test('a hosted site without file storage says so', () => {
  assert.equal(mediaFromEnv({ VERCEL: '1' }), null);
});
