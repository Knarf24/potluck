// Turns the project's files into one page for the preview frame. The frame is
// sandboxed: the page's scripts run, but they cannot reach the room or its keys.
// The frame has no address of its own, so names like "jump.mp3" that a script uses while
// it runs are looked up in the list of files (F) and swapped for where the file really is.
const HELP = `(() => {
  const F = __FILES__, HERE = __HERE__;
  const real = to => {
    if (typeof to !== 'string' && !(to instanceof URL)) return to;
    to = String(to);
    if (!to || /^([a-z]+:|\\/\\/|#)/i.test(to)) return to;
    const parts = to.startsWith('/') ? [] : HERE.split('/').slice(0, -1);
    for (const s of to.split(/[?#]/)[0].split('/')) { if (s === '..') parts.pop(); else if (s && s !== '.') { try { parts.push(decodeURIComponent(s)); } catch { return to; } } }
    const p = parts.join('/');
    return Object.hasOwn(F, p) ? F[p] : to;
  };
  const css = v => typeof v === 'string' ? v.replace(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/gi, (all, q, to) => { const r = real(to.trim()); return r === to.trim() ? all : 'url("' + r + '")'; }) : v;
  const wrapSet = (proto, name, fix) => { const d = proto && Object.getOwnPropertyDescriptor(proto, name); if (d && d.set) Object.defineProperty(proto, name, { ...d, set(v) { d.set.call(this, fix(v)); } }); };
  for (const [c, n] of [['HTMLImageElement', 'src'], ['HTMLMediaElement', 'src'], ['HTMLSourceElement', 'src'], ['HTMLVideoElement', 'poster']]) wrapSet(window[c] && window[c].prototype, n, real);
  const setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (n, v) { const k = String(n).toLowerCase(); return setAttr.call(this, n, (k === 'src' && /^(IMG|AUDIO|VIDEO|SOURCE)$/.test(this.tagName)) || k === 'poster' ? real(v) : v); };
  window.Audio = new Proxy(window.Audio, { construct: (T, a) => new T(...a.map(real)) });
  const get = window.fetch;
  window.fetch = (to, o) => get(to instanceof Request ? to : real(to), o);
  const opened = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, to, ...r) { return opened.call(this, m, real(to), ...r); };
  // HTML and styles that a script writes into the page are fixed as they appear.
  const fix = (el, k) => {
    const v = el.getAttribute(k);
    if (!v || (k === 'style' && !v.includes('url('))) return;
    const r = k === 'style' ? css(v) : real(v);
    if (r !== v) setAttr.call(el, k, r);
  };
  new MutationObserver(all => {
    for (const m of all) {
      if (m.type === 'attributes') { fix(m.target, 'style'); continue; }
      for (const n of m.addedNodes) if (n.nodeType === 1) for (const el of [n, ...n.querySelectorAll('[src],[poster],[style]')]) {
        fix(el, 'style');
        if (/^(IMG|AUDIO|VIDEO|SOURCE)$/.test(el.tagName)) { fix(el, 'src'); fix(el, 'poster'); }
      }
    }
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  const box = () => { const m = new Map(); return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null, setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: k => { m.delete(String(k)); }, clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  for (const n of ['localStorage', 'sessionStorage']) Object.defineProperty(window, n, { value: box() });
  addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
    const to = a.getAttribute('href');
    if (to.startsWith('#')) { e.preventDefault(); const t = to.length > 1 && document.getElementById(decodeURIComponent(to.slice(1))); if (t) t.scrollIntoView({ behavior: 'smooth' }); return; }
    if (!/^[a-z]+:|^\\/\\//i.test(to)) { e.preventDefault(); parent.postMessage({ potluckOpen: to }, '*'); }
  });
})()`;

export function resolve(from, to) {
  if (!to || /^([a-z]+:|\/\/|#)/i.test(to)) return null;
  const parts = to.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const s of to.split(/[?#]/)[0].split('/')) {
    if (s === '..') parts.pop();
    else if (s && s !== '.') { try { parts.push(decodeURIComponent(s)); } catch { return null; } }
  }
  return parts.join('/');
}

const DATA = { svg: 'image/svg+xml', json: 'application/json', csv: 'text/csv', txt: 'text/plain' };

// read(path) gives a file's text, or null if the project has no such file.
// files lists every file: { path: its web address, or null for a text file }.
export async function buildPage(path, read, files = {}) {
  const real = {};
  await Promise.all(Object.entries(files).map(async ([p, url]) => {
    const type = DATA[p.split('.').at(-1).toLowerCase()];
    if (url) real[p] = url;
    else if (type) real[p] = `data:${type},${encodeURIComponent((await read(p)) ?? '').replace(/'/g, '%27')}`;
  }));
  const swap = (from, to) => { const p = resolve(from, to); return p && Object.hasOwn(real, p) ? real[p] : null; };
  const css = (text, from) => text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (all, q, to) => { const r = swap(from, to.trim()); return r ? `url("${r}")` : all; });
  const doc = new DOMParser().parseFromString((await read(path)) ?? '', 'text/html');
  for (const el of doc.querySelectorAll('link[rel~=stylesheet][href]')) {
    const from = resolve(path, el.getAttribute('href'));
    const text = await read(from);
    if (text === null) continue;
    const s = doc.createElement('style');
    if (el.media) s.media = el.media;
    s.dataset.done = '';
    s.textContent = css(text, from).replace(/<\/style/gi, '<\\/style');
    el.replaceWith(s);
  }
  for (const el of doc.querySelectorAll('script[src]')) {
    const js = await read(resolve(path, el.getAttribute('src')));
    if (js === null) continue;
    // Inline scripts ignore "defer", so a script from the head moves to the end of the page.
    const late = el.defer || el.type === 'module';
    el.removeAttribute('src');
    el.textContent = js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
    if (late) doc.body.append(el);
  }
  for (const [name, which] of [['src', 'img, audio, video, source, input[type=image]'], ['poster', 'video'], ['href', 'link[rel~=icon], image']]) {
    for (const el of doc.querySelectorAll(which)) {
      const r = swap(path, el.getAttribute(name));
      if (r) el.setAttribute(name, r);
    }
  }
  for (const el of doc.querySelectorAll('[srcset]')) {
    el.setAttribute('srcset', el.getAttribute('srcset').split(/,\s+/).map((s) => { const [to, ...size] = s.trim().split(/\s+/); return [(swap(path, to) || to).replace(/,/g, '%2C'), ...size].join(' '); }).join(', '));
  }
  for (const el of doc.querySelectorAll('style:not([data-done])')) el.textContent = css(el.textContent, path);
  for (const el of doc.querySelectorAll('[style]')) el.setAttribute('style', css(el.getAttribute('style'), path));
  const help = doc.createElement('script');
  const list = (v) => JSON.stringify(v).replace(/</g, '\\u003c');
  help.textContent = HELP.replace('__FILES__', () => list(real)).replace('__HERE__', () => list(path));
  doc.head.prepend(help);
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}
