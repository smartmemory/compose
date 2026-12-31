/**
 * A limiter for tests: made-up-limiter.mjs <folder> <slots> -- <command>. It waits for one of <slots> folders, runs the command in a
 * group of its own while it holds that folder, and says which one in DEMO_SLOT. The slot of a holder that is gone is free again.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [folder, slots, , program, ...args] = process.argv.slice(2);
const note = text => appendFileSync(join(folder, 'log'), text + '\n');
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

function takeOne() {
  for (let i = 1; i <= Number(slots); i += 1) {
    const place = join(folder, 'slot-' + i);
    try { mkdirSync(place); writeFileSync(join(place, 'holder'), String(process.pid)); return i; } catch { /* taken */ }
    try { if (!alive(Number(readFileSync(join(place, 'holder'), 'utf8')))) rmSync(place, { recursive: true, force: true }); } catch { /* just taken or just free */ }
  }
  return null;
}

let slot = takeOne();
if (!slot) { note('waits ' + process.pid); process.stderr.write('made-up limiter: still waiting\n'); }
while (!slot) { await new Promise(done => setTimeout(done, 50)); slot = takeOne(); }
note('takes ' + slot);
const child = spawn(program, args, { stdio: 'inherit', detached: true, env: { ...process.env, DEMO_SLOT: String(slot) } });
const give = code => { rmSync(join(folder, 'slot-' + slot), { recursive: true, force: true }); note('gives ' + slot); process.exit(code); };
process.on('SIGTERM', () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* ended */ } give(143); });
child.on('exit', code => give(code ?? 1));
