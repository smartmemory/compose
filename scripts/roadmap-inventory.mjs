// Usage: node scripts/roadmap-inventory.mjs WORKSPACE MANIFEST > private-inventory.json
import { readFileSync } from 'node:fs';
import { inventory } from '../lib/roadmap-inventory.js';
const [, , root, config] = process.argv;
if (!root || !config || process.argv.length !== 4) throw new Error('Expected WORKSPACE MANIFEST');
const result = inventory(root, JSON.parse(readFileSync(config, 'utf8')));
console.log(JSON.stringify(result, null, 2));
if (result.faults.length) process.exitCode = 1;
