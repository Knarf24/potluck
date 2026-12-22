// Pictures, sounds and short videos. They are too big for Redis, so they go to file
// storage (Vercel Blob) and the room only keeps their addresses.
import { randomBytes } from 'node:crypto';
import { del, list, put } from '@vercel/blob';
import { Oops } from './rooms.js';

export const MEDIA = {
  fileBytes: 4_000_000, // the host refuses requests over 4.5 MB
  roomBytes: 40_000_000,
  history: 3,
  // The free plan locks the storage for 30 days past 2,000 uploads a month or 1 GB. Stop before that.
  monthUploads: 1800,
  siteBytes: 900_000_000,
};

const at = (text, i = 0) => (b) => b.toString('latin1', i, i + text.length) === text;
const riff = (kind) => (b) => at('RIFF')(b) && at(kind, 8)(b);
const mp4 = at('ftyp', 4);
const KINDS = {
  png: ['image/png', at('\x89PNG')],
  jpg: ['image/jpeg', at('\xff\xd8\xff')],
  jpeg: ['image/jpeg', at('\xff\xd8\xff')],
  gif: ['image/gif', at('GIF8')],
  webp: ['image/webp', riff('WEBP')],
  avif: ['image/avif', mp4],
  mp3: ['audio/mpeg', (b) => at('ID3')(b) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)],
  wav: ['audio/wav', riff('WAVE')],
  ogg: ['audio/ogg', at('OggS')],
  m4a: ['audio/mp4', mp4],
  mp4: ['video/mp4', mp4],
  webm: ['video/webm', at('\x1a\x45\xdf\xa3')],
};
const ext = (path) => path.split('.').at(-1).toLowerCase();
export const isMedia = (path) => Object.hasOwn(KINDS, ext(path));
export const mediaType = (path) => KINDS[ext(path)]?.[0];

// The name says what a file is, and its first bytes have to agree.
export function checkMedia(path, bytes) {
  if (!isMedia(path)) throw new Oops(`Potluck can keep these files: ${Object.keys(KINDS).join(', ')}.`);
  if (!Buffer.isBuffer(bytes) || !bytes.length) throw new Oops('That file is empty.');
  if (bytes.length > MEDIA.fileBytes) throw new Oops(`That file is too big. The limit is ${MEDIA.fileBytes / 1e6} MB.`, 413);
  if (!KINDS[ext(path)][1](bytes)) throw new Oops(`${path} is not really a ${ext(path)} file.`);
}

// Addresses can't be guessed, so only people who were given one can open the file.
const nameFor = (roomId, path) => `rooms/${roomId}/${randomBytes(15).toString('base64url')}.${ext(path)}`;

export class BlobMedia {
  async put(roomId, path, bytes) {
    const out = await put(nameFor(roomId, path), bytes, { access: 'public', contentType: mediaType(path), cacheControlMaxAge: 365 * 86400 });
    return out.url;
  }
  async del(urls) { if (urls.length) await del(urls); }
  async *all() {
    let cursor;
    do {
      const page = await list({ prefix: 'rooms/', limit: 1000, cursor });
      yield page.blobs.map((b) => ({ url: b.url, room: b.pathname.split('/')[1], size: b.size }));
      cursor = page.hasMore ? page.cursor : null;
    } while (cursor);
  }
}

// For running on your own computer. The app hands these out under /media.
export class MemoryMedia {
  constructor() { this.m = new Map(); }
  async put(roomId, path, bytes) {
    const url = `/media/${nameFor(roomId, path)}`;
    this.m.set(url, { bytes, type: mediaType(path), room: roomId });
    return url;
  }
  async del(urls) { for (const u of urls) this.m.delete(u); }
  async *all() { yield [...this.m].map(([url, f]) => ({ url, room: f.room, size: f.bytes.length })); }
  get(url) { return this.m.get(url); }
}

export function mediaFromEnv(env = process.env) {
  if (env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN) return new BlobMedia();
  return env.VERCEL ? null : new MemoryMedia();
}

// Rooms disappear by themselves after 30 days, but their files don't. Once a day, delete
// the files of rooms that are gone, and note how much space the rest takes.
export async function cleanUp(store, media) {
  let kept = 0, gone = 0;
  for await (const files of media.all()) {
    if (!files.length) continue;
    const ids = [...new Set(files.map((f) => f.room))];
    const alive = await store.mget(...ids.map((id) => `rev:${id}`));
    const shown = await store.mget(...ids.map((id) => `pubof:${id}`)); // a public page outlives its room
    const dead = new Set(ids.filter((_, i) => alive[i] === null && shown[i] === null));
    const out = files.filter((f) => dead.has(f.room));
    await media.del(out.map((f) => f.url));
    gone += out.length;
    kept += files.reduce((n, f) => n + (dead.has(f.room) ? 0 : f.size), 0);
  }
  await store.set('media:bytes', kept, 90 * 86400);
  return { gone, kept };
}
