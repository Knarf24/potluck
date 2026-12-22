import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from '../server.js';
import { MemoryMedia, cleanUp } from '../lib/media.js';
import { REPORTS } from '../lib/publish.js';
import { stores } from './stores.js';

const PNG = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(20, 1)]);

for (const [kind, make] of Object.entries(stores)) {
  test(`a project can be published, updated, reported and taken down (${kind})`, async (t) => {
    const { store, stop } = await make();
    const media = new MemoryMedia();
    const server = await start(0, store, media);
    t.after(() => { server.closeAllConnections(); server.close(); stop(); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = async (path, body, token, ip) => {
      const r = await fetch(base + path, { method: 'POST', headers: { authorization: `Bearer ${token}`, ...(ip && { 'x-real-ip': ip }) }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) });
      return { status: r.status, ...(await r.json()) };
    };
    const get = (path) => fetch(base + path, { redirect: 'manual' });
    const about = async (slug) => (await get(`/api/page/${slug}`)).json();
    const a = await post('/api/create', { name: 'Arcade', you: 'Ada' });
    const act = (action, more) => post('/api/room', { room: a.room, me: a.me, action, ...more }, a.token);
    const up = (path, v) => post(`/api/upload?${new URLSearchParams({ room: a.room, me: a.me, file: path, base: v })}`, PNG, a.token);

    assert.match((await act('publish')).error, /index\.html first/);
    await act('write', { path: 'index.html', base: 0, content: '<!doctype html><html><head><title>x</title></head><body><header>one</header><img src="/hero.png"><a href="/nope">n</a></body></html>' });
    await act('write', { path: 'js/game.js', base: 0, content: 'let secret = 1;' });
    await up('hero.png', 0);
    const { slug } = await act('publish');
    const { v, name } = await about(slug);
    assert.equal(name, 'Arcade');

    const page = await get(`/p/${slug}/${v}/index.html`);
    const html = await page.text();
    const csp = page.headers.get('content-security-policy');
    assert.match(csp, /^sandbox /);
    assert.ok(!csp.includes('allow-same-origin'), 'a public page must never share an origin with the rooms');
    assert.match(html, /<head><script>/);
    assert.ok(html.includes(`src="/p/${slug}/${v}/hero.png"`) && html.includes('href="/nope"'));
    assert.equal((await get(`/p/${slug}/${v}/js/game.js`)).headers.get('content-type'), 'text/javascript; charset=utf-8');
    const pic = await get(`/p/${slug}/${v}/hero.png`);
    assert.equal(pic.status, 302);
    assert.equal((await get(pic.headers.get('location'))).status, 200);
    for (const bad of [`/p/${slug}/${v}/none.txt`, `/p/${slug}/${v}/%E0%A4`, `/p/room:x/1/a`]) assert.equal((await get(bad)).status, 404);

    // Editing and deleting in the room leaves the public page, and its picture, alone.
    await act('write', { path: 'index.html', base: 1, content: 'two' });
    await act('delete', { path: 'hero.png' });
    assert.match(await (await get(`/p/${slug}/${v}/index.html`)).text(), /one/);
    assert.equal(media.m.size, 1);
    await store.del(`rev:${a.room}`);
    assert.equal((await cleanUp(store, media)).gone, 0, 'pictures stay while the public page is up');
    await store.set(`rev:${a.room}`, JSON.parse(await store.get(`room:${a.room}`)).rev, 1000);

    // Publishing again keeps the link and drops the old copy.
    assert.equal((await act('publish')).slug, slug);
    const next = await about(slug);
    assert.match(await (await get(`/p/${slug}/${next.v}/index.html`)).text(), /two/);
    assert.equal((await get(`/p/${slug}/${v}/index.html`)).status, 404);
    assert.equal(media.m.size, 0);

    await act('unpublish');
    assert.equal((await get(`/api/page/${slug}`)).status, 404);
    assert.equal((await get(`/p/${slug}/${next.v}/index.html`)).status, 404);

    // One network counts once, some reports warn, many take it down for good.
    const again = (await act('publish')).slug;
    for (let i = 0; i < 5; i++) await post('/api/report', { slug: again }, '', '8.8.8.8');
    assert.equal((await about(again)).warn, undefined);
    for (let i = 1; i < REPORTS.warn; i++) await post('/api/report', { slug: again }, '', `9.9.9.${i}`);
    assert.equal((await about(again)).warn, true);
    for (let i = REPORTS.warn; i < REPORTS.down; i++) await post('/api/report', { slug: again }, '', `9.9.9.${i}`);
    assert.equal((await get(`/api/page/${again}`)).status, 404);
    assert.equal((await act('publish')).status, 403);
    assert.equal((await act('sync', { rev: 0 })).state.published, null);
  });
}
