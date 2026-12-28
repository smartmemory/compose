import './helpers/git-env-scrub.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  renameSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  cpSync,
  rmSync,
  writeFileSync,
  realpathSync,
  existsSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { capture } from '../lib/roadmap-reader/snapshot.js';
import { prepareEnrollment, enroll } from '../lib/roadmap-enrollment.js';
import { roadmapService } from '../lib/roadmap-service.js';
import { hash, journal } from '../lib/roadmap-journal.js';
import { durability } from '../lib/roadmap-durability.js';
import { gitRules } from '../lib/roadmap-git.js';
import { userInfo } from 'node:os';
import { applyChange } from '../lib/work-plan.js';
import { digest } from '../lib/work-contracts.js';
import { openLocalWork } from '../lib/work-control-host.js';
import { planDigest } from '../lib/work-execution.js';
import { readPinned } from '../lib/work-execution-evidence.js';
import { workspace, refusal } from './helpers/work-execution-fixture.js';

function git(root, ...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: join(root, '..') },
  }).trim();
}
function fixture(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-durability-')));
  const root = join(dir, 'sample');
  const old = process.env.COMPOSE_ROADMAP_POLICY;
  t.after(() => {
    if (old === undefined) delete process.env.COMPOSE_ROADMAP_POLICY;
    else process.env.COMPOSE_ROADMAP_POLICY = old;
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(root, '.compose'), { recursive: true });
  mkdirSync(join(root, 'docs/features'), { recursive: true });
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ paths: { roadmap: 'docs/ROADMAP.md' } }));
  writeFileSync(join(root, 'docs/ROADMAP.md'), '### FIX-1 — Keep source\n**Status:** PLANNED\n');
  const review = { decisions: { sourceRevision: capture(root).data.revision }, work: [] };
  const { receipt, config } = prepareEnrollment(root, review);
  enroll(root, review, receipt.digest);
  const records = config.products[0].projects[0].records;
  writeFileSync(join(root, '.compose/roadmap-changes/.gitignore'), gitRules);
  writeFileSync(join(root, '.gitignore'), '**/evidence.json\n.compose/data/\n');
  git(root, 'init', '-q');
  git(root, 'config', 'user.name', 'Compose Test');
  git(root, 'config', 'user.email', 'compose@example.invalid');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'baseline');
  function bind(path) {
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({
      root: path,
      workspace: 'sample',
      actor: 'planner',
      projects: { sample: { records } },
    });
  }
  bind(root);
  const command = {
    workspace: 'sample',
    project: 'sample',
    code: 'FIX-1',
    operation: 'edit',
    reason: 'Include in delivery',
    request: 'test-select',
    values: { commitment: 'active' },
  };
  const prepare = (change = command) => ({ ...change, digest: roadmapService(root, 'preview', change).digest });
  const clone = () => {
    const path = join(dir, 'restored/sample');
    git(root, 'clone', '-q', '--no-local', root, path);
    // Clones do not inherit the source repository's local test identity.
    git(path, 'config', 'user.name', 'Compose Test');
    git(path, 'config', 'user.email', 'compose@example.invalid');
    bind(path);
    return path;
  };
  return { root, records, command, prepare, clone };
}

