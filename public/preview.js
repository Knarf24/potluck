// Turns the project's files into one page for the preview frame. The frame is
// sandboxed: the page's scripts run, but they cannot reach the room or its keys.
const HELP = `(() => {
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

// read(path) gives a file's text, or null if the project has no such file.
export async function buildPage(path, read) {
  const doc = new DOMParser().parseFromString((await read(path)) ?? '', 'text/html');
  for (const el of doc.querySelectorAll('link[rel~=stylesheet][href]')) {
    const css = await read(resolve(path, el.getAttribute('href')));
    if (css === null) continue;
    const s = doc.createElement('style');
    if (el.media) s.media = el.media;
    s.textContent = css.replace(/<\/style/gi, '<\\/style');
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
  for (const el of doc.querySelectorAll('img[src]')) {
    const p = resolve(path, el.getAttribute('src'));
    if (!p?.toLowerCase().endsWith('.svg')) continue;
    const svg = await read(p);
    if (svg !== null) el.setAttribute('src', `data:image/svg+xml,${encodeURIComponent(svg)}`);
  }
  const help = doc.createElement('script');
  help.textContent = HELP;
  doc.head.prepend(help);
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}
