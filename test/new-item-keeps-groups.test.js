/**
 * new-item-keeps-groups.test.js: where every record has a level, a new item gets one too. Without it the reader gives up
 * the groups of the whole roadmap (C6-D-1, the other writers of records).
 */
import './helpers/git-env-scrub.js';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { LocalFileProvider } from '../lib/tracker/local-provider.js';
import { addRoadmapEntry } from '../lib/feature-writer.js';
import { addIdea, ideaboxContext, promoteIdea } from '../lib/fluid/ideabox-ops.js';
import { recordFaults } from '../lib/roadmap-model.js';
import { capture } from '../lib/roadmap-reader/snapshot.js';

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const SHOP = { code: 'IN-1', level: 'initiative', description: 'Shop', status: 'PLANNED', links: [] };
const PRICES = { code: 'ED-2', level: 'feature', parent: 'IN-1', description: 'Prices', status: 'PLANNED', links: [] };
const TEXT = '# Roadmap\n\n## One\n\n| # | Feature | Item | Status |\n|---|---------|------|--------|\n| 1 | ED-2 | Prices | PLANNED |\n';

function project(records) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'new-item-')));
  made.push(root);
  mkdirSync(join(root, '.compose/data'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), '{"paths":{"roadmap":"docs/ROADMAP.md"}}');
  for (const row of records) {
    mkdirSync(join(root, 'docs/features', row.code), { recursive: true });
    writeFileSync(join(root, 'docs/features', row.code, 'feature.json'), JSON.stringify(row));
  }
  writeFileSync(join(root, 'docs/ROADMAP.md'), TEXT);
  return { root, read: (code) => JSON.parse(readFileSync(join(root, 'docs/features', code, 'feature.json'), 'utf8')),
    groups: () => Object.fromEntries(capture(root).data.features.map((row) => [row.code ?? row.id, row.parent])) };
}

const WRITERS = {
  'an idea that is promoted': async (root) => {
    const context = await ideaboxContext(root);
    const idea = await addIdea(context, { title: 'New idea', description: 'x' });
    return (await promoteIdea(context, (idea.record ?? idea).handle, 'NW-1', undefined, { dependencies: [{ to_code: 'ED-2' }] })).featureCode;
  },
  'compose feature': async (root) => {
    const run = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/compose.js', import.meta.url)), 'feature', 'NW-1', 'New', 'one'],
      { cwd: root, encoding: 'utf8', env: { ...process.env, COMPOSE_TARGET: '' } });
    assert.equal(run.status, 0, run.stderr);
    return 'NW-1';
  },
  'a build of a code with no record': async (root) => {
    const provider = new LocalFileProvider();
    await provider.init(root);
    await provider.createFeature('NW-1', { code: 'NW-1', description: 'New one', status: 'PLANNED' });
    return 'NW-1';
  },
  'the New Feature dialog': async (root) => {
    await addRoadmapEntry(root, { code: 'NW-1', description: 'New one', phase: 'Second half' });
    return 'NW-1';
  },
};

for (const [name, write] of Object.entries(WRITERS)) {
  test(name + ' gets a level where every record has one, and the groups stay', async () => {
    const { root, read, groups } = project([SHOP, PRICES]);
    const code = await write(root);
    assert.deepEqual(groups(), { 'IN-1': 'IN-1', 'ED-2': 'IN-1', [code]: '@ungrouped' });
    assert.equal(read(code).level, 'feature');
    assert.deepEqual(recordFaults(read(code)), []);
    if (name.includes('dialog')) assert.deepEqual(read(code).tags, ['Second half'], 'the phase a person typed is kept');
    else if (name.startsWith('an idea')) assert.equal(read(code).links[0].to_code, 'ED-2');
  });

  test(name + ' stays as it was where a record has no level', async () => {
    const { level: _, parent: __, ...plain } = PRICES;
    const { root, read } = project([SHOP, plain]);
    assert.equal(read(await write(root)).level, undefined);
  });
}
