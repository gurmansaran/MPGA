// Re-reads every archived gateway post (raw_posts) into the readings table.
// Run it after improving the parser in src/adapters/ecowitt.ts or changing the
// gateway allow list, then restart the server:  npm run rebuild

import { loadContent } from "../src/content.js";
import { rebuild } from "../src/sensors/ingest.js";
import { SensorStore } from "../src/sensors/store.js";

const content = loadContent();
const store = new SensorStore();
const counts = rebuild(store, { token: process.env.MPGA_GATEWAY_TOKEN || content.yard.gateway.token, allow: content.yard.gateway.allow });
store.close();
console.log(`Rebuilt ${store.file}:`, counts);
console.log("Restart the server to load the rebuilt readings.");
