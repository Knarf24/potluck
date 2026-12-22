import { createApp } from '../lib/app.js';
import { storeFromEnv } from '../lib/store.js';

export default createApp(storeFromEnv());
