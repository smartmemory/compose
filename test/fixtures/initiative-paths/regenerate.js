/** Write the expected*.json files from the ops reader in <ops checkout>, run on a copy of the world. */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildWorld, incompleteWorld, leveledWorld, readWorld } from './build-world.js';

const HERE = import.meta.dirname;
const ops = process.argv[2];
if (!ops) { console.error('Usage: node regenerate.js <ops checkout>'); process.exit(2); }

for (const [name, world] of [['expected.json', readWorld()], ['expected-incomplete.json', incompleteWorld()], ['expected-levels.json', leveledWorld()]]) {
  const home = mkdtempSync(join(HERE, '.tmp-'));
  try {
    const { env } = buildWorld(home, world);
    mkdirSync(join(home, 'ops/claude'), { recursive: true });
    cpSync(join(ops, 'claude/scripts'), join(home, 'ops/claude/scripts'), { recursive: true, filter: (p) => !p.includes('__pycache__') });
    const out = execFileSync('python3', ['ops/claude/scripts/initiative_graph.py', 'print', '--json'], { cwd: home, env, encoding: 'utf8', maxBuffer: 1 << 26 });
    writeFileSync(join(HERE, name), out);
    console.log('wrote ' + name);
  } finally { rmSync(home, { recursive: true, force: true }); }
}
