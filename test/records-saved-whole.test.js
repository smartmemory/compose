/** A process that dies while it saves one of these files leaves the old file whole (C9, the same class). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordScore } from '../lib/health-history.js';
import { readIdeabox, writeIdeabox } from '../lib/ideabox.js';
import { orphanPath, recordOrphan } from '../lib/judgment-decision-write.js';
import { persistSession } from '../server/session-store.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
// Saves once more. Every write of the named file, or of a file beside it, stops half-way and the process is gone.
const dieIn = (module, call) => `
  import fs from 'node:fs';
  import { syncBuiltinESMExports } from 'node:module';
  const [root, name] = process.argv.slice(1), write = fs.writeFileSync;
  fs.writeFileSync = (path, text, ...rest) => {
    if (!String(path).includes(name)) return write(path, text, ...rest);
    write(path, text.slice(0, 5), ...rest);
    process.kill(process.pid, 'SIGKILL');
  };
  syncBuiltinESMExports();
  const it = await import(process.cwd() + '/${module}');
  ${call}`;

const FILES = [
  ['the ideas', 'ideabox.md', (root) => join(root, 'ideabox.md'), (root) => writeIdeabox(root, 'ideabox.md', readIdeabox(root, 'ideabox.md')),
    'lib/ideabox.js', "it.writeIdeabox(root, 'ideabox.md', it.readIdeabox(root, 'ideabox.md'));"],
  ['the ended sessions', 'sessions.json', (root) => join(root, 'sessions.json'), (root) => persistSession({ id: 'one' }, join(root, 'sessions.json')),
    'server/session-store.js', "it.persistSession({ id: 'two' }, root + '/sessions.json');"],
  ['the health scores', 'health-scores.json', null, (root) => recordScore(root, { featureCode: 'RD-4', score: 80 }),
    'lib/health-history.js', "it.recordScore(root, { featureCode: 'RD-4', score: 90 });"],
  ['the decisions nobody could check', 'decision-orphans.json', orphanPath, (root) => recordOrphan(root, { id: 'one' }),
    'lib/judgment-decision-write.js', "it.recordOrphan(root, { id: 'two' });"],
];

for (const [what, name, pathOf, save, module, call] of FILES) {
  test(`killed while saving ${what}: the old file is whole`, { timeout: 60000 }, (t) => {
    const root = mkdtempSync(join(tmpdir(), 'saved-whole-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    save(root);
    const file = pathOf ? pathOf(root) : join(root, '.compose', 'data', name), before = readFileSync(file, 'utf8');
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', dieIn(module, call), root, name], { cwd: REPO, encoding: 'utf8', timeout: 30000 });
    assert.equal(run.signal, 'SIGKILL', run.stderr);
    assert.equal(readFileSync(file, 'utf8'), before);
  });
}
