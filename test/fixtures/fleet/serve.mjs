// COMP-COCKPIT-12 UI-test server: the real /api/fleet route (and the real Cadence handler on the sibling's
// fixture roots, when the sibling exists) in its own Node process, on a loopback ephemeral port.
// Readers come from the COMPOSE_FLEET_* env overrides. FLEET_FIXTURE_NO_CADENCE=1 skips the Cadence mount.
// Every program and record path must be named and lie inside FLEET_FIXTURE_ROOT, a folder the test made (HOME included);
// otherwise this exits with the reason. Nothing falls back to this computer's own records.
// Prints `PORT <n>` once listening; exits when stdin closes (the test ends).
import express from 'express';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { requireSandboxPaths } from '../../helpers/record-sandbox.js';

const SANDBOXED = [
  'HOME', 'COMPOSE_TARGET', 'COMPOSE_FLEET_SM_STATUS', 'COMPOSE_FLEET_STRATUM_BIN',
  'COMPOSE_FLEET_CADENCE_SHADOW', 'COMPOSE_FLEET_CADENCE_SNAPSHOT', 'COMPOSE_FLEET_OWNER_QUEUE',
  'COMPOSE_FLEET_DETACHED_DIR', 'COMPOSE_FLEET_JOBS_DIR', 'COMPOSE_FLEET_WORKTREES_DIR',
];
const root = process.env.FLEET_FIXTURE_ROOT;
try { requireSandboxPaths(process.env, root, SANDBOXED); } catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}
// Imported after the check: server modules resolve their project and home folders as they load.
const { attachFleetRoutes } = await import('../../../server/fleet-routes.js');
const { attachCadenceUiRoutes } = await import('../../../server/cadence-ui-routes.js');
const { resolveCadenceUiDir } = await import('../../../lib/cadence-ui-link.js');

const app = express();
const uiDir = resolveCadenceUiDir(); // Cadence's code; its records are copied, and its settings folder is one of ours
if (uiDir && process.env.FLEET_FIXTURE_NO_CADENCE !== '1') {
  const fx = join(root, 'cadence');
  cpSync(join(uiDir, 'tests', 'fixtures'), fx, { recursive: true });
  const engineRoot = join(fx, 'settings');
  mkdirSync(engineRoot, { recursive: true });
  writeFileSync(join(engineRoot, 'config.example.json'), '{}');
  await attachCadenceUiRoutes(app, {
    source: { handler: join(uiDir, 'server', 'handler.mjs'), engine: null, root: engineRoot },
    opsRoot: join(fx, 'ops'), stateDir: join(fx, 'state'), scriptsDir: join(root, 'no-scripts'), run: async () => '{}',
  });
}
// No owner queue file: the owner rows come from the made-up sm_status panel.
attachFleetRoutes(app, { ownerQueueFile: null, warn: () => {}, info: () => {} });
const server = app.listen(0, '127.0.0.1', () => process.stdout.write(`PORT ${server.address().port} CADENCE ${uiDir ? 1 : 0}\n`));
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
