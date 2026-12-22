// Public pages. Publishing copies the project's files, so the public page only changes
// when someone publishes again, and never shows the room's messages, tasks or people.
import { randomBytes } from 'node:crypto';
import { DAY, Oops } from './rooms.js';
import { creditsView } from './credits.js';

export const PUBLIC_TTL = 90 * DAY;
export const REPORTS = { warn: 3, down: 10 };
const slugOk = (s) => /^[a-z0-9]{12}$/.test(s);
const newSlug = () => Array.from(randomBytes(12), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

const TYPES = {
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
  json: 'application/json', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', csv: 'text/csv', xml: 'text/xml',
};

// Strangers' pages share an address with the rooms. "sandbox" without allow-same-origin
// cuts each page off from that address, so it can't read anyone's room keys.
const GUARD = "sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-pointer-lock allow-downloads; frame-ancestors 'self'";

// Pages cut off like that have no localStorage, which would stop many games. Give them one
// that lasts until the page closes. Links to other sites open in their own tab.
const help = (slug) => `<script>(() => {
  if (top === self) location.replace('/p/${slug}');
  const box = () => { const m = new Map(); return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null, setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: k => { m.delete(String(k)); }, clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  for (const n of ['localStorage', 'sessionStorage']) Object.defineProperty(window, n, { value: box() });
  addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href]'); if (a && !a.target && /^https?:$/.test(a.protocol) && a.host !== location.host) { a.target = '_blank'; a.rel = 'noopener'; } }, true);
})()</script>`;

function withHelp(html, slug) {
  const spot = /<head(\s[^>]*)?>/i.exec(html) || /<html(\s[^>]*)?>/i.exec(html) || /<!doctype[^>]*>/i.exec(html);
  const i = spot ? spot.index + spot[0].length : 0;
  return html.slice(0, i) + help(slug) + html.slice(i);
}

// What the bar around the page shows: links the team added, and the team if they chose to.
function extras(room) {
  const name = (id) => room.members.find((m) => m.id === id)?.name;
  return {
    links: room.links || {},
    ...(room.showTeam && { team: creditsView(room).people.map((p) => ({ name: name(p.id), share: p.share, part: p.part })) }),
  };
}

export class Publisher {
  constructor(rooms) { this.rooms = rooms; this.store = rooms.store; }

  async publish(roomId, actor) {
    const { store, rooms } = this;
    const room = await rooms.load(roomId);
    if (await store.get(`pubblock:${roomId}`)) throw new Oops('This project was taken down after many reports, so it can’t be published again.', 403);
    if (!Object.hasOwn(room.files, 'index.html')) throw new Oops('Add an index.html first. That is the page people will see.');
    if ((await store.count(`rate:publish:${roomId}:${Math.floor(Date.now() / 3600000)}`, 3600)) > 30) throw new Oops('That is a lot of publishing. Wait an hour.', 429);

    const slug = room.published?.slug || newSlug();
    const v = Date.now().toString(36);
    const key = `pub:${slug}:${v}`;
    const files = Object.entries(room.files);
    const base = `/p/${slug}/${v}/`;
    // A link such as "/css/style.css" means the top of the project, not the top of this site.
    const top = (text) => text
      .replace(/((?:src|href|poster)\s*=\s*["'])\/([^"'/?#][^"'?#]*)/gi, (all, a, p) => (Object.hasOwn(room.files, p) ? `${a}${base}${p}` : all))
      .replace(/(url\(\s*["']?)\/([^"')/?#][^"')?#]*)/gi, (all, a, p) => (Object.hasOwn(room.files, p) ? `${a}${base}${p}` : all));
    await Promise.all(files.map(async ([path, f]) => {
      const text = f.blob.url ? null : await store.hget(`files:${roomId}`, f.blob);
      if (text === null && !f.blob.url) throw new Oops('Someone changed the project just now. Publish again.', 409);
      let body = f.blob.url ? `@${f.blob.url}` : `=${text}`;
      if (/\.(html?|css)$/i.test(path)) body = top(body);
      await store.hset(key, path, body, PUBLIC_TTL);
    }));

    let before;
    try {
      await rooms.change(roomId, (r) => {
        before = r.published;
        if (before && before.slug !== slug) throw new Oops('Someone else just published this project.', 409);
        r.published = { slug, v, at: Date.now(), by: actor.member, files: Object.fromEntries(files.map(([p, f]) => [p, f.v])), media: files.map(([, f]) => f.blob).filter((b) => b.url) };
        rooms.log(r, actor, 'did', before ? 'published the latest version' : 'published the project');
      });
    } catch (e) { await store.del(key); throw e; }
    await store.set(`pub:${slug}`, JSON.stringify({ name: room.name, v, at: Date.now(), room: roomId, ...extras(room) }), PUBLIC_TTL);
    await store.set(`pubof:${roomId}`, slug, PUBLIC_TTL); // keeps the pictures while the page is up
    if (before) await this.#clear(roomId, before);
    return { slug };
  }

  // Links and credits can change without publishing the project again.
  async refresh(roomId) {
    const room = await this.rooms.load(roomId);
    const key = room.published && `pub:${room.published.slug}`;
    const raw = key && (await this.store.get(key));
    if (!raw) return {};
    const { name, v, at } = JSON.parse(raw);
    const left = Math.ceil(PUBLIC_TTL - (Date.now() - at) / 1000);
    if (left > 0) await this.store.set(key, JSON.stringify({ name, v, at, room: roomId, ...extras(room) }), left);
    return {};
  }

  async unpublish(roomId, actor) {
    let before;
    await this.rooms.change(roomId, (r) => {
      before = r.published;
      if (!before) throw new Oops('This project is not published.');
      delete r.published;
      this.rooms.log(r, actor, 'did', 'took the public page down');
    });
    await this.store.del(`pub:${before.slug}`);
    await this.store.del(`pubof:${roomId}`);
    await this.#clear(roomId, before);
    return {};
  }

  // Remove an old copy, and any pictures that only it was still using.
  async #clear(roomId, old) {
    await this.store.del(`pub:${old.slug}:${old.v}`);
    await this.rooms.forget(roomId, old.media);
  }

  async about(slug) {
    const raw = slugOk(slug) && (await this.store.get(`pub:${slug}`));
    if (!raw) throw new Oops('This page is not here. It may have been taken down.', 404);
    const { name, v, at, links, team } = JSON.parse(raw);
    const n = Number(await this.store.get(`reports:${slug}`));
    return { name, v, at, links, team, ...(n >= REPORTS.warn && { warn: true }) };
  }

  // Each network counts once. A few reports put a warning in front of the page. Only many
  // take it down, so a couple of rivals can't remove someone's hackathon project.
  async report(slug, from) {
    const raw = slugOk(slug) && (await this.store.get(`pub:${slug}`));
    if (!raw) return {};
    if ((await this.store.count(`reported:${slug}:${from}`, PUBLIC_TTL)) > 1) return {};
    if ((await this.store.count(`reports:${slug}`, PUBLIC_TTL)) < REPORTS.down) return {};
    const { room, v } = JSON.parse(raw);
    await this.store.set(`pubblock:${room}`, 1, PUBLIC_TTL);
    await this.store.del(`pub:${slug}`);
    await this.store.del(`pub:${slug}:${v}`);
    await this.rooms.change(room, (r) => { delete r.published; this.rooms.log(r, {}, 'did', 'reported the public page many times, so it was taken down'); }).catch((e) => { if (!(e instanceof Oops)) throw e; });
    return {};
  }

  // One file of a public page: /p/<slug>/<version>/<path>
  async serve(req, res, path) {
    const [, , slug, v, ...rest] = path.split('/');
    let name;
    try { name = decodeURIComponent(rest.join('/')) || 'index.html'; } catch { name = ''; }
    const head = { 'content-security-policy': GUARD, 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex', 'cache-control': 'public, max-age=0, s-maxage=300' };
    const body = slugOk(slug) && /^[a-z0-9]{1,12}$/.test(v) && name.length <= 120 ? await this.store.hget(`pub:${slug}:${v}`, name) : null;
    if (body === null) { res.writeHead(404, { ...head, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=0, s-maxage=30' }); return res.end('This project has no file with that name.'); }
    if (body[0] === '@') { res.writeHead(302, { ...head, location: body.slice(1) }); return res.end(); }
    const type = TYPES[name.split('.').at(-1).toLowerCase()] || 'text/plain';
    res.writeHead(200, { ...head, 'content-type': `${type}; charset=utf-8` });
    res.end(type === 'text/html' ? withHelp(body.slice(1), slug) : body.slice(1));
  }
}
