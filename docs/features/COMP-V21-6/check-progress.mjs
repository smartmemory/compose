// Run on the candidate checkout. This check neither writes progress nor certifies shipment.
import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { capture } from '../../../lib/roadmap-reader/snapshot.js';
import { roadmapGroups } from '../../../src/overview/monitor/releaseReading.js';
import { statusWord } from '../../../src/lib/statusWord.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (...files) => readFileSync(join(root, ...files), 'utf8');
const folder = 'docs/features';
const expected = readdirSync(join(root, folder)).filter(name => name.startsWith('COMP-V21-')).sort();
const guide = read(folder, 'COMP-ROOM-ACCEPTANCE/v2.1.md').split('## Release sequence')[1]?.split('\n## ')[0];
const links = Array.from(guide?.matchAll(/\[(COMP-V21-[A-Z0-9-]+) · [^\]]+\]\(\.\.\/\1\/plan\.md\)/g) ?? []);
assert.deepEqual(links.map(m => m[1]).sort(), expected, 'Reconcile the V2.1 sequence with its records');

const { data } = capture(root, { readOnly: true });
const groups = roadmapGroups(data).filter(group => group.version.key === '2.1.x');
assert.equal(groups.length, 1, 'Expected one Compose 2.1 release target');
const [{ rows }] = groups;
assert.deepEqual(rows.map(r => r.id).sort(), expected, 'Review missing or additional release targets in Monitor');
const table = read('ROADMAP.md').split('\n').filter(line => line.startsWith('|')).map(line => line.split('|').map(cell => cell.trim()));
const totals = new Map();
for (const { id, word } of rows) {
  const { code, status } = JSON.parse(read(folder, id, 'feature.json'));
  assert.equal(code, id);
  const matches = table.filter(row => row[2] === id);
  assert.deepEqual(matches.map(row => row.at(-2)), [status], id + ' roadmap row');
  const header = read(folder, id, 'plan.md').split('\n## ')[0].match(/^\*\*([A-Z_]+)\*\* · /m);
  if (header) assert.equal(header[1], status, id + ' plan');
  assert.equal(word, statusWord(status), id + ' Monitor label needs review');
  totals.set(status, (totals.get(status) ?? 0) + 1);
}
console.log(JSON.stringify({ scope: 'Compose 2.1.x targets', records: rows.length, statuses: Object.fromEntries(totals) }));
