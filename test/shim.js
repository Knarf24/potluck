// A tiny stand-in for the Upstash REST address, backed by a real local redis-server.
import { createServer } from 'node:http';
import { connect } from 'node:net';

function parse(buf, i = 0) {
  const end = buf.indexOf('\r\n', i);
  if (end < 0) return null;
  const kind = String.fromCharCode(buf[i]);
  const head = buf.toString('utf8', i + 1, end);
  const next = end + 2;
  if (kind === '+') return [head, next];
  if (kind === '-') return [new Error(head), next];
  if (kind === ':') return [Number(head), next];
  if (kind === '$') {
    const n = Number(head);
    if (n < 0) return [null, next];
    return buf.length < next + n + 2 ? null : [buf.toString('utf8', next, next + n), next + n + 2];
  }
  const out = [];
  let at = next;
  for (let k = 0; k < Number(head); k++) {
    const r = parse(buf, at);
    if (!r) return null;
    out.push(r[0]);
    at = r[1];
  }
  return [out, at];
}

function run(port, args) {
  return new Promise((ok, no) => {
    const c = connect(port, '127.0.0.1');
    let buf = Buffer.alloc(0);
    c.on('error', no);
    c.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const r = parse(buf);
      if (r) { c.end(); ok(r[0]); }
    });
    c.write(`*${args.length}\r\n` + args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join(''));
  });
}

export function restShim(redisPort) {
  const s = createServer(async (req, res) => {
    const channel = /^\/subscribe\/(.+)$/.exec(req.url)?.[1];
    if (channel) {
      s.commands++;
      const c = connect(redisPort, '127.0.0.1');
      let buf = Buffer.alloc(0);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      c.on('error', () => res.end()).on('close', () => res.end());
      c.on('data', (d) => {
        buf = Buffer.concat([buf, d]);
        for (let r; buf.length && (r = parse(buf));) { buf = buf.subarray(r[1]); res.write(`data: ${r[0].join(',')}\n\n`); }
      });
      c.write(`*2\r\n$9\r\nSUBSCRIBE\r\n$${channel.length}\r\n${channel}\r\n`);
      res.on('close', () => c.destroy());
      s.streams.add(c);
      return;
    }
    s.commands++;
    let raw = '';
    for await (const c of req.setEncoding('utf8')) raw += c;
    const out = await run(redisPort, JSON.parse(raw));
    res.writeHead(out instanceof Error ? 400 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(out instanceof Error ? { error: out.message } : { result: out }));
  });
  s.commands = 0;
  s.streams = new Set();
  return new Promise((ok) => s.listen(0, () => ok(s)));
}
