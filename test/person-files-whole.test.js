/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (C9-G12-9): a kill during a save leaves the old file or the new one, whatever file it is.
 * Each case runs the real writer in its own process and kills it half-way through the first write to that file.
 */
import './helpers/git-env-scrub.js';
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { killedWrite, unfinishedIn } from './helpers/killed-write.js';
import { isListable, readProjectFile, writeProjectFile } from '../server/project-files.js';

const PHASES = { phases: [{ id: 'prd', defaultPolicy: 'skip' }], iterationDefaults: {}, policyModes: ['gate', 'flag', 'skip'] };
const JOURNAL = `const { writeJournalEntry } = await load('lib/journal-writer.js');
await writeJournalEntry(args, { date: '2026-12-26', slug: 'a-day', sections: { what_happened: 'x', what_we_built: 'x', what_we_learned: 'x', open_threads: 'x' }, summary_for_index: 'A day', force: true });`;

const WORKFLOW = `version: 1
contracts:
  Note: { text: string }
flows:
  entry: build
  build:
    input: { topic: string }
    output: { from: "\${first.output}", contract: Note }
    steps:
      - { id: first, do: "Do it", out: Note }
      - { id: second, after: [first], do: "Look at it", out: Note }
`;

/** what is saved: [file below the project, its text before, code that saves it] */
const KINDS = {
  'a design document': ['docs/design.md', '# Mine\n', `(await load('server/design-doc.js')).writeDesignDoc(args + '/docs/design.md', '# Newer text\\n');`],
  'a workflow step from the command line': ['pipelines/build.stratum.yaml', WORKFLOW,
    `(await load('lib/pipeline-cli.js')).pipelineDisable(args, ['second']);`],
  'a feature record': ['docs/features/AB-1/feature.json', '{"code":"AB-1","description":"Mine","status":"PLANNED"}\n',
    `(await load('lib/feature-json.js')).writeFeature(args, { code: 'AB-1', description: 'Newer', status: 'PLANNED' });`],
  'the settings of a project': ['.compose/data/settings.json', '{"policies":{"prd":"gate"}}\n',
    `const { SettingsStore } = await load('server/settings-store.js');
     new SettingsStore(args + '/.compose/data', ${JSON.stringify(PHASES)}).update({ policies: { prd: 'flag' } });`],
  'the set-up of a project': ['.compose/compose.json', '{"version":1,"paths":{"docs":"docs"}}',
    `process.argv = [process.argv[0], 'compose', 'init', '--no-stratum']; await load('bin/compose.js');`],
  'the list of the journal': ['docs/journal/README.md', '# Journal\n\n## Entries\n\n| Date | Entry | Summary |\n|---|---|---|\n', JOURNAL],
  'the address of the server': ['.compose/compose.json', '{"version":1,"rules":"mine"}\n',
    `(await load('lib/cli-remote.js')).writeComposeJson(args, { remote: { url: 'http://127.0.0.1:19999' } });`],
  'an idea': ['docs/ideas/records/IDEA-1.json', '{"handle":"IDEA-1","title":"Mine"}\n',
    `const { FluidRecordStore } = await load('lib/fluid/record-store.js');
     new FluidRecordStore(args, { recordsRoot: 'docs/ideas' }).write({ handle: 'IDEA-1', title: 'Newer' });`],
  'the dependencies of a feature': ['docs/features/AB-1/deps.yaml', 'depends_on: [AB-2] # mine\n',
    `(await load('lib/roadmap-graph/deps-gen.js')).applyWrites([{ file: args + '/docs/features/AB-1/deps.yaml', text: 'depends_on: [AB-2, AB-3] # mine\\n' }]);`],
  'a recorded decision': ['.compose/judgment/a.json', '{"mine":1}\n',
    `(await load('lib/judgment/store/records.js')).atomicWrite(args + '/.compose/judgment/a.json', '{"newer":1}\\n');`],
  'the standing orders': ['.compose/data/live-state.json', '{"mine":1}\n',
    `(await load('lib/live-state.js')).writeJsonAtomic(args + '/.compose/data/live-state.json', { newer: 1 });`],
  'any file of the project': ['notes.txt', 'mine\n', `(await load('server/project-files.js')).writeProjectFile(args, 'notes.txt', 'newer\\n', false);`],
};

