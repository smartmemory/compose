// Shared by the v21-proof specs: pictures, a fingerprint of the saved files, and a throwaway work record.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** A picture for a person to look at, only when SHOTS names a folder. */
export async function shot(page, name) {
  if (!process.env.SHOTS) return;
  mkdirSync(process.env.SHOTS, { recursive: true });
  await page.screenshot({ path: join(process.env.SHOTS, name + '.png') });
}

/** Every saved file with its hash. Reading Monitor keeps a cache of summaries, which is no record. */
export function saved(root, dir = root, out = {}) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    const name = relative(root, path);
    if (name === '.git' || name === '.compose/data/effort-summaries.json') continue;
    if (entry.isDirectory()) saved(root, path, out);
    else if (entry.isFile()) out[name] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return out;
}

/** The requests that are not plain reads. Asking for desktop access is how the page signs in. */
export function watchWrites(page) {
  const writes = [];
  page.on('request', r => {
    const path = new URL(r.url()).pathname;
    if (r.method() !== 'GET' && path !== '/api/desktop/access') writes.push(r.method() + ' ' + path);
  });
  return writes;
}

const iso = ago => new Date(Date.now() - ago).toISOString();
const put = (file, text) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text); };

/** Two open questions, one failed step with a second step waiting on it. Returns the files and a way to undo the settings. */
export function seedWork(sb) {
  const ops = join(sb.ws, 'ops'), claims = join(sb.work, 'claims'), flows = join(sb.work, 'flows');
  const queue = join(ops, 'coordination/owner-queue.jsonl'), run = join(flows, 'test-run.json');
  for (const dir of [claims, flows, join(ops, 'queues')]) mkdirSync(dir, { recursive: true });
  const now = Math.floor(Date.now() / 1000);
  const ask = (id, text, age) => JSON.stringify({ id, unit: 'TEST-EXPORT-1', status: 'open', by: 'test_agent', text, ts: now - age }) + '\n';
  put(queue, ask('test-date', 'QUESTION: Which cutoff date?', 8000) + ask('test-format', 'QUESTION: Which format should we ship?', 4000));
  put(join(ops, 'ledger.md'), '');
  put(join(ops, 'units/TEST-EXPORT-1/brief.md'), '# Export account balances\n');
  put(join(ops, 'units/TEST-CHECK-1/brief.md'), '# Review the export\n');
  put(join(ops, 'units/TEST-WAVE/wave.stratum.yaml'), JSON.stringify({ flows: { wave: { steps: [
    { id: 'export', do: 'BUILD unit=TEST-EXPORT-1' }, { id: 'review', do: 'BUILD unit=TEST-CHECK-1', after: ['export'] }] } } }));
  put(join(claims, 'TEST-WAVE.json'), JSON.stringify({ wave: 'TEST-WAVE', run_id: 'test-run', claims: {} }));
  put(run, JSON.stringify({ id: 'test-run', steps: {
    export: { status: 'failed', attempts: [{ attempt: 2, at: iso(100000) }] }, review: { status: 'pending' } } }));
  const settings = { COMPOSE_EFFORTS_OPS_ROOT: ops, COMPOSE_PROCESS_QUEUES_DIR: join(ops, 'queues'), COMPOSE_OWNER_QUEUE_FILE: queue,
    COMPOSE_DECISIONS_LEDGER: join(ops, 'ledger.md'), WAVE_CLAIMS_DIR: claims, STRATUM_STATE_ROOT: flows };
  const before = Object.fromEntries(Object.keys(settings).map(key => [key, process.env[key]]));
  Object.assign(process.env, settings);
  const restore = () => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; };
  return { ops, queue, run, claims, restore };
}
