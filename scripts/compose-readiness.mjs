// COMP-ROOM-ACCEPTANCE. Check the two existing inventories in both directions.
// Source presence is distinct from an observed user journey or a release check.
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const folder = resolve(root, 'docs/features/COMP-ROOM-ACCEPTANCE');
const read = (name) => readFileSync(resolve(folder, name), 'utf8');
function rows(doc) {
  return doc
    .split('\n')
    .filter((line) => line.startsWith('| '))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim()),
    );
}
function index(list, count, name) {
  const result = new Map();
  for (const row of list) {
    if (result.has(row[0])) throw Error('Duplicate ' + name + ' ' + row[0]);
    result.set(row[0], row);
  }
  if (result.size !== count) throw Error('Expected ' + count + ' ' + name + ' rows, found ' + result.size);
  return result;
}
const ids = (value) => value.split(',').map((s) => s.trim());
const flowCount = 128;
const task = ([id]) => /^\d{3}$/.test(id);
export function inventory(flows = read('flows.md'), audit = read('wave-audit.md')) {
  const tasks = index(rows(flows).filter(task), flowCount, 'flow');
  const table = rows(audit);
  const paths = index(table.filter(task), flowCount, 'path');
  const contracts = index(
    table.filter((row) => row.length === 8 && ['new', 'existing', 'changed'].includes(row[3])),
    187,
    'contract',
  );
  const live = [],
    owners = {},
    missing = [];
  for (let i = 1; i <= flowCount; i++) {
    const id = String(i).padStart(3, '0');
    const flow = tasks.get(id),
      route = paths.get(id);
    if (!flow || !route || flow[1] !== route[1]) throw Error('Flow mismatch ' + id);
    if ((flow[4] === 'Live check') !== (route[2] === 'live *')) throw Error('Live check mismatch ' + id);
    if (flow[4] === 'Live check') live.push(id);
    const plan = flow[3].match(/\(([^)#]+)/)?.[1];
    const source = route[4].match(/\x60([^:\x60]+):\d+\x60/)?.[1];
    if (!plan || !existsSync(resolve(folder, plan))) missing.push('plan ' + id);
    if (!source || !existsSync(resolve(root, source))) missing.push('source ' + id);
    if (route[5] !== 'Local')
      for (const key of ids(route[5]))
        if (!contracts.has(key) || !ids(contracts.get(key)[5]).includes(id))
          throw Error('Unmatched flow ' + id + ' → ' + key);
  }
  for (const [key, row] of contracts) {
    owners[row[2]] = (owners[row[2]] ?? 0) + 1;
    for (const id of ids(row[5]))
      if (!paths.has(id) || !ids(paths.get(id)[5]).includes(key)) throw Error('Unmatched contract ' + key + ' → ' + id);
  }
  if (missing.length) throw Error('Missing ' + missing.join(', '));
  return { tasks, paths, contracts, live, owners };
}
export function checklist(doc, register) {
  const lines = doc.split('\n').filter((s) => /^- \[[ x]\] (phase|flow|contract) /.test(s));
  const entries = new Map();
  for (const line of lines) {
    const [, mark, kind, id, evidence] = line.match(/^- \[([ x])\] (phase|flow|contract) (\S+) *(.*)$/) ?? [];
    const key = kind + ' ' + id;
    if (!id || entries.has(key)) throw Error('Invalid or repeated checkpoint ' + line);
    if (mark === 'x') {
      const link = evidence.match(/ · \[evidence\]\(([^)#]+)(?:#[^)]+)?\)$/)?.[1];
      if (!link || !existsSync(resolve(folder, link))) throw Error('Missing evidence for ' + key);
    }
    entries.set(key, mark === 'x');
  }
  const counts = {};
  for (const [kind, items] of [
    ['phase', new Map(Array.from({ length: 8 }, (_, i) => [String(i + 1), true]))],
    ['flow', register.tasks],
    ['contract', register.contracts],
  ]) {
    let verified = 0;
    for (const id of items.keys()) {
      const key = kind + ' ' + id;
      if (!entries.has(key)) throw Error('Missing checkpoint ' + key);
      if (entries.get(key)) verified++;
      entries.delete(key);
    }
    counts[kind] = { total: items.size, verified, open: items.size - verified };
  }
  if (entries.size) throw Error('Unknown checkpoint ' + entries.keys().next().value);
  return counts;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const register = inventory();
  const counts = checklist(read('readiness.md'), register);
  console.log(JSON.stringify({ ...counts, owners: register.owners, connected: register.live }, null, 2));
  if (process.argv.includes('--require-complete') && Object.values(counts).some((c) => c.open)) process.exitCode = 1;
}