test('one Git commit holds just the record and receipt, retry and undo survive a fresh clone', (t) => {
  const { root, records, prepare, clone, command } = fixture(t);
  writeFileSync(join(root, 'other'), 'unrelated');
  git(root, 'add', 'other');
  const edit = prepare();
  const first = roadmapService(root, 'apply', edit);
  assert.throws(() => roadmapService(root, 'apply', { ...edit, reason: 'another request' }), /conflict/);
  const changed = git(root, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n');
  assert.deepEqual(changed, ['.compose/roadmap-changes/0000000001.json', records + '/FIX-1/feature.json']);
  assert.equal(git(root, 'diff', '--cached', '--name-only'), 'other');
  const restored = clone();
  assert.equal(capture(restored).history.events[0].reason, command.reason);
  assert.equal(capture(restored).data.features[0].commitment, 'active');
  const policy = process.env.COMPOSE_ROADMAP_POLICY;
  process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify({ ...JSON.parse(policy), actor: 'other' });
  assert.throws(() => roadmapService(restored, 'apply', edit), /conflict/);
  process.env.COMPOSE_ROADMAP_POLICY = policy;
  assert.deepEqual(roadmapService(restored, 'apply', edit), first);
  assert.equal(git(restored, 'rev-list', '--count', 'HEAD'), '2');
  const { values, ...rest } = command;
  const undo = { ...rest, operation: 'undo', request: 'test-undo', undo: command.request };
  roadmapService(restored, 'apply', { ...undo, digest: roadmapService(restored, 'preview', undo).digest });
  assert.notEqual(capture(restored).data.features[0].commitment, 'active');
  assert.equal(journal(restored).events.length, 2);
  assert.equal(git(restored, 'status', '--porcelain'), '');
});

test('failed hook leaves a recoverable pair and retry never repeats the mutation', (t) => {
  const { root, prepare, command } = fixture(t);
  const hook = join(root, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const create = prepare({
    ...command,
    code: 'NEW-1',
    operation: 'create',
    values: { description: 'A new backlog item' },
  });
  assert.throws(() => roadmapService(root, 'apply', create), /Git checkpoint/);
  assert.equal(journal(root).events.length, 1);
  rmSync(hook);
  roadmapService(root, 'apply', create);
  assert.equal(journal(root).events.length, 1);
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '2');
  assert.equal(git(root, 'status', '--porcelain'), '');
  const { values, ...rest } = create;
  const undo = { ...rest, operation: 'undo', undo: create.request, request: 'test-undo' };
  delete undo.digest;
  roadmapService(root, 'apply', prepare(undo));
  assert.equal(capture(root).data.features.length, 1);
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('refuses a dirty canonical baseline or a truncated chain before overwriting data', (t) => {
  const { root, records, prepare, command } = fixture(t);
  const file = join(root, records, 'FIX-1/feature.json');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text + ' ');
  assert.throws(() => roadmapService(root, 'apply', prepare()), /Git baseline/);
  assert.equal(journal(root).events.length, 0);
  writeFileSync(file, text);
  roadmapService(root, 'apply', prepare());
  const receipt = join(root, '.compose/roadmap-changes/0000000001.json');
  rmSync(receipt);
  assert.throws(
    () =>
      roadmapService(root, 'apply', prepare({ ...command, request: 'test-next', values: { commitment: 'backlog' } })),
    /Git baseline/,
  );
  assert.equal(existsSync(receipt), false);
});

test('portable history strips private fields, the backup restores only missing durable sources and checks drift', (t) => {
  const { root, clone } = fixture(t);
  const local = join(root, '.compose/data');
  mkdirSync(join(local, 'work-control'), { recursive: true });
  const write = (name, obj) => writeFileSync(join(local, name), JSON.stringify(obj) + '\n');
  write('feature-events.jsonl', {
    ts: '2026-10-18T12:00:00Z',
    code: 'FIX-1',
    tool: 'set_feature_status',
    to: 'PLANNED',
    reason: 'private context',
    brief: '/private/path',
  });
  write('work-control/policy.json', {
    workspace: 'sample',
    project: 'sample',
    controller: 'compose',
    policyRevision: '1',
    maxMinutes: 40,
    accounts: { host: 'private' },
  });
  write('records.json', { decisions: ['private'] });
  write('live-state.json', { busy: true });
  const bin = join(root, '..', 'private');
  assert.equal(durability(root, 'export').lifecycle, 1);
  const history = '.compose/history';
  for (const name of ['lifecycle', 'workflow'])
    assert.doesNotMatch(readFileSync(join(root, history, name + '.json'), 'utf8'), /private/);
  git(root, 'add', history);
  git(root, 'commit', '-qm', 'history');
  durability(root, 'backup', bin);
  assert.equal(existsSync(join(bin, 'data/live-state.json')), false);
  assert.equal(existsSync(join(bin, 'data/work-control/policy.json')), false);
  const dest = clone();
  assert.equal(capture(dest).history.events[0].to, 'PLANNED');
  const record = join(bin, 'data/records.json');
  const original = readFileSync(record);
  writeFileSync(record, '{}');
  assert.throws(() => durability(dest, 'restore', bin), /Corrupt backup/);
  assert.equal(existsSync(join(dest, '.compose/data/feature-events.jsonl')), false);
  writeFileSync(record, original);
  const restored = durability(dest, 'restore', bin);
  assert.ok(restored.restored >= 3);
  assert.equal(durability(dest, 'restore', bin).restored, 0);
  assert.equal(git(dest, 'status', '--porcelain'), '');
  writeFileSync(join(dest, '.compose/data/records.json'), '{}');
  assert.throws(() => durability(dest, 'restore', bin), /would replace/);
  write('feature-events.jsonl', { tool: 'launch.running' });
  assert.throws(() => durability(root, 'export'), /diverged/);
});

test('C5-A11-2: a commit Git did not make says why, for the page and for the recover command', (t) => {
  const { root, prepare } = fixture(t);
  const said = (run) => { try { run(); } catch (error) { return error; } return assert.fail('Git makes no commit here'); };
  const hook = join(root, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\necho "the check of this team says no" >&2\nexit 1\n', { mode: 0o755 });
  const edit = prepare();
  const refused = said(() => roadmapService(root, 'apply', edit));
  assert.match(refused.message, /^Roadmap saved locally\. Git checkpoint needs attention\. Git did not make the commit\./);
  assert.match(refused.detail, /the check of this team says no/, 'the words of Git, for the terminal and the browser console');
  assert.ok(!refused.message.includes('of this team'));
  rmSync(hook);

  const lock = join(root, '.git/index.lock');
  writeFileSync(lock, '');
  assert.match(said(() => durability(root, 'recover')).message, /Another Git program/);
  rmSync(lock);

  // A home without a Git name of its own: the code asks Git without the GIT_ variables, so a HOME is what separates them.
  const { HOME, XDG_CONFIG_HOME } = process.env;
  t.after(() => { for (const [key, value] of Object.entries({ HOME, XDG_CONFIG_HOME })) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  process.env.HOME = join(root, '..', 'no-home');
  delete process.env.XDG_CONFIG_HOME;
  git(root, 'config', 'user.useConfigOnly', 'true');
  git(root, 'config', '--unset', 'user.email');
  const nameless = said(() => durability(root, 'recover')).message;
  assert.match(nameless, /Git does not know your name and mail address on this computer/);
  assert.match(nameless, /git config -{2}global user\.email/);
  git(root, 'config', 'user.email', 't@t.t');
  assert.equal(durability(root, 'recover').receipts, 1);
});

test('explicit recovery after an interrupted rename checkpoints the receipt exactly once', (t) => {
  const { root, prepare } = fixture(t);
  const hook = join(root, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const edit = prepare();
  assert.throws(() => roadmapService(root, 'apply', edit), /Git checkpoint/);
  rmSync(hook);
  const dir = join(root, '.compose/roadmap-changes');
  renameSync(join(dir, '0000000001.json'), join(dir, 'pending.json'));
  assert.equal(durability(root, 'status').pending, true);
  assert.equal(durability(root, 'recover').receipts, 1);
  assert.equal(durability(root, 'recover').head, git(root, 'rev-parse', 'HEAD'));
  assert.equal(git(root, 'rev-list', '--count', 'HEAD'), '2');
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('staging removal of the enrollment marker cannot silently disable Git', (t) => {
  const { root, prepare } = fixture(t);
  const edit = prepare();
  git(root, 'rm', '-q', '.compose/roadmap-changes/.gitignore');
  assert.throws(() => roadmapService(root, 'apply', edit), /Git baseline/);
  assert.equal(journal(root).events.length, 0);
});

test('an oversized escaped receipt never strands a pending intent', (t) => {
  const { root, prepare, command } = fixture(t);
  const patch = {
    ...command,
    operation: 'create',
    code: 'NEW-1',
    values: { description: 'Backlog', filing: { body: '"'.repeat(360000) } },
  };
  // The create has only an after image. An edit must store both escaped copies.
  roadmapService(root, 'apply', prepare(patch));
  const edit = prepare({ ...command, request: 'test-edit-large', code: patch.code });
  assert.throws(() => roadmapService(root, 'apply', edit), /receipt exceeds/);
  assert.equal(journal(root).events.length, 1);
  assert.equal(journal(root).pending, undefined);
  assert.equal(git(root, 'status', '--porcelain'), '');
});

test('bulk edits and undo each checkpoint one receipt and all changed files, including interrupted writes', (t) => {
  const { root, records, command, prepare, clone } = fixture(t);
  roadmapService(
    root,
    'apply',
    prepare({
      ...command,
      code: 'FIX-2',
      operation: 'create',
      values: { description: 'Second repair' },
      request: 'second',
    }),
  );
  const { workspace, project } = command;
  const draft = {
    workspace,
    project,
    operation: 'bulk-edit',
    codes: ['FIX-1', 'FIX-2'],
    request: 'park',
    values: { priority: 'P1', status: 'PARKED' },
    reason: 'Defer repairs',
    revision: capture(root).data.revision,
  };
  const edit = prepare(draft);
  const hook = join(root, '.git/hooks/pre-commit');
  writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  assert.throws(() => roadmapService(root, 'apply', edit), /Git checkpoint/);
  rmSync(hook);
  // Reconstruct an interruption before Git was entered. A failed hook already
  // added intent-to-add for the receipt, which cannot exist at this point.
  git(root, 'restore', '--staged', '--', '.compose/roadmap-changes/0000000002.json');
  const batch = journal(root).events.at(-1);
  const dir = join(root, '.compose/roadmap-changes');
  renameSync(join(dir, '0000000002.json'), join(dir, 'pending.json'));
  const interrupted = join(root, batch.changes[1].path);
  writeFileSync(interrupted, batch.changes[1].before);
  const interruptedState = git(root, 'diff', 'HEAD');
  assert.throws(() => capture(root), /Pending roadmap/);
  assert.equal(git(root, 'diff', 'HEAD'), interruptedState);
  assert.equal(durability(root, 'status').pending, true);
  const membership = join(root, '.compose/roadmap.json');
  const pendingBytes = readFileSync(join(dir, 'pending.json'));
  writeFileSync(membership, JSON.stringify({
    workspaces: [{id:'child', links:['sample:FIX-1']}],
    integrationItems:['sample:FIX-2'],
  }));
  assert.throws(() => durability(root, 'recover'), /owned by child/);
  assert.deepEqual(readFileSync(join(dir, 'pending.json')), pendingBytes);
  assert.equal(git(root, 'diff', 'HEAD'), interruptedState);
  rmSync(membership);
  durability(root, 'recover');
  assert.equal(capture(root).data.revision, draft.revision);
  assert.equal(git(root, 'status', '--porcelain'), '');
  const result = roadmapService(root, 'apply', edit);
  assert.equal(result.receipt.count, 2);
  assert.equal(git(root, 'diff', '--name-only', 'HEAD^', 'HEAD').split('\n').length, 3);
  assert.deepEqual(roadmapService(root, 'apply', edit), result);
  const restored = clone();
  const undo = { workspace, project, operation: 'bulk-undo', undo: 'park', reason: 'Restore both', request: 'unpark' };
  const report = roadmapService(restored, 'preview', undo);
  assert.equal(report.changes.length, 2);
  assert.ok(report.changes.every((c) => c.before.status === 'PARKED' && c.after.status === 'PLANNED'));
  roadmapService(restored, 'apply', { ...undo, digest: report.digest });
  for (const c of batch.changes)
    assert.equal(readFileSync(join(restored, records, c.code, 'feature.json'), 'utf8'), c.before);
  assert.equal(git(restored, 'status', '--porcelain'), '');
  assert.throws(() => roadmapService(restored, 'preview', { ...undo, request: 'again' }), /changed/);
});

test('restored accepted and pending launches stay held, refused records allow new approval and restore resumes safely', async (t) => {
  const { launchReceipts, claimStart, finishStart } = await import('../lib/roadmap-launch-receipts.js');
  const { root, clone } = fixture(t);
  const create = (unit, request = unit) => ({
    unit,
    workspace: 'sample',
    request,
    digest: 'preview',
    feature: 'app:' + unit,
    lane: 'lane-' + unit,
  });
  for (const id of ['PENDING', 'REFUSED', 'ACCEPTED']) claimStart(root, create(id));
  finishStart(root, 'REFUSED', { state: 'refused', reason: 'hold' });
  finishStart(root, 'ACCEPTED', { state: 'accepted', job: 'job', session: 'lane-ACCEPTED' });
  const bin = join(root, '..', 'private-launches');
  const { checksum } = durability(root, 'backup', bin);
  const dest = clone();
  const marker = join(dest, '.compose/data/roadmap-starts/restore.pending');
  mkdirSync(join(dest, '.compose/data/roadmap-starts'), { recursive: true });
  writeFileSync(marker, checksum);
  assert.throws(() => claimStart(dest, create('NEW')), /restore/);
  const result = durability(dest, 'restore', bin);
  assert.equal(result.launchClaims, 3);
  assert.equal(existsSync(marker), false);
  assert.deepEqual(launchReceipts(dest), launchReceipts(root));
  assert.equal(durability(dest, 'restore', bin).restored, 0);
  for (const unit of ['PENDING', 'ACCEPTED'])
    assert.throws(() => claimStart(dest, create(unit, 'second-' + unit)), /previous/);
  assert.equal(claimStart(dest, create('REFUSED', 'retry')), null);
});

for (const mode of ['legacy', 'corrupt', 'manifest', 'offline', 'work-store', 'partial-event', 'invalid-portfolio']) {
  test('restore keeps starts held across processes until verified recovery after ' + mode, async (t) => {
    const { claimStart, finishStart } = await import('../lib/roadmap-launch-receipts.js');
    const { hash } = await import('../lib/roadmap-journal.js');
    const { root, clone } = fixture(t);
    const claim = {
      unit: 'UNIT',
      workspace: 'sample',
      request: 'before',
      digest: 'old',
      feature: 'app:UNIT',
      lane: 'lane-UNIT',
    };
    claimStart(root, claim);
    finishStart(root, 'before', { state: 'accepted', job: 'job', session: claim.lane });
    writeFileSync(join(root, '.compose/data/records.json'), '{"version":1}');
    const bin = join(root, '..', 'private-hold');
    durability(root, 'backup', bin);
    const dest = clone();
    const path = join(bin, 'manifest.json');
    const manifest = readFileSync(path);
    const { checksum, ...body } = JSON.parse(manifest);
    const ledger = join(bin, 'data/roadmap-starts', hash('before') + '.claim');
    const original = readFileSync(ledger);
    if (['work-store', 'partial-event', 'invalid-portfolio'].includes(mode)) {
      const folder = join(dest, '.compose/data/work-control');
      const target =
        mode === 'invalid-portfolio'
          ? join(dest, '.compose/roadmap-portfolio.json')
          : mode === 'partial-event'
            ? join(folder, 'events.jsonl')
            : folder;
      mkdirSync(mode === 'work-store' ? join(dest, '.compose/data') : folder, { recursive: true });
      const saved = existsSync(target) ? readFileSync(target) : null;
      writeFileSync(target, '{');
      try {
        assert.throws(() => durability(dest, 'restore', bin));
        const { restoreHold } = await import('../lib/roadmap-launch-receipts.js');
        assert.match(restoreHold(dest), /unverified/);
      } finally {
        if (saved) writeFileSync(target, saved);
        else rmSync(target);
      }
    } else if (mode === 'offline') {
      renameSync(bin, bin + '-offline');
      assert.throws(() => durability(dest, 'restore', bin), { code: 'ENOENT' });
      renameSync(bin + '-offline', bin);
    } else if (mode === 'legacy') {
      body.version = 1;
      for (const file of Object.keys(body.files)) if (file.includes('roadmap-starts/')) delete body.files[file];
      writeFileSync(path, JSON.stringify({ ...body, checksum: hash(body) }));
      assert.equal(durability(dest, 'restore', bin).launchClaims, null);
      assert.equal(readFileSync(join(dest, '.compose/data/records.json'), 'utf8'), '{"version":1}');
    } else {
      if (mode === 'manifest') writeFileSync(path, '{');
      else writeFileSync(ledger, 'corrupt');
      assert.throws(() => durability(dest, 'restore', bin), mode === 'manifest' ? SyntaxError : /Corrupt backup/);
    }
    assert.match(durability(dest, 'status').launchHold, /unverified/);
    assert.throws(() => durability(dest, 'backup', join(root, '..', 'unsafe-copy')), /restore/);
    const mod = new URL('../lib/roadmap-launch-receipts.js', import.meta.url).href;
    const script =
      'import {claimStart} from ' +
      JSON.stringify(mod) +
      ';try{claimStart(process.argv[1],JSON.parse(process.argv[2]))}catch(e){console.log(e.message)}';
    const retry = { ...claim, request: 'after', digest: 'new' };
    assert.match(
      execFileSync(process.execPath, ['--input-type=module', '-e', script, dest, JSON.stringify(retry)], {
        encoding: 'utf8',
      }),
      /unverified/,
    );
    writeFileSync(path, manifest);
    writeFileSync(ledger, original);
    assert.equal(durability(dest, 'restore', bin).launchHold, null);
    assert.equal(durability(dest, 'status').launchHold, null);
    assert.throws(() => claimStart(dest, retry), /previous/);
  });
}

test('backup preserves approved launch evidence and rejects a result belonging to a different brief or job', async t => {
  const { claimStart, finishStart, startStatus } = await import('../lib/roadmap-launch-receipts.js');
  const { hash } = await import('../lib/roadmap-journal.js');
  const { root, clone } = fixture(t);
  const request = 'test-receipt';
  const briefSha256 = '1'.repeat(64);
  const claim = { unit:'UNIT', workspace:'sample', request, digest:'preview', feature:'app:UNIT',
    label:'job', lane:'lane-UNIT', briefSha256, revision:'confirmed' };
  claimStart(root, claim);
  finishStart(root, request, { state:'accepted', job:'job', session:claim.lane, mark:'job:1', verifiedBrief:briefSha256 });
  const dst = join(root, '..', 'private-verified');
  durability(root, 'backup', dst);
  const restored = clone();
  durability(restored, 'restore', dst);
  const lookup = dir => startStatus(dir, claim.workspace, request);
  assert.deepEqual(lookup(restored), lookup(root));
  assert.equal(lookup(restored).receipt.mark, 'job:1');
  const file = join(root, '.compose/data/roadmap-starts', hash(request) + '.claim.result');
  const result = JSON.parse(readFileSync(file));
  for (const patch of [{verifiedBrief:'2'.repeat(64)}, {mark:'someone-else:1'}, {workspace:'other'}]) {
    writeFileSync(file, JSON.stringify({...result, ...patch}));
    assert.throws(() => durability(root,'backup',dst+'-bad'), /[Ll]aunch/);
    assert.equal(existsSync(dst+'-bad'), false);
  }
});

test('an enrolled completion binds named landed commits across repositories to the exact reviewed request', {timeout:30000}, async t => {
  const {root, command, records} = fixture(t);
  const policy = JSON.parse(process.env.COMPOSE_ROADMAP_POLICY);
  const repositories = {};
  const evidence = [];
  for (const name of ['core','web']) {
    const path = join(root, '..', name);
    mkdirSync(path);
    git(path, 'init', '-q');
    git(path, 'config', 'user.name', 'Test');
    git(path, 'config', 'user.email', 'test@example.invalid');
    const origin = join(path, '..', name + '.git');
    git(path, 'remote', 'add', 'origin', origin);
    writeFileSync(join(path, 'other.txt'), 'Other work');
    git(path, 'add', 'other.txt');
    git(path, 'commit', '-qm', 'Unrelated FIX-10');
    git(path, 'commit', '--allow-empty', '-qm', 'Empty FIX-1');
    writeFileSync(join(path, 'delivery.txt'), 'Implemented FIX-1');
    git(path, 'add', 'delivery.txt');
    git(path, 'commit', '-qm', 'Fix feature (FIX-1)');
    const commit = git(path, 'rev-parse', 'HEAD');
    git(path, 'update-ref', 'refs/remotes/origin/main', commit);
    repositories[name] = {path, origin};
    evidence.push({repository:name,commit});
  }
  const complete = {...command, operation:'complete', request:'test-landed-1', reason:'Verified both deliveries', values:{evidence}};
  const preview = (c = complete) => roadmapService(root, 'preview', c);
  const apply = c => roadmapService(root, 'apply', c);
  const bind = approve => {
    policy.projects.sample.completion = { repositories, approve };
    process.env.COMPOSE_ROADMAP_POLICY = JSON.stringify(policy);
  };
  assert.throws(() => preview(), /configured repositories/);
  bind(false);
  assert.throws(() => apply({...complete, digest:preview().digest}), /approval authority/);
  bind(true);
  const file = join(root, records, 'FIX-1', 'feature.json');
  const before = readFileSync(file,'utf8');
  const initial = preview();
  assert.equal(initial.after.status, 'COMPLETE');
  assert.equal(initial.after.completions.length, 2);
  assert.equal(initial.after.completions[0].tests_pass, undefined);
  assert.equal(readFileSync(file,'utf8'),before);
  assert.equal(journal(root).events.length,0);
  const path = repositories.core.path;
  git(path,'commit','--allow-empty','-qm','Another FIX-1');
  const future = git(path,'rev-parse','HEAD');
  const unrelated = git(path,'rev-parse','HEAD~3');
  const empty = git(path,'rev-parse','HEAD~2');
  assert.throws(() => preview({...complete,values:{evidence:[{repository:'core',commit:empty}]}}), /change files/);
  for (const bad of [[],[evidence[0],evidence[0]], [{repository:'core',commit:future}],
      [{repository:'core',commit:unrelated}], [{...evidence[0],repository:'unknown'}], [{...evidence[0],path}]]) {
    assert.throws(() => preview({...complete,values:{evidence:bad}}),/commit|landing|name this feature|SHA/);
  }
  git(path,'update-ref','refs/remotes/origin/main',future);
  assert.throws(() => apply({...complete,digest:initial.digest}),/Preview changed/);
  assert.equal(readFileSync(file,'utf8'),before);
  const approved = {...complete,digest:preview().digest};
  await exerciseCompletionTransports(t, root, complete, approved);
  assert.equal(journal(root).events.length,1);
  assert.equal(git(root,'diff','--name-only','HEAD^','HEAD').split('\n').length,2);
  assert.equal(git(root,'status','--porcelain'),'');
  assert.equal(JSON.parse(readFileSync(file)).completions[1].commit_sha, evidence[1].commit);
  assert.throws(() => apply({...approved,reason:'Other'}),/conflict/);
});

async function exerciseCompletionTransports(t, root, command, approved) {
  const {default:express} = await import('express');
  const {attachRoadmapChanges} = await import('../server/roadmap-changes.js');
  const {Client} = await import('@modelcontextprotocol/sdk/client/index.js');
  const {StdioClientTransport} = await import('@modelcontextprotocol/sdk/client/stdio.js');
  const {connectForTest} = await import('./helpers/connect-for-test.js');
  const prior = process.env.COMPOSE_API_TOKEN;
  process.env.COMPOSE_API_TOKEN = 'test-approval';
  t.after(() => { if (prior === undefined) delete process.env.COMPOSE_API_TOKEN; else process.env.COMPOSE_API_TOKEN = prior; });
  const app = express();
  app.use(express.json(), (req,res,next) => {req.workspace={root,id:'sample'};next()});
  attachRoadmapChanges(app);
  const server = app.listen(0,'127.0.0.1');
  await new Promise(r=>server.once('listening',r));
  t.after(()=>server.close());
  const post = (op,body) => fetch('http://127.0.0.1:'+server.address().port+'/api/roadmap/'+op,{
    method:'POST', body:JSON.stringify(body),
    headers:{'content-type':'application/json','x-compose-workspace-id':'sample','x-compose-token':'test-approval'},
  });
  assert.equal((await (await post('preview',command)).json()).digest, approved.digest);
  const client = new Client({name:'test-completion',version:'1'});
  t.after(()=>client.close());
  const env = {PATH:process.env.PATH, HOME:join(root,'..'), COMPOSE_TARGET:root,
    COMPOSE_ROADMAP_POLICY:process.env.COMPOSE_ROADMAP_POLICY,COMPOSE_SESSION_PROFILE:'orchestrator'};
  await connectForTest(t,client,new StdioClientTransport({command:process.execPath,cwd:root,env,stderr:'pipe',
    args:[join(import.meta.dirname,'../server/compose-mcp.js')]}));
  const res = await client.callTool({name:'roadmap_apply',arguments:approved});
  assert.ok(!res.isError,res.content[0].text);
  const result = JSON.parse(res.content[0].text);
  assert.equal(result.receipt.operation,'complete');
  const retry = execFileSync(process.execPath,[join(import.meta.dirname,'../bin/compose.js'),'roadmap','apply'],{
    cwd:root,env,encoding:'utf8',input:JSON.stringify(approved)});
  assert.deepEqual(JSON.parse(retry),result);
  assert.deepEqual(await (await post('apply',approved)).json(),result);
}

// COMP-WORK-CONTROL-1 1.1: a journal mixing legacy, execution and service rows survives
// export, backup and restore unchanged, and its portable form carries no private evidence.
function mixedJournal(t) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-mixed-')))
  t.after(() => rmSync(top, { recursive: true, force: true }))
  const root = join(top, 'sample')
  const dir = join(root, '.compose/data/work-control')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(root, '.compose/compose.json'), JSON.stringify({ project: { name: 'app', lanes: [], modules: [] } }))
  const plan = { planId: 'app/build', step: 'ship', base_version: 1 }
  assert.equal(applyChange(root, { op: 'create', plan_id: plan.planId, by: 'lead', reason: 'prepare', base_version: 0,
    unit: 'app', steps: [{ step: plan.step, depends_on: [], state: 'READY' }] }).status, 'accepted')
  const later = m => new Date(Date.now() + m * 60000).toISOString()
  const locator = 'brief-private-path'
  writeFileSync(join(root, locator), 'brief')
  const input = { locator, sha256: digest('brief') }
  const config = { workspace: 'sample', project: 'app', controller: 'compose', policyRevision: '1', maxMinutes: 30,
    participants: { lead: { roles: ['request', 'verify'], routeRevision: 'l' }, worker: { roles: ['execute'], routeRevision: 'w' } },
    execution: { lanes: ['example'], steps: ['merge'] },
    executionApprovals: [{ work: 'ship-1', ...plan, participant: 'worker', assignment: 'A-1', revision: 1,
      planDigest: planDigest(root, plan.planId), expires: later(60) }] }
  const as = actor => {
    writeFileSync(join(dir, 'policy.json'), JSON.stringify({ ...config, accounts: { [userInfo().username]: actor } }))
    return openLocalWork(root)
  }
  const context = (actor, baseVersion, idempotencyKey) =>
    ({ subject: { workspace: 'sample', project: 'app', work: 'ship-1' }, request: 'R-1', actor, baseVersion, idempotencyKey })
  const attempt = { assignment: 'A-1', revision: 1, attempt: 'offer-1' }
  as('lead').execute({ context: context('lead', 0, 'offer'), attempt, change: { op: 'offer', participant: 'worker',
    routeRevision: 'w', workflowRevision: 'build', input, plan, permission: 'execute', deliverable: 'Ship it',
    criteria: ['merged'], returnTo: 'lead', acceptBy: later(10), policyRevision: '1' } })
  as('worker').execute({ context: context('worker', 1, 'accept'), attempt,
    change: { op: 'accept', firstStep: 'Start', firstEvidenceBy: later(20) } })
  const request = as('worker').submitExecution({ context: context('worker', 2, 'req'), change: { op: 'execution',
    assignment: 'A-1', revision: 1, step: 'merge', action: { op: 'request_execution', class: 'ordinary', lane: 'example',
      input, targets: { core: 'b'.repeat(40) },
      merge: { core: { destination: 'refs/heads/main', expectedBase: 'd'.repeat(40), tree: 'e'.repeat(40) } } } } })
  openLocalWork(root, { system: true }).recordServiceFact({ work: 'ship-1', key: 'down', baseVersion: 3,
    op: 'execution_unavailable', entry: { requestEvent: request.receipt.event, evaluatedVersion: 3, verdict: 'hold',
      reason: 'Policy unreadable', failure: { locator: 'policy-proof', sha256: 'c'.repeat(64) } } })
  return { text: readFileSync(join(dir, 'events.jsonl'), 'utf8'), token: request.issuedAttempt.attempt }
}

test('a mixed execution journal exports only public receipt fields and restores byte for byte', (t) => {
  const { text, token } = mixedJournal(t)
  const { root, clone } = fixture(t)
  const work = join(root, '.compose/data/work-control')
  mkdirSync(work, { recursive: true })
  writeFileSync(join(work, 'events.jsonl'), text)
  assert.equal(durability(root, 'export').work, 4)
  const exported = readFileSync(join(root, '.compose/history/work.json'), 'utf8')
  assert.deepEqual(JSON.parse(exported).events.map((e) => [e.operation, e.version]),
    [['offer', 1], ['accept', 2], ['execution', 3], ['execution_unavailable', 4]])
  for (const secret of [token, 'brief-private-path', 'policy-proof', 'b'.repeat(40), 'c'.repeat(64), 'issuedAttempt'])
    assert.equal(exported.includes(secret), false, 'export leaks ' + secret)
  git(root, 'add', '.compose/history')
  git(root, 'commit', '-qm', 'history')
  const bin = join(root, '..', 'private')
  assert.equal(durability(root, 'status').workEvents, 4)
  durability(root, 'backup', bin)
  const dest = clone()
  const restored = durability(dest, 'restore', bin)
  assert.ok(restored.restored >= 1)
  assert.equal(restored.workEvents, 4)
  assert.equal(readFileSync(join(dest, '.compose/data/work-control/events.jsonl'), 'utf8'), text)
  assert.equal(durability(dest, 'restore', bin).restored, 0)
  assert.equal(git(dest, 'status', '--porcelain'), '')
})

// COMP-WORK-CONTROL-1 1.2 review fix M4: the proof files travel with the journal that cites them.
function pinnedWorkspace(t) {
  const w = workspace(t)
  w.seed('ship-1')
  const req = w.request('ship-1', 'merge', 'req')
  const { evidence } = w.follow('observer', 'ship-1', req, 'refuse', refusal(w, req)).entry.change.action
  const f = fixture(t)
  const work = join(f.root, '.compose/data/work-control')
  mkdirSync(work, { recursive: true })
  writeFileSync(join(work, 'events.jsonl'), w.journal())
  cpSync(join(w.dir, 'evidence'), join(work, 'evidence'), { recursive: true })
  return { ...f, work, sha: evidence.sha256, private: join(f.root, '..', 'private') }
}
const evidenceIn = (root) => join(root, '.compose/data/work-control/evidence')
// Edit a backup and re-sign its manifest, as a backup made by an older build would look.
function editBackup(bin, change) {
  const { checksum, ...body } = JSON.parse(readFileSync(join(bin, 'manifest.json'), 'utf8'))
  change(body)
  writeFileSync(join(bin, 'manifest.json'), JSON.stringify({ ...body, checksum: hash(body) }))
}

test('backup and restore carry every pinned evidence file the work journal cites, and only those', (t) => {
  const { root, clone, work, sha, private: bin } = pinnedWorkspace(t)
  writeFileSync(join(work, 'evidence', 'f'.repeat(64)), 'nobody cites this')
  durability(root, 'backup', bin)
  assert.deepEqual(readdirSync(join(bin, 'data/work-control/evidence')), [sha])
  const dest = clone()
  durability(dest, 'restore', bin)
  assert.deepEqual(readdirSync(evidenceIn(dest)), [sha])
  assert.equal(readPinned(evidenceIn(dest), sha).toString(), 'tool-log.txt')
  assert.equal(durability(dest, 'restore', bin).restored, 0)
})

test('a missing or edited pinned file refuses the backup, and a backup without one refuses to restore', (t) => {
  const { root, clone, work, sha, private: bin } = pinnedWorkspace(t)
  const file = join(work, 'evidence', sha)
  rmSync(file)
  assert.throws(() => durability(root, 'backup', bin), /Pinned evidence missing/)
  writeFileSync(file, 'edited')
  assert.throws(() => durability(root, 'backup', bin), /Pinned evidence changed/)
  assert.equal(existsSync(bin), false)
  writeFileSync(file, 'tool-log.txt')
  durability(root, 'backup', bin)
  const name = 'data/work-control/evidence/' + sha
  editBackup(bin, (body) => { delete body.files[name] })
  const dest = clone()
  assert.throws(() => durability(dest, 'restore', bin), /Pinned evidence missing/)
  assert.equal(existsSync(join(dest, '.compose/data/work-control/events.jsonl')), false, 'nothing was installed')
  // The proof bytes identify themselves: an operator who puts the exact file back can restore.
  mkdirSync(evidenceIn(dest), { recursive: true })
  writeFileSync(join(evidenceIn(dest), sha), 'other')
  assert.throws(() => durability(dest, 'restore', bin), /Pinned evidence changed/)
  writeFileSync(join(evidenceIn(dest), sha), 'tool-log.txt')
  assert.equal(durability(dest, 'restore', bin).workEvents, 4)
})

test('restore refuses evidence no journal row cites and evidence that is not the bytes it is named for', (t) => {
  const { root, clone, sha, private: bin } = pinnedWorkspace(t)
  durability(root, 'backup', bin)
  const folder = 'data/work-control/evidence/'
  const dest = clone()
  writeFileSync(join(bin, folder, 'f'.repeat(64)), 'extra')
  editBackup(bin, (body) => { body.files[folder + 'f'.repeat(64)] = digest('extra') })
  assert.throws(() => durability(dest, 'restore', bin), /Unexpected backup path/)
  editBackup(bin, (body) => { delete body.files[folder + 'f'.repeat(64)]; body.files[folder + sha] = digest('swapped') })
  writeFileSync(join(bin, folder, sha), 'swapped')
  assert.throws(() => durability(dest, 'restore', bin), /Pinned evidence changed/)
  assert.equal(existsSync(join(dest, '.compose/data/work-control/events.jsonl')), false)
})

test('backup and restore in an ordinary project refuse and name the folder copy', (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'test-compose-durability-plain-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const action of ['backup', 'restore'])
    assert.throws(() => durability(dir, action, join(dir, 'out')), (error) => {
      assert.match(error.message, /^Expected an enrolled workspace/)
      assert.match(error.message, /copy the whole project folder, hidden files included/)
      assert.match(error.message, /docs\/install\.md in the folder that `compose --version` prints as root/)
      return true
    })
  assert.equal(existsSync(join(dir, 'out')), false)
  assert.throws(() => durability(dir), (error) => !/copy the whole/.test(error.message))
})
