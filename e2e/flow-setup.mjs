/**
 * e2e/flow-setup.mjs — Playwright globalSetup for the cockpit flows (COMP-VERIFY-FLOW-1).
 * Builds the sandbox from scripts/flows/flow-env.mjs: a throwaway workspace seeded with one
 * builder-saved pipeline, this checkout's server and its cockpit (Vite, proxy pointed at that
 * server, never :4001/:4002). Hands the cockpit URL to the specs through FLOW_COCKPIT_URL and
 * returns the teardown. A setup failure exits 3 (`setup_exit_codes`), so Compose reports
 * FLOW_SETUP_ERROR instead of FLOW_FAILED.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';

import { makeSandbox, setupFail, startCockpit, startServer, stopAll } from '../scripts/flows/flow-env.mjs';

export const SEED_NAME = 'flow-seed';
export const SEED_STEP = 'draft-step';
const MARKER = '# saved by Compose pipeline builder'; // server/stratum-spec-routes.js MARKER

export default async function setup(config) {
  await browserCanStart(config);
  try { return await build(); } catch (error) { return setupFail(error.message); }
}

/**
 * COMP-SETUP-PREFLIGHT-1 fix round 1 (F-2): launch and close the configured browser
 * once, before any sandbox is built. A missing browser (fresh machine, CI, a cleared
 * ms-playwright cache) otherwise fails inside the spec with exit 1, the same as a real
 * product failure, and is reported FLOW_FAILED. Here it exits 3: FLOW_SETUP_ERROR.
 */
async function browserCanStart(config) {
  const use = config?.projects?.[0]?.use ?? {};
  const channel = use.channel ?? 'chromium';
  let chromium;
  try {
    ({ chromium } = await import('@playwright/test'));
  } catch (error) {
    return setupFail(`@playwright/test cannot be loaded: ${error.message.split('\n')[0]}`);
  }
  try {
    const browser = await chromium.launch({ channel, headless: use.headless ?? true });
    await browser.close();
  } catch (error) {
    const first = error.message.split('\n').map((l) => l.trim()).find(Boolean);
    return setupFail(`the Playwright browser (${channel}) cannot start: ${first}; install it with \`npx playwright install ${channel}\``);
  }
  return true;
}

// The engine reads set values as expressions, so literal text needs quotes.
export function seedBuilder(sb) {
  // One `set` step the engine accepts; its id is what the flow renames.
  const seed = {
    version: 1,
    contracts: { Result: { summary: 'string' } },
    flows: {
      entry: 'main',
      main: { input: {}, output: { from: `\${${SEED_STEP}.output}`, contract: 'Result' }, steps: [{ id: SEED_STEP, set: { summary: '"yes"' }, out: 'Result' }] },
    },
  };
  writeFileSync(path.join(sb.ws, 'pipelines', `${SEED_NAME}.stratum.yaml`), `${MARKER}\n${YAML.stringify(seed)}`);
}

async function build() {
  const sb = makeSandbox('cockpit');
  const taken = new Set();
  let server = null;
  let cockpit = null;
  const teardown = async () => { await stopAll(cockpit?.child, server?.child); sb.remove(); };
  process.on('exit', () => { stopAll(cockpit?.child, server?.child); sb.remove(); });
  seedBuilder(sb);
  // Distinct names and keys catch compact cards that substitute internal IDs.
  const products = [
    { id: 'client', name: 'Client' },
    { id: 'engine', name: 'Engine' },
    { id: 'workspace', name: 'Workspace planning and delivery across multiple independent repositories' },
  ].map(product => ({ ...product, root: product.id }));
  writeFileSync(path.join(sb.ws, '.compose', 'roadmap-portfolio.json'), JSON.stringify({ version: 1, products }));
  for (const { id } of products) {
    const dir = path.join(sb.ws, id, 'docs/features/FLOW-1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'feature.json'), JSON.stringify({
      code: 'FLOW-1', description: id + ' upgrade', level: 'feature', status: 'PLANNED',
      links: id === 'engine' ? [] : [
        { kind: 'depends_on', to_project: id === 'client' ? 'engine' : 'client', to_code: 'FLOW-1' },
      ],
    }));
  }
  server = await startServer(sb, taken);
  cockpit = await startCockpit(sb, server, taken);
  process.env.FLOW_COCKPIT_URL = cockpit.base;
  process.env.FLOW_TEST_WORKSPACE = sb.ws;
  return teardown;
}