let root;
beforeEach(() => { root = realpathSync(mkdtempSync(join(tmpdir(), 'whole-'))); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const ENV = () => ({ HOME: root, COMPOSE_TARGET: root, PATH: '/usr/bin:/bin' }); // no agent tool of this machine is found
const put = (name, text) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text); return join(root, name); };

describe('a killed save', () => {
  for (const [what, [name, before, code]] of Object.entries(KINDS)) {
    test(`leaves ${what} as it was, and the next save works`, async () => {
      const file = put(name, before);
      chmodSync(file, 0o640);
      const opts = { args: root, cwd: root, env: ENV() };
      await killedWrite(file, code, opts);
      assert.equal(readFileSync(file, 'utf8'), before);
      await killedWrite(file, code, { ...opts, kill: false });
      assert.notEqual(readFileSync(file, 'utf8'), before);
      assert.equal(statSync(file).mode & 0o777, 0o640);
      assert.deepEqual(unfinishedIn(dirname(file)), []);
    });

    if (name.endsWith('feature.json')) continue; // a record that is a link is refused, as before (lib/roadmap-reader/scope.js)
    test(`keeps the link when ${what} is one`, async () => {
      const file = join(root, name);
      const elsewhere = put('elsewhere/' + name.replaceAll('/', '-'), before);
      mkdirSync(dirname(file), { recursive: true });
      symlinkSync(elsewhere, file);
      await killedWrite(file, code, { args: root, cwd: root, env: ENV(), kill: false });
      assert.ok(lstatSync(file).isSymbolicLink());
      assert.notEqual(readFileSync(elsewhere, 'utf8'), before);
    });
  }
});

describe('a project file saved from a page', () => {
  test('a new one is there whole or not at all, and a rest is neither listed nor given out', async () => {
    await killedWrite(join(root, 'new.md'), `(await load('server/project-files.js')).writeProjectFile(args, 'new.md', 'text of a page', false);`, { args: root });
    assert.equal(existsSync(join(root, 'new.md')), false);
    const [rest] = unfinishedIn(root);
    assert.ok(rest);
    assert.equal(isListable(root, rest, false), false);
    assert.throws(() => readProjectFile(root, rest, false), { status: 404 });
    writeProjectFile(root, 'new.md', 'again', false);
    assert.deepEqual(readdirSync(root), ['new.md']);
    assert.equal(readFileSync(join(root, 'new.md'), 'utf8'), 'again');
  });

  test('a kill right after a new file got its name does not lock the file', () => {
    const file = put('new.md', 'whole');
    linkSync(file, `${file}.tmp.999999.00000000-0000-4000-8000-000000000000`);
    writeProjectFile(root, 'new.md', 'again', false);
    assert.deepEqual(readdirSync(root), ['new.md']);
    assert.equal(isListable(root, 'new.md', false), true);
  });

  test('a file nobody may write stays as it is', { skip: process.getuid?.() === 0 }, () => {
    chmodSync(put('fixed.md', 'mine'), 0o444);
    assert.throws(() => writeProjectFile(root, 'fixed.md', 'x', false), { code: 'EACCES' });
    assert.equal(readFileSync(join(root, 'fixed.md'), 'utf8'), 'mine');
  });
});

test('opening a project takes the rests away and leaves every other file', async () => {
  const mark = '.tmp.999999.00000000-0000-4000-8000-000000000000';
  const kept = ['.compose/compose.json', 'docs/features/AB-1/feature.json', 'pipelines/mine.tmp', 'ROADMAP.md'];
  for (const name of kept) put(name, '{}');
  const rests = ['.compose/compose.json', '.compose/data/x.json', 'pipelines/a.yaml', 'pipelines/templates/b.yaml', 'docs/features/AB-1/feature.json', 'docs/journal/README.md', 'ROADMAP.md',
    'docs/product/fluid/records/IDEA-1.json', 'docs/judgment/records/people/mine.json'].map((name) => name + mark);
  for (const name of rests) put(name, 'half');
  const running = put(`ROADMAP.md.tmp.${process.pid}.00000000-0000-4000-8000-000000000000`, 'under way');
  const { clearUnfinished } = await import('../server/unfinished-files.js');
  const { prepareProject, withProjectContext } = await import('../server/project-root.js');
  withProjectContext(prepareProject(root), () => clearUnfinished(root));
  for (const name of rests) assert.equal(existsSync(join(root, name)), false, name);
  for (const name of kept) assert.equal(existsSync(join(root, name)), true, name);
  assert.equal(existsSync(running), true);
});
