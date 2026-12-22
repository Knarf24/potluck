// Small helpers shared by the room's scripts.
export const $ = (id) => document.getElementById(id);

// Text always goes in as text, never as HTML, because other people and AIs write it.
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}

let timer;
export function toast(msg) {
  $('toast').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => { $('toast').hidden = true; }, 4000);
}

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast('Your browser blocked copying. Select the text and copy it yourself.'); }
}

export function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(t).toLocaleDateString();
}

const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
const crc = (b) => { let c = ~0; for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };

// A plain, uncompressed .zip of the project.
export function zip(files) {
  const enc = new TextEncoder(), body = [], index = [];
  let at = 0, indexSize = 0;
  for (const [path, content] of files) {
    const name = enc.encode(path), data = typeof content === 'string' ? enc.encode(content) : content, sum = crc(data);
    const head = (central) => {
      const v = new DataView(new ArrayBuffer(central ? 46 : 30));
      let o = 0;
      const u2 = (x) => { v.setUint16(o, x, true); o += 2; }, u4 = (x) => { v.setUint32(o, x, true); o += 4; };
      u4(central ? 0x02014b50 : 0x04034b50);
      if (central) u2(20);
      u2(20); u2(0x0800); u2(0); u2(0); u2(0x21);
      u4(sum); u4(data.length); u4(data.length); u2(name.length); u2(0);
      if (central) { u2(0); u2(0); u2(0); u4(0); u4(at); }
      return new Uint8Array(v.buffer);
    };
    index.push(head(true), name);
    indexSize += 46 + name.length;
    body.push(head(false), name, data);
    at += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, indexSize, true); end.setUint32(16, at, true);
  return new Blob([...body, ...index, end.buffer], { type: 'application/zip' });
}
