// Where rooms are kept. Redis (Upstash REST) in production, memory for local use and tests.

import { EventEmitter } from 'node:events';

const CAS = `
if (redis.call('GET', KEYS[1]) or '0') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[4])
redis.call('SET', KEYS[2], ARGV[3], 'EX', ARGV[4])
return 1`;

// Deletes a value only if it still starts with the given text.
const DELIF = `if string.sub(redis.call('GET', KEYS[1]) or '', 1, #ARGV[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

export class RedisStore {
  constructor(url, token) {
    this.url = url.replace(/\/$/, '');
    this.token = token;
  }
  async cmd(...args) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args.map(String)),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || out.error) throw new Error(`Storage error: ${out.error || res.status}`);
    return out.result;
  }
  get(k) { return this.cmd('GET', k); }
  mget(...ks) { return this.cmd('MGET', ...ks); }
  set(k, v, ttl) { return this.cmd('SET', k, v, 'EX', ttl); }
  getdel(k) { return this.cmd('GETDEL', k); }
  del(k) { return this.cmd('DEL', k); }
  expire(k, ttl) { return this.cmd('EXPIRE', k, ttl); }
  async append(k, v, ttl) { await this.cmd('APPEND', k, v); await this.expire(k, ttl); }
  async count(k, ttl) {
    const n = await this.cmd('INCR', k);
    if (n === 1) await this.expire(k, ttl);
    return n;
  }
  async add(k, n, ttl) { const v = await this.cmd('INCRBY', k, n); await this.expire(k, ttl); return v; }
  async hset(k, f, v, ttl) { await this.cmd('HSET', k, f, v); await this.expire(k, ttl); }
  hget(k, f) { return this.cmd('HGET', k, f); }
  hdel(k, ...fs) { return this.cmd('HDEL', k, ...fs); }
  // Save the room only if nobody else saved it since we read it.
  async cas(revKey, key, oldRev, newRev, value, ttl) {
    return (await this.cmd('EVAL', CAS, 2, revKey, key, oldRev, newRev, value, ttl)) === 1;
  }
  async delif(k, start) { return (await this.cmd('EVAL', DELIF, 1, k, start)) === 1; }
  publish(channel, text) { return this.cmd('PUBLISH', channel, text); }

  // Upstash sends messages as lines like "data: message,<channel>,<text>".
  // Resolves to a stop function once Redis confirms. onend runs if the connection drops.
  async subscribe(channel, onmessage, onend) {
    const ctl = new AbortController();
    const slow = setTimeout(() => ctl.abort(), 6000);
    const res = await fetch(`${this.url}/subscribe/${channel}`, {
      headers: { authorization: `Bearer ${this.token}`, accept: 'text/event-stream' }, signal: ctl.signal,
    });
    if (!res.ok || !res.body) { clearTimeout(slow); ctl.abort(); throw new Error(`Storage error: subscribe ${res.status}`); }
    return new Promise((ok, no) => {
      let ready = false;
      (async () => {
        let rest = '';
        for await (const part of res.body.pipeThrough(new TextDecoderStream())) {
          const lines = (rest + part).split('\n');
          rest = lines.pop();
          for (const line of lines) {
            const [, kind, text] = /^data: ?(\w+),[^,]*,(.*?)\r?$/.exec(line) || [];
            if (kind === 'subscribe' && !ready) { ready = true; clearTimeout(slow); ok(() => ctl.abort()); }
            if (kind === 'message') onmessage(text);
          }
        }
      })().catch(() => {}).finally(() => {
        clearTimeout(slow);
        if (ready) onend(); else no(new Error('Storage error: subscribe ended'));
      });
    });
  }
}

export class MemoryStore {
  constructor() { this.m = new Map(); this.bus = new EventEmitter().setMaxListeners(0); }
  #live(k) {
    const e = this.m.get(k);
    if (e && e.until < Date.now()) { this.m.delete(k); return undefined; }
    return e;
  }
  async get(k) { return this.#live(k)?.v ?? null; }
  async mget(...ks) { return Promise.all(ks.map((k) => this.get(k))); }
  async set(k, v, ttl) { this.m.set(k, { v: String(v), until: Date.now() + ttl * 1000 }); }
  async getdel(k) { const v = await this.get(k); this.m.delete(k); return v; }
  async del(k) { this.m.delete(k); }
  async expire(k, ttl) { const e = this.#live(k); if (e) e.until = Date.now() + ttl * 1000; }
  async append(k, v, ttl) { await this.set(k, ((await this.get(k)) || '') + v, ttl); }
  async count(k, ttl) {
    const e = this.#live(k);
    if (e) { e.v = String(Number(e.v) + 1); return Number(e.v); }
    await this.set(k, 1, ttl);
    return 1;
  }
  async add(k, n, ttl) { const v = Number(await this.get(k)) + n; await this.set(k, v, ttl); return v; }
  async hset(k, f, v, ttl) {
    const h = this.#live(k)?.v || new Map();
    h.set(f, v);
    this.m.set(k, { v: h, until: Date.now() + ttl * 1000 });
  }
  async hget(k, f) { return this.#live(k)?.v.get(f) ?? null; }
  async hdel(k, ...fs) { for (const f of fs) this.#live(k)?.v.delete(f); }
  async delif(k, start) { const hit = Boolean((await this.get(k))?.startsWith(start)); if (hit) this.m.delete(k); return hit; }
  async publish(channel, text) { this.bus.emit(channel, text); }
  async subscribe(channel, onmessage) { this.bus.on(channel, onmessage); return () => this.bus.off(channel, onmessage); }
  async cas(revKey, key, oldRev, newRev, value, ttl) {
    if (((this.#live(revKey)?.v) ?? '0') !== String(oldRev)) return false;
    this.set(revKey, newRev, ttl);
    this.set(key, value, ttl);
    return true;
  }
}

export function storeFromEnv(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return new RedisStore(url, token);
  if (env.VERCEL) return null; // memory would lose rooms between requests there
  return new MemoryStore();
}
