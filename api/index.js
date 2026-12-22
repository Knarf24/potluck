import { createApp } from '../lib/app.js';
import { storeFromEnv } from '../lib/store.js';
import { mediaFromEnv } from '../lib/media.js';

export default createApp(storeFromEnv(), mediaFromEnv());
