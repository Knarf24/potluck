// The two kinds of storage the tests run against. Redis only if it is installed.
import { spawn, spawnSync } from 'node:child_process';
import { MemoryStore, RedisStore } from '../lib/store.js';
import { restShim } from './shim.js';

export const stores = { memory: async () => ({ store: new MemoryStore(), stop() {} }) };
if (spawnSync('redis-server', ['--version']).status === 0) {
  stores.redis = async () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const proc = spawn('redis-server', ['--port', port, '--save', '', '--appendonly', 'no'], { stdio: ['ignore', 'pipe', 'ignore'] });
    await new Promise((ok) => proc.stdout.on('data', (d) => String(d).includes('Ready to accept') && ok()));
    const shim = await restShim(port);
    return { shim, store: new RedisStore(`http://127.0.0.1:${shim.address().port}`, 'x'), stop() { shim.closeAllConnections(); shim.close(); proc.kill(); } };
  };
}
