/**
 * launch-scope.test.js — COMP-LAUNCH-SCOPE-1: the Launch routes run only the ops launcher, with an argv built from server reads,
 * and pass its refusal through verbatim. Stub launchers only: an injected `run` (counts calls) and, for the no-shell proof, stub
 * Python scripts run through the real execFile path. Never a real job.
 */
import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const bytesOf = path => createHash('sha256').update(readFileSync(path)).digest('hex');
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertSafeArgv, briefHeader, buildArgv, FORBIDDEN_FLAGS, labelFor, parseLauncherResult, parseTarget, unitEntry, waveStepState,
} from '../lib/launch-scope.js';
import * as scope from '../lib/launch-scope.js';
import { attachLaunchScopeRoutes, launchConfig, loadLaunchables, runFile } from '../server/launch-scope-routes.js';
import { resolveProcessSources } from '../server/process-routes.js';

const BRIEF = (extra = '') => `# U: a test unit\n\nmodel: sonnet\nwork-kind: author\n${extra}\n## Files\n- x\n`;
const TOKEN = 't0ken';

function makeOps(root) {
  const ops = join(root, 'ops'); const units = join(ops, 'units'); const queues = join(ops, 'queues');
  const scripts = join(root, 'scripts'); const claims = join(root, 'claims'); const flows = join(root, 'flows');
  for (const d of [units, queues, scripts, claims, flows]) mkdirSync(d, { recursive: true });
  const unit = (id, brief) => { mkdirSync(join(units, id), { recursive: true }); if (brief != null) writeFileSync(join(units, id, 'brief.md'), brief); };
  unit('READY-1', BRIEF());
  unit('NOMODEL-1', '# no model\n\nwork-kind: author\n\n## Files\n');
  unit('NOBRIEF-1', null);
  unit('DONE-1', BRIEF());
  mkdirSync(join(root, 'elsewhere')); writeFileSync(join(root, 'elsewhere', 'brief.md'), BRIEF());
  symlinkSync(join(root, 'elsewhere'), join(units, 'LINKDIR-1')); unit('LINKBRIEF-1', null); symlinkSync(join(root, 'elsewhere', 'brief.md'), join(units, 'LINKBRIEF-1', 'brief.md'));
  unit('RAN-1', BRIEF()); writeFileSync(join(units, 'RAN-1', 'ran-sonnet.job.json'), '{}');
  unit('WAVEU-1', BRIEF('wave: W-1'));
  unit('WAVEU-2', BRIEF('wave: W-1'));
  mkdirSync(join(units, 'W-1'));
  writeFileSync(join(units, 'W-1', 'wave.stratum.yaml'), 'version: 1\nflows:\n  wave:\n    steps:\n      - id: s1\n        do: "BUILD unit=WAVEU-1 brief=units/WAVEU-1/brief.md"\n      - id: s2\n        do: "BUILD unit=WAVEU-2 brief=units/WAVEU-2/brief.md"\n        after: [s1]\n');
  writeFileSync(join(claims, 'W-1.json'), JSON.stringify({ run_id: 'run-1', claims: {} }));
  writeFileSync(join(flows, 'run-1.json'), JSON.stringify({ status: 'running', steps: { s1: { status: 'ready', dispatchToken: 'tok' }, s2: { status: 'pending' } } }));
  const ready = { state: 'ready', dispatched_at: null, title: 'T' };
  writeFileSync(join(queues, 'lead-x-units.json'), JSON.stringify({ units: {
    'READY-1': ready, 'RAN-1': ready, 'LINKDIR-1': ready, 'LINKBRIEF-1': ready, 'NOMODEL-1': ready, 'NOBRIEF-1': ready, 'WAVEU-1': ready, 'WAVEU-2': ready,
    'DONE-1': { state: 'landed', dispatched_at: '2026-12-01T00:00:00Z' },
  } }));
  for (const s of ['detach_job.py', 'wave_plan.py', 'cadence_list.py']) writeFileSync(join(scripts, s), '');
  const cfg = { sources: { queuesDir: queues }, python: 'py-stub', scriptsDir: scripts, unitsDir: units, queuesDir: queues, cwd: root, claimsDir: claims, stratumRoot: flows };
  return { cfg, units };
}

