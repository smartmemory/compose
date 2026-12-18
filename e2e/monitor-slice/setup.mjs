/** Playwright globalSetup: seed server plus this checkout's cockpit (Vite) proxied to it. Test-range ports only,
 * each registered with port_check.py while the run lasts and released at teardown. */
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import { makeSandbox, pickPort, startCockpit } from '../../scripts/flows/flow-env.mjs';
import { startSeedServer } from './seed-server.mjs';

const APP = 'compose-monitor-slice-e0';
const checker = path.join(homedir(), '.claude', 'scripts', 'port_check.py');
const pc = (...args) => spawnSync('python3', [checker, ...args], { encoding: 'utf8' });

export default async function setup() {
  const sb = makeSandbox('monitor-slice');
  const taken = new Set();
  const seedPort = await pickPort(taken);
  pc(String(seedPort), '--reserve-test', APP);
  const seed = await startSeedServer(seedPort);
  const cockpit = await startCockpit(sb, seed, taken);
  pc(String(cockpit.port), '--adopt', APP, '--pid', String(cockpit.child.pid));
  process.env.MONITOR_COCKPIT_URL = cockpit.base;
  process.env.MONITOR_SEED_URL = seed.base;
  let done = false;
  const stop = async () => {
    if (done) return;
    done = true;
    cockpit.child.kill('SIGTERM');
    await seed.close().catch(() => {});
    for (const p of [seedPort, cockpit.port]) pc('--release', String(p), '--app', APP);
    sb.remove();
  };
  process.on('exit', () => { if (!done) { cockpit.child.kill('SIGTERM'); sb.remove(); } });
  return stop;
}