// 1. Pure -------------------------------------------------------------------------------------------------------------

describe('launch-scope pure', () => {
  it('reads launch lines from the brief header only, refusing values the launcher does not take', () => {
    const h = briefHeader('# Title\nmodel: opus\nwork-kind: author\neffort: high\n\n## Do\nmodel: haiku\n');
    assert.deepEqual([h.title, h.model, h.workKind, h.effort, h.problems.length], ['Title', 'opus', 'author', 'high', 0]);
    const bad = briefHeader('model: $(rm -rf ~)\nwork-kind: nuke\n');
    assert.equal(bad.model, null); assert.equal(bad.workKind, null); assert.equal(bad.problems.length, 2);
  });
  it('labels in the lane-lead shape', () => assert.equal(labelFor('COMP-LAUNCH-SCOPE-1', 'opus'), 'comp-launch-scope-opus'));
  it('a wave step is choosable only when Stratum issued it and nobody claimed it', () => {
    const run = { status: 'running', steps: { s: { status: 'ready', dispatchToken: 'x' } } };
    assert.equal(waveStepState({ claims: { run_id: 'r', claims: {} }, run, step: 's' }).choosable, true);
    assert.equal(waveStepState({ claims: { run_id: 'r', claims: { s: { status: 'launched' } } }, run, step: 's' }).choosable, false);
    assert.equal(waveStepState({ claims: null, run: null, step: 's' }).state, 'not-started');
    // A claim belongs to one hand-out of the step, as in wave_plan.py claim_step: a step given back and handed out anew is free.
    const old = (status) => waveStepState({ claims: { run_id: 'r', claims: { s: { status, token: 'w' } } }, run, step: 's' });
    assert.equal(old('failed').choosable, true);
    assert.equal(old('launched').choosable, true);
    assert.equal(waveStepState({ claims: { run_id: 'r', claims: { s: { status: 'failed', token: 'x' } } }, run, step: 's' }).choosable, false);
  });
  it('the printed command that frees a taken step runs as it stands, also from a folder with a space or a quote (C9-G08-4)', () => {
    const dir = mkdtempSync(join(tmpdir(), "wave plan's "));
    try {
      writeFileSync(join(dir, 'wave_plan.py'), 'import sys\nprint("|".join(sys.argv[1:]))\n');
      const command = scope.wavePlanCommand?.({ python: 'python3', scriptsDir: dir });
      for (const [end, flag] of [['stopped', '--failed'], ['ended', '--sha']]) {
        const line = /in the terminal: (.*")\. /.exec(scope.giveBackStep('W-1', 's1', { command, end }))?.[1];
        assert.match(execFileSync('/bin/sh', ['-c', String(line)], { encoding: 'utf8' }), new RegExp(`^done\\|W-1\\|--step\\|s1\\|${flag}\\|`));
      }
      const taken = waveStepState({ claims: { wave: 'W-1', run_id: 'r', claims: { s: { status: 'launched' } } }, run: { status: 'running', steps: {} }, step: 's', command });
      assert.ok(command && taken.why.includes(command), taken.why);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('assertSafeArgv refuses every forbidden flag and any non-allowlisted script', () => {
    const p = { python: 'py', scriptsDir: '/s' };
    const ok = ['py', '/s/detach_job.py', 'run', '--label', 'a-b'];
    assert.ok(assertSafeArgv(ok, p));
    for (const f of FORBIDDEN_FLAGS) assert.throws(() => assertSafeArgv([...ok, f, 'x'], p), /forbidden/);
    assert.throws(() => assertSafeArgv([...ok, '--owner-said-now=yes'], p), /forbidden/);
    assert.throws(() => assertSafeArgv(['py', '/s/detach_job.py', 'kill', '--label', 'a'], p), /allowlisted/);
    assert.throws(() => assertSafeArgv(['py', '/s/other.py', 'run', '--label', 'a'], p), /allowlisted/);
  });
  it('parseTarget takes a target only: extra fields (model, seat, owner quote) are refused', () => {
    const h = 'a'.repeat(64);
    assert.equal(parseTarget({ kind: 'unit', id: 'X-1', planHash: h }).ok, true);
    for (const extra of ['model', 'seat', 'ownerSaidNow', 'owner_word', 'argv', 'brief']) {
      assert.equal(parseTarget({ kind: 'unit', id: 'X-1', planHash: h, [extra]: 'v' }).ok, false, extra);
    }
    for (const id of ['X;rm -rf ~', '../x', '$(id)', 'a b', 'GTM-SOMEBODY-ASKS-1']) assert.equal(parseTarget({ kind: 'unit', id, planHash: h }).ok, false, id);
    assert.equal(parseTarget({ kind: 'unit', id: 'X-1' }).ok, false);
  });
  it('a refusal is the launcher reason verbatim; success needs the --json label', () => {
    const reason = "HOLD author launch X-1: waits for Cadence's list (passes at the next refresh, due about 05:44 CST)";
    assert.equal(parseLauncherResult({ code: 2, stdout: JSON.stringify({ refused: true, reason }), stderr: 'gate text' }).refusal.reason, reason);
    assert.equal(parseLauncherResult({ code: 1, stdout: '', stderr: 'wave W: step s1 overlaps running step s0 on Compose/src/**\n' }).refusal.reason, 'wave W: step s1 overlaps running step s0 on Compose/src/**');
    assert.deepEqual(parseLauncherResult({ code: 0, stdout: 'noise\n{"label":"x-sonnet","session":"lead-x","account":"seat2","pid":4}', stderr: '' }).job, { label: 'x-sonnet', session: 'lead-x', account: 'seat2', pid: 4 });
  });
  it('the argv for a plain unit and a wave step never holds a gate flag', () => {
    const paths = { python: 'py', scriptsDir: '/s', unitsDir: '/u', queuesDir: '/q', cwd: '/c' };
    const e = unitEntry({ id: 'A-1', row: {}, lane: 'lead-x', brief: BRIEF() });
    const argv = buildArgv(e, paths);
    assert.deepEqual(argv.slice(0, 3), ['py', '/s/detach_job.py', 'run']);
    assert.ok(!argv.some((a) => FORBIDDEN_FLAGS.includes(a)));
    const w = unitEntry({ id: 'A-2', row: {}, lane: 'lead-x', brief: BRIEF('wave: W-1'), wave: { step: 's1', state: { choosable: true } } });
    const wv = buildArgv(w, paths);
    assert.deepEqual(wv.slice(0, 7), ['py', '/s/wave_plan.py', 'launch', 'W-1', '--step', 's1', '--']);
    assert.ok(!wv.includes('--brief') && !wv.includes('--work-kind') && !wv.includes('--wave-proof'), 'wave_plan sets these itself');
  });
});

// 2. Routes ------------------------------------------------------------------------------------------------------------

describe('launch-scope routes (stub launcher)', () => {
  let root; let server; let base; let calls; let answer; let ops;
  const guard = (req, res, next) => (req.get('x-compose-token') === TOKEN ? next() : res.status(401).json({ error: 'Unauthorized' }));
  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, body: await r.json() }; };
  const post = async (body, tok = TOKEN) => {
    const r = await fetch(base + '/api/launch', { method: 'POST', headers: { 'content-type': 'application/json', 'x-compose-token': tok }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const launches = () => calls.filter((c) => !c.args[0].endsWith('cadence_list.py'));
  let held;
  beforeEach(async () => {
    held = false;
    root = mkdtempSync(join(tmpdir(), 'launch-scope-'));
    ops = makeOps(root);
    const run = async (file, args) => {
      calls.push({ file, args });
      if (args[0].endsWith('cadence_list.py') && !held) return { code: 0, stdout: JSON.stringify({decision:'pass'}), stderr:'' };
      if (args[0].endsWith('cadence_list.py')) return { code: 2, stdout: JSON.stringify({ decision: 'hold', line: `cadence_list: ${args[2]} hold: not on the list yet; next refresh due about 05:44 CST` }), stderr: '' };
      return answer;
    };
    const app = express(); app.use(express.json());
    attachLaunchScopeRoutes(app, { standalone:true, cfg: ops.cfg, run, guard, log: () => {} });
    server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    base = `http://127.0.0.1:${server.address().port}`;
  });
  afterEach(() => { server?.close(); rmSync(root, { recursive: true, force: true }); });
  beforeEach(() => { calls = []; answer = { code: 0, stdout: JSON.stringify({label:'ready-sonnet',session:'lead-x',account:'seat2',mark:'ready-sonnet:test',brief_sha256:bytesOf(join(ops.units,'READY-1','brief.md'))}), stderr: '' }; });

  it('lists ready units, launchable only with a model and work kind; the Cadence line is the gate own words', async () => {
    held = true;
    const waiting = Object.fromEntries((await get('/api/launch/list')).body.entries.map((e) => [e.id, e]))['READY-1'];
    assert.equal(waiting.hold.line, 'cadence_list: READY-1 hold: not on the list yet; next refresh due about 05:44 CST');
    assert.equal(waiting.launchable, false, 'the preview refuses a held unit, so the list does not offer it');
    assert.equal(waiting.why, waiting.hold.line);
    assert.equal((await get('/api/launch/plan?kind=unit&id=READY-1')).body.error, waiting.why);
    held = false;
    const { status, body } = await get('/api/launch/list');
    assert.equal(status, 200);
    const by = Object.fromEntries(body.entries.map((e) => [e.id, e]));
    assert.equal(by['READY-1'].launchable, true);
    assert.match(by['NOMODEL-1'].why, /names no model/);
    assert.match(by['NOBRIEF-1'].why, /no brief/);
    assert.match(by['LINKDIR-1'].why, /not a plain directory/);
    assert.match(by['LINKBRIEF-1'].why, /not a plain file/);
    assert.match(by['RAN-1'].why, /already launched before \(job ran-sonnet\)/, 'a stale ready row whose unit already ran is not offered');
    assert.equal(by['DONE-1'], undefined);
    assert.equal(by['WAVEU-1'].launchable, true); assert.equal(by['WAVEU-1'].kind, 'wave');
    assert.match(by['WAVEU-2'].why, /not issued/);
    assert.equal(launches().length, 0, 'listing starts nothing');
  });

  it('the plan starts nothing; the launch runs the planned argv once', async () => {
    const plan = await get('/api/launch/plan?kind=unit&id=READY-1');
    assert.equal(plan.status, 200);
    assert.equal(plan.body.words.command, 'detach_job.py run');
    assert.match(plan.body.request, /^[a-f0-9-]{36}$/);
    assert.equal(plan.body.feature,'READY-1');
    assert.equal(launches().length, 0, 'choosing starts nothing');
    const r = await post({ kind: 'unit', id: 'READY-1', planHash: plan.body.planHash });
    assert.equal(r.status, 200); assert.equal(r.body.job.label, 'ready-sonnet');
    assert.equal(r.body.job.mark, 'ready-sonnet:test');
    const version=bytesOf(join(ops.units,'READY-1','brief.md'));
    assert.equal(plan.body.words.briefSha256, version);
    assert.equal(plan.body.argv[plan.body.argv.indexOf('--expected-brief-sha256') + 1], version);
    assert.equal(r.body.job.briefSha256, version);
    const prior = (await get('/api/launch/list')).body.entries.find(e=>e.id==='READY-1');
    assert.equal(prior.launchable,false);
    assert.ok(prior.why.includes(plan.body.request));
    assert.equal(launches().length, 1);
    assert.equal(launches()[0].file, 'py-stub');
    assert.deepEqual(launches()[0].args, plan.body.argv);
  });

  it('a wave step launches through wave_plan.py launch', async () => {
    const plan = await get('/api/launch/plan?kind=wave&wave=W-1&step=s1');
    assert.equal(plan.status, 200);
    const version=bytesOf(join(ops.units,'WAVEU-1','brief.md'));
    const flag=plan.body.argv.indexOf('--expected-brief-sha256');
    assert.ok(flag > plan.body.argv.indexOf('--'));
    assert.equal(plan.body.argv[flag+1], version);
    answer.stdout=JSON.stringify({label:'waveu-sonnet',session:'lead-x',brief_sha256:version});
    assert.equal((await post({ kind: 'wave', wave: 'W-1', step: 's1', planHash: plan.body.planHash })).status,200);
    assert.deepEqual(launches()[0].args.slice(0, 5), [join(ops.cfg.scriptsDir, 'wave_plan.py'), 'launch', 'W-1', '--step', 's1']);
    assert.equal((await get('/api/launch/plan?kind=wave&wave=W-1&step=s2')).status, 409, 'an unissued step has no plan');
  });

  it('a combined parent cannot use standalone launch even for an earlier preview', async () => {
    const preview = await get('/api/launch/plan?kind=unit&id=READY-1');
    assert.equal(preview.status, 200);
    mkdirSync(join(root, '.compose'), { recursive: true });
    writeFileSync(join(root, '.compose/roadmap.json'), JSON.stringify({ workspaces: [{ id: 'child' }] }));
    const held = await post({ kind: 'unit', id: 'READY-1', planHash: preview.body.planHash });
    assert.notEqual(held.status, 200);
    assert.match(JSON.stringify(held.body), /bound roadmap/);
    assert.equal(calls.filter(c => c.args[0].endsWith('detach_job.py')).length, 0);
  });

  const choose = async () => ({kind:'unit', id:'READY-1', planHash:(await get('/api/launch/plan?kind=unit&id=READY-1')).body.planHash});
  // A start whose end is not known is refused at the preview already, with what to check and the way on.
  const refusedPreview = async () => {
    const plan = await get('/api/launch/plan?kind=unit&id=READY-1');
    assert.equal(plan.status, 409);
    assert.match(plan.body.error, /Look for it in Fleet[^]*choose "It does not run" at this start/);
  };
  it('checks holds at preview and again before launch',async()=>{
    const chosen=await choose();
    held=true;
    assert.equal((await get('/api/launch/plan?kind=unit&id=READY-1')).status,409);
    assert.equal((await post(chosen)).status,409);
    assert.equal(launches().length,0);
  });
  it('binds the entire brief, even when only the last line changes',async()=>{
    const path=join(ops.units,'READY-1','brief.md');
    const text=BRIEF()+'x'.repeat(70000);
    writeFileSync(path,text);
    const chosen=await choose();
    writeFileSync(path,text+'change');
    assert.equal((await post(chosen)).status,409);
    assert.equal(launches().length,0);
  });
  it('preserves BOM, Unicode and CRLF in the approved version and rejects invalid UTF-8', async () => {
    const file = join(ops.units,'READY-1','brief.md');
    writeFileSync(file,'\ufeff' + BRIEF().replaceAll('\n','\r\n') + 'café');
    const plan = await get('/api/launch/plan?kind=unit&id=READY-1');
    assert.equal(plan.body.words.briefSha256,bytesOf(file));
    writeFileSync(file,Buffer.concat([readFileSync(file),Buffer.from([255])]));
    assert.notEqual((await get('/api/launch/plan?kind=unit&id=READY-1')).status,200);
    assert.equal(launches().length,0);
  });
  for (const digest of [undefined,'0'.repeat(64)]) it('holds a success with ' + (digest ? 'different' : 'missing') + ' bytes', async () => {
    answer.stdout=JSON.stringify({label:'ready-sonnet',session:'lead-x',brief_sha256:digest});
    const target=await choose();
    assert.match((await post(target)).body.error,/Brief version unconfirmed/);
    assert.equal((await post(target)).status,409);
    await refusedPreview();
    assert.equal(launches().length,1);
  });
  it('binds the whole wave and its issued step',async()=>{
    const plan=await get('/api/launch/plan?kind=wave&wave=W-1&step=s1');
    const path=join(ops.units,'W-1','wave.stratum.yaml');
    writeFileSync(path,readFileSync(path,'utf8')+'# changed');
    assert.equal((await post({kind:'wave',wave:'W-1',step:'s1',planHash:plan.body.planHash})).status,409);
    assert.equal(launches().length,0);
  });
  it('replays a receipt and blocks a second start with another approval',async()=>{
    const a=await choose(), b=await choose();
    const first=await post(a);
    assert.equal(first.status,200);
    assert.deepEqual(await post(a),first);
    assert.equal((await post(b)).status,409);
    assert.equal(launches().length,1);
  });
  it('leaves unmatched launcher output pending even after a fresh preview',async()=>{
    answer.stdout=JSON.stringify({label:'other',session:'lead-x'});
    const a=await choose();
    assert.equal((await post(a)).status,409);
    assert.equal((await post(a)).status,409);
    await refusedPreview();
    assert.equal(launches().length,1);
  });
  describe('a unit whose own prerequisites are not finished', () => {
    const queue = (units, lane = 'lead-x') => writeFileSync(join(ops.cfg.queuesDir, lane + '-units.json'), JSON.stringify({ units }));
    const ready = { state: 'ready', dispatched_at: null, title: 'T' };
    const listed = async () => (await get('/api/launch/list')).body.entries.find((e) => e.id === 'READY-1');
    const refused = async (words) => {
      const entry = await listed();
      assert.equal(entry.launchable, false);
      assert.match(entry.why, words);
      const plan = await get('/api/launch/plan?kind=unit&id=READY-1');
      assert.equal(plan.status, 409);
      assert.match(plan.body.error, words);
      assert.equal(launches().length, 0);
    };
    it('is not offered or previewed, and names each one it waits for', async () => {
      queue({ 'READY-1': { ...ready, depends_on: ['BASE-1', 'BASE-2'] }, 'BASE-1': { state: 'dispatched', title: 'The base' }, 'BASE-2': { landed_at: '2026-12-01T00:00:00Z' } });
      await refused(/Waits for BASE-1 "The base" \(not finished yet\)$/);
    });
    it('treats one that is not found, filed twice or unreadable as unknown, never as none', async () => {
      queue({ 'READY-1': { ...ready, depends_on: 'NOWHERE-1' } });
      await refused(/NOWHERE-1 \(not found in any queue/);
      queue({ 'READY-1': { ...ready, depends_on: ['probe:BASE-1'] }, 'BASE-1': { state: 'landed' } });
      await refused(/BASE-1 \(not found in any queue/);
      queue({ 'READY-1': { ...ready, depends_on: ['a b!'] } });
      await refused(/list of prerequisites cannot be read/);
      queue({ 'READY-1': { ...ready, deps: ['BASE-1'] }, 'BASE-1': { state: 'landed' } });
      queue({ 'BASE-1': { state: 'ready' } }, 'lead-y');
      await refused(/BASE-1 \(filed more than once/);
    });
    it('starts once they are finished, and the preview shows them', async () => {
      queue({ 'READY-1': { ...ready, depends_on: 'BASE-1, probe:BASE-2' }, 'BASE-1': { state: 'landed' } });
      queue({ 'BASE-2': { stage: 'landed' } }, 'probe');
      const plan = await get('/api/launch/plan?kind=unit&id=READY-1');
      assert.deepEqual(plan.body.words.prerequisites, [{ id: 'BASE-1', status: 'finished' }, { id: 'BASE-2', status: 'finished' }]);
      assert.equal((await post({ kind: 'unit', id: 'READY-1', planHash: plan.body.planHash })).status, 200);
      assert.equal(launches().length, 1);
    });
    it('is checked again at the approval', async () => {
      const approved = await choose();
      queue({ 'READY-1': { ...ready, depends_on: ['BASE-1'] }, 'BASE-1': { state: 'ready' } });
      const r = await post(approved);
      assert.equal(r.status, 409);
      assert.match(r.body.error, /Waits for BASE-1/);
      assert.equal(r.body.notSubmitted, true);
      assert.equal(launches().length, 0);
    });
  });
  it('cannot treat a linked unit as standalone',async()=>{
    const a=await choose();
    writeFileSync(join(ops.cfg.queuesDir,'lead-x-units.json'),JSON.stringify({units:{'READY-1':{state:'ready',feature:'ABC'}}}));
    assert.equal((await post(a)).status,409);
    assert.equal(launches().length,0);
  });

  for (const [caseName, stdout] of [
    ['no reason', '{"refused":true}'],
    ['blank reason', '{"refused":true,"reason":"  "}'],
    ['job and refusal', '{"label":"ready-sonnet","session":"lead-x","refused":true,"reason":"busy"}'],
    ['conflicting replies', '{"label":"ready-sonnet","session":"lead-x"}\n{"refused":true,"reason":"busy"}'],
    ['truncated response', '{"refused":true,"reason":"busy"}\n{"label":'],
  ]) {
    it('holds a new start after ambiguous output with ' + caseName, async () => {
      answer = { code: 2, stdout, stderr: 'diagnostic text cannot authorize a new start' };
      const original = await choose();
      assert.equal((await post(original)).status, 409);
      assert.equal((await post(original)).status, 409);
      await refusedPreview();
      assert.equal(launches().length, 1);
    });
  }

  it('keeps a conflicting apparent success pending even on exit zero', async () => {
    answer.stdout = '{"refused":true,"reason":"busy"}\n' + answer.stdout;
    const original = await choose();
    assert.equal((await post(original)).status, 409);
    await refusedPreview();
    assert.equal(launches().length, 1);
  });

  it('a gate refusal is passed through verbatim with no retry', async () => {
    const reason = "HOLD author launch READY-1: waits for Cadence's list ... passes at the next refresh, due about 05:44 CST";
    answer = { code: 2, stdout: JSON.stringify({ refused: true, reason }), stderr: '' };
    const plan = await get('/api/launch/plan?kind=unit&id=READY-1');
    const r = await post({ kind: 'unit', id: 'READY-1', planHash: plan.body.planHash });
    assert.equal(r.status, 422); assert.equal(r.body.ok, false); assert.equal(r.body.refusal.reason, reason);
    assert.equal(launches().length, 1, 'run once, never retried');
  });

  it('a changed brief between choose and launch is refused before the launcher', async () => {
    const plan = await get('/api/launch/plan?kind=unit&id=READY-1');
    const p = join(ops.units, 'READY-1', 'brief.md');
    const was = readFileSync(p, 'utf8');
    writeFileSync(p, was.replace('model: sonnet', 'model: opus'));
    try {
      const r = await post({ kind: 'unit', id: 'READY-1', planHash: plan.body.planHash });
      assert.equal(r.status, 409); assert.match(r.body.error, /plan changed/);
    } finally { writeFileSync(p, was); }
    assert.equal(launches().length, 0);
  });

  it('unknown, hostile, private ids, bypass fields and a missing token start nothing', async () => {
    const h = 'a'.repeat(64);
    for (const [body, want] of [
      [{ kind: 'unit', id: 'NOPE-1', planHash: h }, 404],
      [{ kind: 'unit', id: 'NOMODEL-1', planHash: h }, 409],
      [{ kind: 'unit', id: 'X;rm -rf ~', planHash: h }, 400],
      [{ kind: 'unit', id: '../x', planHash: h }, 400],
      [{ kind: 'unit', id: 'COFOUNDER-TALK-1', planHash: h }, 403],
      [{ kind: 'unit', id: 'READY-1', planHash: h, ownerSaidNow: 'now' }, 400],
      [{ kind: 'unit', id: 'READY-1', planHash: h, model: 'opus' }, 400],
      [{ kind: 'unit', id: 'READY-1', planHash: h, argv: ['--owner-word', 'x'] }, 400],
      [{ kind: 'unit', id: 'READY-1', planHash: h }, 409],
    ]) assert.equal((await post(body)).status, want, JSON.stringify(body));
    assert.equal((await post({ kind: 'unit', id: 'READY-1', planHash: h }, 'wrong')).status, 401);
    assert.equal(launches().length, 0);
  });

  it('a missing launcher makes the list read-only with the cause', async () => {
    const p = join(ops.cfg.scriptsDir, 'detach_job.py');
    rmSync(p);
    try {
      const { body } = await get('/api/launch/list');
      assert.equal(body.readOnly, true);
      assert.ok(body.entries.every((e) => !e.launchable));
      assert.match(body.sources.launcher, /launcher not found at/);
    } finally { writeFileSync(p, ''); }
  });

  it('remote mode mounts nothing', () => assert.equal(attachLaunchScopeRoutes(express(), { remote: true }), false));
});

// Which work lists there are comes from the settings, never from the code (A06-N1) ----------------------------------------

describe('launch-scope work lists', () => {
  let root; let ops; let project;
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'launch-lists-')); ops = makeOps(root); project = join(root, 'project'); mkdirSync(join(project, '.compose'), { recursive: true }); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const settings = (doc) => writeFileSync(join(project, '.compose', 'compose.json'), JSON.stringify(doc));
  const read = async (env = {}) => {
    const full = { HOME: root, COMPOSE_PROCESS_QUEUES_DIR: ops.cfg.queuesDir, COMPOSE_LAUNCH_SCRIPTS_DIR: ops.cfg.scriptsDir, ...env };
    const { entries, sources } = await loadLaunchables(launchConfig(full, resolveProcessSources(full, project)), { run: null, withHolds: false });
    return { sources, ready: entries.find((e) => e.id === 'READY-1') };
  };

  it('a project that sets no other list can start its own units', async () => {
    const { sources, ready } = await read();
    assert.deepEqual([sources.stamps, ready.launchable, ready.why ?? null], ['ok', true, null]);
  });
  it('a list that is set and not there is named with the setting to change, in the data and on the unit', async () => {
    const byEnv = await read({ COMPOSE_PROCESS_EXTRA: 'side=' + join(root, 'gone.json') });
    settings({ fleet: { queues: { side: '../gone.json' } } });
    const bySettings = await read();
    for (const [got, setting] of [[byEnv, 'COMPOSE_PROCESS_EXTRA'], [bySettings, 'fleet.queues in the project settings']]) {
      const said = `The work list of side was not found. Correct or remove it in ${setting}, then start Compose again.`;
      assert.equal(got.ready.launchable, false);
      assert.ok(got.ready.why.includes(said), got.ready.why);
      assert.ok(got.sources.stamps.includes(said), got.sources.stamps);
    }
  });
  it('the project settings name a list, and the environment replaces them', async () => {
    writeFileSync(join(root, 'side.json'), JSON.stringify({ units: {} }));
    settings({ fleet: { queues: { side: '../side.json' } } });
    assert.equal((await read()).ready.launchable, true);
    const home = { HOME: root };
    assert.deepEqual(resolveProcessSources(home, project).extra.map(([lane, path]) => [lane, path]), [['side', join(root, 'side.json')]]);
    assert.deepEqual(resolveProcessSources({ ...home, COMPOSE_PROCESS_EXTRA: '' }, project).extra, []);
  });
});

// 3. No shell: the real execFile path with stub Python launchers --------------------------------------------------------

describe('launch-scope execFile path (stub python launchers)', () => {
  it('passes every argument literally: a $( ) and spaces in paths reach the stub unexpanded', async () => {
    const root = mkdtempSync(join(tmpdir(), 'launch-scope-sh $(touch PWNED) '));
    try {
      const { cfg } = makeOps(root);
      writeFileSync(join(cfg.scriptsDir, 'detach_job.py'), 'import json,sys,hashlib,pathlib\nbrief=pathlib.Path(sys.argv[sys.argv.index("--brief")+1]).read_bytes()\nprint(json.dumps({"label": "ready-sonnet", "session": "lead-x", "brief_sha256": hashlib.sha256(brief).hexdigest(), "argv": sys.argv[1:]}))\n');
      writeFileSync(join(cfg.scriptsDir, 'cadence_list.py'), 'import json\nprint(json.dumps({"decision":"pass","line":"cadence_list: pass"}))\n');
      cfg.python = 'python3';
      const app = express(); app.use(express.json());
      let seen;
      const run = async (f, a, o) => { const r = await runFile(f, a, { ...o, env: process.env }); seen = r; return r; };
      attachLaunchScopeRoutes(app, { standalone:true, cfg, run, guard: (_q, _s, n) => n(), log: () => {} });
      const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
      const base = `http://127.0.0.1:${server.address().port}`;
      try {
        const plan = await (await fetch(`${base}/api/launch/plan?kind=unit&id=READY-1`)).json();
        const r = await (await fetch(`${base}/api/launch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'unit', id: 'READY-1', planHash: plan.planHash }) })).json();
        assert.equal(r.ok, true, JSON.stringify(r));
        const echoed = JSON.parse(seen.stdout).argv;
        assert.deepEqual(echoed, plan.argv.slice(1), 'the stub got exactly the planned args');
        assert.ok(echoed.some((a) => a.includes('$(touch PWNED)')), 'the $( ) stayed literal');
        assert.equal(existsSync(join(process.cwd(), 'PWNED')) || existsSync(join(root, 'PWNED')), false, 'no shell ran it');
      } finally { server.close(); }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
