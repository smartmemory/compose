import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
import { attachLaunchScopeRoutes, launchConfig } from '../server/launch-scope-routes.js';
import { opsEvidence } from '../lib/roadmap-signals.js';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalog } from '../src/components/roadmap/reader/model.js';
import { wavePlan, learnFrom } from '../src/components/roadmap/reader/waves.js';
import { launchReview, executionLinks, entryHold, deliveryHold, occupiedKeys, resourceHold } from '../lib/roadmap-dispatch.js';
import { launchReceipts, claimStart, finishStart } from '../lib/roadmap-launch-receipts.js';
import { pickedIds } from '../src/components/roadmap/reader/navigation.js';
const row = (code, extra = {}) => ({
  id: 'p:' + code,
  project: 'p',
  product: 'suite',
  parent: 'g',
  code,
  title: code,
  status: 'PLANNED',
  commitment: 'active',
  depends_on: [],
  ...extra,
});
const plan = (features, width = 2) =>
  wavePlan(
    {
      data: { project: 'p', features },
      index: catalog(features),
      observations: { rows: [] },
      route: { width, selection: 'active' },
    },
    { entries: [], complete: true },
  );

test('waves place prerequisites first, respect limits and separate shared repositories', () => {
  const items = [
    row('A', { repositories: ['client'] }),
    row('B', { repositories: ['client'] }),
    row('C'),
    row('D', { depends_on: ['p:A', 'p:B'] }),
    row('E', { status: 'BLOCKED' }),
    row('F', { depends_on: ['unknown'] }),
  ];
  const { waves, plan: ordered } = plan(items);
  assert.deepEqual(
    waves.map((w) => w.items.map((i) => i.row.code)),
    [['A', 'C'], ['B'], ['D']],
  );
  assert.equal(ordered.blocked.length, 1);
  assert.equal(ordered.check.length, 1);
  assert.equal(plan(items, 1).waves.length, 4);
  assert.equal(waves[1].items[0].deferred, true);
  assert.ok(waves[2].items[0].reasons.includes('Waiting for prerequisites'));
});
test('an item on release hold takes no place in a wave, with the reason, and neither does work that waits for it', () => {
  const hold = { planningFactors: { version: 1, release: 'hold', remainingMinutes: 5 } };
  const items = [
    row('A', hold),
    row('B', { depends_on: ['p:A'] }),
    row('C', { depends_on: ['p:B'] }),
    row('D'),
    row('E', { planningFactors: { version: 1, release: 'clear' } }),
    row('F', { status: 'COMPLETE', ...hold }),
    row('G', { depends_on: ['p:F'] }),
  ];
  const { waves, holds, path } = plan(items, 1);
  // The free place goes to the next item, a finished item holds nobody.
  assert.deepEqual(waves.map((w) => w.items.map((i) => i.row.code)), [['D'], ['E'], ['G']]);
  assert.deepEqual(holds.map((h) => [h.row.code, h.reason]), [
    ['A', 'On release hold'],
    ['B', 'Waits for A, which is on release hold'],
    ['C', 'Waits for A, which is on release hold'],
  ]);
  assert.equal(path.columns.length, 3, 'the dependency picture keeps the held chain');
  const only = plan([row('A', hold)]);
  assert.equal(only.waves.length, 0);
  assert.equal(only.holds.length, 1);
});
test('ambiguous links, existing assignments, stale runs and controller holds never become cleared work', () => {
  const data = {
    features: [row('A'), row('B')],
    execution: {
      assignments: [
        { project: 'p', code: 'A', lane: 'web', work: 'u' },
        { project: 'p', code: 'B', lane: 'web' },
      ],
    },
  };
  const entry = { id: 'u', launchable: true, workKind: 'author' };
  const links = executionLinks(data, {
    roadmapProject: 'p',
    records: [{ work: 'other', features: ['B'], state: 'accepted' }],
  });
  assert.match(deliveryHold(data.features[1], links, []), /assignment/);
  assert.match(resourceHold('p:A', occupiedKeys(data, links, [])), /web/);
  assert.match(entryHold(entry, 'p:A', links), /Cadence/);
  entry.hold = { decision: 'pass' };
  assert.equal(entryHold(entry, 'p:A', links), null);
  const disputed = executionLinks(data, {}, [{ ...entry, roadmapId: 'B' }]);
  assert.match(entryHold(entry, 'p:A', disputed), /shared/);
  assert.match(
    deliveryHold(data.features[0], links, [{ feature: 'p:A', state: 'running', current: true, fresh: false }]),
    /Last known/,
  );
  assert.match(deliveryHold({ ...data.features[0], commitment: 'backlog' }, links, []), /approval/);
  assert.equal(deliveryHold({ ...data.features[0], planningFactors: { release: 'hold' } }, links, []), 'On release hold');
  assert.equal(deliveryHold({ ...data.features[0], ownerSays: { workspace: 'q', status: 'COMPLETE' } }, links, []), 'Status · COMPLETE');
});
test('whole groups are revision bound and never silently expand after reload', () => {
  const data = {
    revision: 'now',
    features: [row('A', { commitment: 'backlog' }), row('B'), row('C', { commitment: 'backlog', status: 'PARKED' })],
  };
  const picks = JSON.stringify({ revision: 'now', groups: ['g'] });
  assert.deepEqual([...pickedIds(picks, data)], ['p:A']);
  assert.equal(pickedIds(picks, { ...data, revision: 'later' }).size, 0);
});
test('learning uses timed outcomes within each project, withholding tiny samples and excluding failed jobs', () => {
  const index = catalog([row('A', { class: 'fix' }), row('B')]);
  const attempts = [1, 8, 3, 10].map((n) => ({ feature: 'p:A', state: 'ended', project: 'p', durationMs: n * 60000 }));
  attempts.push(
    { feature: 'p:B', state: 'ended', project: 'p', durationMs: 60000 },
    { feature: 'p:A', state: 'failed', project: 'p', durationMs: 60000 },
    { feature: 'q:A', state: 'ended', project: 'q', durationMs: 60000 },
  );
  const learned = learnFrom(attempts, index);
  assert.equal(learned.get('["p","fix"]').median, 330000);
  assert.equal(learned.get('["p",null]').median, 180000);
  assert.equal(learned.get('["q",null]').median, undefined);
});
test('a lost launch reply retains the original claim, a refusal permits a new approval, an accepted unit cannot run twice', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_start_')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const proposal = { request: 'r', lane: 'one', feature: 'p:A', unit: 'unit', digest: 'abc' };
  assert.equal(claimStart(root, proposal), null);
  assert.equal(claimStart(root, proposal).state, 'pending');
  assert.throws(() => claimStart(root, { ...proposal, request: 'two' }), /previous/);
  assert.throws(() => claimStart(root, { ...proposal, digest: 'changed' }), /changed/);
  assert.throws(() => claimStart(root, { ...proposal, request: 'lane', feature: 'p:B', unit: 'other' }), /previous/);
  finishStart(root, 'r', { state: 'refused', reason: 'no seats' });
  const next = { ...proposal, request: 'new', digest: 'def' };
  assert.equal(claimStart(root, next), null);
  const receipt = finishStart(root, 'new', { state: 'accepted', job: 'execution' });
  assert.deepEqual(claimStart(root, next), receipt);
  assert.throws(() => claimStart(root, { ...next, request: 'duplicate' }), /previous/);
  assert.equal(launchReceipts(root).length, 2);
});

test('ops elapsed time requires a verified zero exit and a positive interval', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_estimate_')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const unit = 'UNIT-1',
    label = 'check',
    mark = 'example';
  mkdirSync(join(root, unit));
  const started_ts = Math.floor(Date.now() / 1000) - 120;
  const job = {
    session: 'review',
    started_ts,
    roadmap_id: 'A',
    roadmap: { source: 'row', unit, roadmap_id: 'A' },
    exit_file: join(root, unit, label + '.exit'),
  };
  const scope = {
    origin: 'ops',
    code: 'A',
    step: 'launch',
    attempt: 1,
    responsible: 'review',
    run: createHash('sha256').update(mark).digest('hex'),
  };
  for (const code of ['stopped', 'aborted', '77', '1', '0']) {
    writeFileSync(job.exit_file, code + ' ' + (started_ts + 90));
    const proof = opsEvidence({ scope, unit, label, mark }, job, { units: root });
    assert.ok(proof.ended);
    assert.equal(proof.durationMs, code === '0' ? 90000 : undefined);
  }
});

test('execution routes bind the workspace and replay recorded decisions even after expiry without another dispatch', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_receipt_')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const saved = process.env.COMPOSE_API_TOKEN;
  const token = (process.env.COMPOSE_API_TOKEN = randomUUID());
  t.after(() => {
    if (saved === undefined) delete process.env.COMPOSE_API_TOKEN;
    else process.env.COMPOSE_API_TOKEN = saved;
  });
  const env = { HOME: root };
  const queuesDir = join(root, 'ops', 'queues');
  mkdirSync(queuesDir, { recursive: true });
  const app = express();
  app.use(express.json(), (req, res, next) => {
    req.workspace = { id: 'example', root };
    next();
  });
  attachLaunchScopeRoutes(app, { env, cfg: launchConfig(env, { queuesDir }) });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const headers = { 'Content-Type': 'application/json', 'X-Compose-Workspace-Id': 'example', 'x-compose-token': token };
  const url = 'http://127.0.0.1:' + server.address().port + '/api/roadmap/execution';
  const body = {
    workspace: 'example',
    revision: 'old',
    feature: 'app:A',
    unit: 'TEST-1',
    request: 'one',
    expires: 1,
    digest: 'review',
  };
  const post = (change = {}, h = headers) =>
    fetch(url + '/start', { method: 'POST', headers: h, body: JSON.stringify({ ...body, ...change }) });
  assert.equal((await post({}, {})).status, 401);
  assert.equal((await post({}, { ...headers, 'X-Compose-Workspace-Id': 'other' })).status, 409);
  const expired = await (await post()).json();
  assert.match(expired.error, /expired/);
  assert.equal(expired.notSubmitted, true);
  claimStart(root, body);
  assert.equal((await (await post()).json()).state, 'pending');
  assert.equal((await post({ unit: 'TEST-2' })).status, 409);
  assert.equal((await post({ argv: [] })).status, 409);
  finishStart(root, body.request, { state: 'refused', reason: 'hold' });
  assert.equal((await (await post()).json()).state, 'refused');
  const result = await (await fetch(url, { headers })).json();
  assert.equal(result.receipts.length, 1);
  assert.equal(result.receipts[0].reason, 'hold');
});

test('a disputed queue-only link explains the feature hold without authorizing a start', () => {
  const features = [row('ONE')],
    data = { project: 'p', features };
  const disputes = [
    {
      id: 'WORK',
      occurrences: [
        { targets: ['ONE'], state: 'landed' },
        { targets: ['ONE'], state: 'ready' },
      ],
    },
  ];
  const links = executionLinks(data, {}, [], disputes);
  assert.deepEqual(links.conflicts.get('p:ONE'), disputes);
  assert.equal(links.byWork.has('WORK'), false);
  const { waves } = wavePlan(
    { data, index: catalog(features), observations: { rows: [] }, route: { selection: 'active' } },
    { entries: [], complete: true, disputes },
  );
  assert.deepEqual(waves[0].items[0].reasons, ['Duplicate queue identity']);
});

test('a proposed wave respects the current concurrency setting and records fallback separately', async (t) => {
  const {waveLimit} = await import('../server/roadmap-dispatch.js');
  const {waveWidth} = await import('../src/components/roadmap/reader/waves.js');
  const root = mkdtempSync(join(tmpdir(),'test_compose_wave_limit_'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const config = join(root,'limits.json');
  const limit = () => waveLimit({cfg:{scriptsDir:root},env:{CADENCE_LIST_CONFIG:config}});
  assert.deepEqual(await limit(),{max:3,source:'default'});
  writeFileSync(config,JSON.stringify({wave_concurrency:12}));
  const reading={waveLimit:await limit()};
  assert.equal(waveWidth({width:'32'},reading),12);
  assert.equal(waveWidth({width:'2'},reading),2);
  assert.equal(waveWidth({width:'32'},null),3);
  const features=Array.from({length:20},(_,i)=>row('C'+i));
  assert.deepEqual(plan(features,32).waves.map(w=>w.items.length),[3,3,3,3,3,3,2]);
  writeFileSync(config,JSON.stringify({wave_concurrency:-2}));
  assert.deepEqual(await limit(),{max:3,source:'default'});
});

test('the launcher limit knows how many wave steps run, and does not guess when a record cannot be read', async (t) => {
  const { waveLimit } = await import('../server/roadmap-dispatch.js');
  const { startBound } = await import('../src/overview/initiativeAvailability.js');
  const root = mkdtempSync(join(tmpdir(), 'test_compose_wave_running_'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (name, value) => writeFileSync(join(root, name), typeof value === 'string' ? value : JSON.stringify(value));
  const claimsDir = join(root, 'claims'), stratumRoot = join(root, 'runs');
  put('cadence_list.json', { wave_concurrency: 4 });
  const limit = () => waveLimit({ cfg: { scriptsDir: root, claimsDir, stratumRoot }, env: {} });
  assert.equal((await limit()).running, 0, 'no wave has ever run here');
  mkdirSync(claimsDir); mkdirSync(stratumRoot);
  put('claims/W-1.json', { wave: 'W-1', run_id: 'run-00001', claims: { a: { token: 'A' }, b: { token: 'old' }, c: { token: 'C' } } });
  put('claims/W-2.json', { wave: 'W-2', run_id: 'run-gone1', claims: { a: { token: 'A' } } });
  put('runs/run-00001.json', { status: 'running', steps: {
    a: { status: 'running', dispatchToken: 'A' }, b: { status: 'ready', dispatchToken: 'B' }, c: { status: 'succeeded', dispatchToken: 'C' } } });
  const waveLimitNow = await limit();
  assert.deepEqual(waveLimitNow, { max: 4, source: 'configured', running: 1 });
  assert.equal(startBound({ free: 9, max: 9 }, { total: 9, clear: 9, waveSteps: 9 }, waveLimitNow).most, 3);
  put('claims/W-3.json', { claims: { bad: {} } });
  assert.equal((await limit()).running, undefined, 'a malformed claim cannot be counted');
  put('claims/W-3.json', '{ not finished');
  assert.equal((await limit()).running, undefined, 'invalid JSON cannot mean zero running');
  writeFileSync(claimsDir + '/W-3.json', '');
  assert.deepEqual(await limit(), { max: 4, source: 'configured' }, 'an interrupted write also leaves usage unknown');
});

test('critical work and what it waits for come before other items, whatever their column', () => {
  const others = Array.from({ length: 6 }, (_, i) => row('N' + i));
  const features = [...others, row('ROOT'), row('SIDE'), row('CRIT', { priority: 'P1', depends_on: ['p:ROOT', 'p:SIDE'] }), row('END', { depends_on: ['p:CRIT'] })];
  const { path, waves } = plan(features, 3);
  assert.ok(path.critical.has('p:CRIT'));
  const codes = waves.map((w) => w.items.map((i) => i.row.code));
  assert.ok(codes[0].includes('ROOT') && codes[0].includes('SIDE'), JSON.stringify(codes));
  assert.deepEqual([codes[1][0], codes[2][0]], ['CRIT', 'END']);
  assert.equal(codes.flat().length, features.length);
});

test('the bound on starts is true for every combination of slots, holds, seats and wave places', async () => {
  const { startBound, startWords } = await import('../src/overview/initiativeAvailability.js');
  const upTo = (n) => Array.from({ length: n + 1 }, (_, i) => i);
  // The truth by counting: a start takes a slot, a step of a wave also a wave place. Then every hidden seat state only lowers it.
  for (const free of upTo(4)) for (const clear of upTo(4)) for (const waveSteps of upTo(clear)) for (const running of [undefined, ...upTo(4)]) {
    const { most, beside } = startBound({ free, max: 4 }, { total: 4, clear, waveSteps }, { max: 3, running });
    let truth = 0;
    for (const steps of upTo(waveSteps)) for (const units of upTo(clear - waveSteps))
      if (steps + units <= free && steps <= Math.max(0, 3 - (running ?? 0))) truth = Math.max(truth, steps + units);
    assert.equal(most, truth, JSON.stringify({ free, clear, waveSteps, running }));
    if (most > 0) assert.match(beside.join(), /which seat each free slot is on.*reservations/);
  }
  assert.equal(startBound({ free: 2, max: 4, spent: true }, { total: 2, clear: 2, waveSteps: 0 }).most, 2, 'a seat may be missing from the reading');
  assert.equal(startBound({ free: null, gap: 'x' }, { total: 2, clear: 2, waveSteps: 0 }).most, null);
  assert.equal(startBound({ free: 2, max: 4 }, null).most, null);
  assert.equal(startBound({ free: 0, max: 4 }, null).most, 0);
  assert.match(startWords(startBound({ free: 1, max: 4 }), ['more job', 'more jobs']), /^At most 1 more job can start now, maybe fewer\. 1 of 4 slots free\.$/);
});

test('planning factors separate simultaneous file or person use without changing dispatch authority', () => {
  const item = (id, factors, product = 'suite') => row(id, {product, planningFactors: { version: 1, ...factors }});
  const items = [item('A',{people:['Jules'],files:['app/a']}),item('B',{people:['jules']}),
    item('C',{files:['app/a']}),item('D',{files:['app/a']},'other')];
  const {waves} = plan(items,4);
  assert.deepEqual(waves.map(w=>w.items.map(i=>i.row.code)),[['A','D'],['B','C']]);
  assert.deepEqual(waves[1].items.map(i=>i.conflicts),[['person jules'],['file suite/app/a']]);
  assert.equal(waves.flatMap(w=>w.items).every(i=>!i.constraints.size),true);
});

test('a Portfolio review keeps exact qualified selections, prerequisites and an empty missing draft', () => {
  const features = [row('A'), row('B',{ depends_on: ['p:A'] }), row('C')];
  const check = ownerIds => wavePlan({
    data: {project:'p',features}, index: catalog(features), observations: { rows: [] },
    route: {width: 3, selection:'shortlist',ownerIds},
  }, {entries:[],complete:true});
  for (const ids of [undefined, new Set(), new Set(['B']), new Set(['other:B'])]) {
    assert.equal(check(ids).plan.total, 0);
    assert.equal(check(ids).waves.length, 0);
  }
  const result = check(new Set(['p:B']));
  assert.equal(result.plan.total, 1);
  assert.equal(result.path.outside, 1);
  assert.deepEqual(result.waves.flatMap(w => w.items.map(i => i.row.id)), ['p:A','p:B']);
});

test('lookup by request survives restart, ignores queue availability, and never invents a refusal', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_start_lookup_')));
  t.after(() => rmSync(root, {recursive:true,force:true}));
  const ledger = join(root,'.compose','data','roadmap-starts');
  const proposal = { workspace:'example', unit:'TEST-1', feature:'app:A', request:randomUUID(), digest:'private', label:'job', lane:'build' };
  const address = '/api/roadmap/execution/status?request=';
  const launch = async () => {
    const app = express();
    app.use((req,res,next) => { req.workspace={id:'example',root}; next(); });
    const env = { HOME:root };
    attachLaunchScopeRoutes(app,{env,cfg:launchConfig(env,{queuesDir:join(root,'missing','queues')})});
    const server = app.listen(0,'127.0.0.1');
    await new Promise(resolve=>server.once('listening',resolve));
    t.after(()=>server.close());
    return {
      get: (id=proposal.request,workspace='example')=>fetch('http://127.0.0.1:'+server.address().port+address+id,
        {headers:{'X-Compose-Workspace-Id':workspace}}),
      close: ()=>new Promise(resolve=>server.close(resolve)),
    };
  };
  const first = await launch();
  assert.equal((await (await first.get()).json()).state,'unknown');
  for (const id of ['', '../bad', 'one&request=two', 'one&workspace=other']) assert.equal((await first.get(id)).status,400);
  assert.equal((await first.get('one','other')).status,409);
  claimStart(root,proposal);
  const pending = await first.get();
  assert.equal(pending.headers.get('cache-control'),'no-store');
  assert.equal((await pending.json()).state,'pending');
  await first.close();
  assert.throws(()=>finishStart(root,proposal.request,{state:'refused'}),/Invalid launch outcome/);
  assert.throws(()=>finishStart(root,proposal.request,{state:'accepted',job:'job',session:'different'}),/Invalid launch outcome/);
  finishStart(root,proposal.request,{state:'accepted',job:'job',session:'build',account:'private'});
  const second = await launch();
  const reply = await (await second.get()).json();
  assert.equal(reply.receipt.request,proposal.request);
  assert.equal(reply.receipt.state,'accepted');
  assert.equal(reply.receipt.job,'job');
  assert.equal(JSON.stringify(reply).includes('private'),false);
  assert.equal(launchReceipts(root).length,1);
  writeFileSync(join(ledger,'restore.pending'),'hold');
  assert.equal((await (await second.get()).json()).state,'unknown');
  rmSync(join(ledger,'restore.pending'));
  const {hash} = await import('../lib/roadmap-journal.js');
  writeFileSync(join(ledger, hash('unrelated')+'.claim'),'{');
  assert.equal((await (await second.get()).json()).state,'accepted');
  writeFileSync(join(ledger,hash(proposal.request)+'.claim.result'),JSON.stringify({state:'refused',request:'other'}));
  assert.equal((await second.get()).status,409);
  assert.throws(()=>launchReceipts(root));
});

test('an enrolled task is import evidence and cannot grant a launch link or restore a revoked assignment', () => {
  const data = {
    enrollment:{project:'p'}, features:[row('A'),row('B')],
    tasks:[
      {parent:'p:A',units:['candidate'],decision:'no explicit filing or brief link'},
      {parent:'p:A',units:['shared','held'],decision:'shared unit'},
      {parent:'p:A',units:['removed'],decision:'verified'},
      {parent:'p:A',units:['approved'],decision:'verified'},
      {parent:'p:A',units:['legacy']},
    ],
    execution:{assignments:[{project:'p',code:'A',work:'approved'}]},
  };
  const links = executionLinks(data);
  assert.deepEqual([...links.byWork.keys()],['approved']);
  assert.deepEqual([...links.byFeature.get('p:A')],['approved']);
  const filed = id => ({id,launchable:true,workKind:'review'});
  for (const id of ['candidate','shared','held','removed','legacy'])
    assert.match(entryHold(filed(id),'p:A',links),/Missing or shared/);
  assert.equal(entryHold(filed('approved'),'p:A',links),null);
  const changed = executionLinks(data,{},[{...filed('approved'),roadmapId:'B'}]);
  assert.match(entryHold(filed('approved'),'p:A',changed),/Missing or shared/);
  const standalone = executionLinks({features:data.features,tasks:[{parent:'p:A',units:['native']}]});
  assert.equal(entryHold(filed('native'),'p:A',standalone),null);
});

test('the assignment audit keeps partial queue references and duplicates separate from assignments', async () => {
  const {checkAssignments} = await import('../scripts/check-roadmap-assignments.mjs');
  const data = { enrollment:{project:'p'}, features:[row('A')], tasks:[{parent:'p:A',units:['candidate']}],
    execution:{assignments:[{project:'p',code:'A',work:'approved'}]} };
  const report = checkAssignments(data,{units:[{id:'candidate',feature:['A']},{id:'approved',roadmap_id:'p:A'},
    {id:'approved',feature:'B'},{id:'unknown'},{},null]});
  assert.deepEqual(report,{assignedUnits:1, sharedAssignments:0, importRows:1,heldAtImport:1,
    queue:{rows:5,skipped:1,duplicateIds:1,missingIds:1,noFeature:2,explicit:3,assigned:2,matched:1,unmatchedDeclaration:1,assignmentToReview:1}});
  assert.throws(()=>checkAssignments(data,{}),/queue/);
});

test('a copy that is out of date holds people and files, and is named before a start, by the status its own project gives', () => {
  const row = (id, status, says) => ({ id, status, depends_on: [], planningFactors: { people: ['Ann'] }, ownerSays: { workspace: 'desk', status: says } });
  const data = { features: [row('A', 'IN_PROGRESS', 'COMPLETE'), row('B', 'PLANNED', 'IN_PROGRESS')], references: [] };
  const occupancy = occupiedKeys(data, executionLinks(data), []);
  assert.deepEqual([...occupancy.active], ['B']);
  const review = launchReview(data, { id: 'C', depends_on: ['A'], planningFactors: { people: ['Ann'] } }, occupancy.active);
  assert.deepEqual(review.prerequisites, [{ id: 'A', status: 'COMPLETE' }]);
  assert.deepEqual(review.overlaps.map((o) => o.id), ['B']);
});

test('launch review uses wave planning keys and distinguishes an advisory overlap from a resource hold', () => {
  const target = row('A', { depends_on:['p:Done'], planningFactors:{people:['Kim'],files:['src/page.js']} });
  const source = row('B', {planningFactors:{people:['KIM'],files:['src/page.js']}});
  const other = row('C',{product:'other',status:'PARTIAL',planningFactors:{files:['src/page.js']}});
  const data = {features:[target, source, other], references:[{id:'p:Done',status:'LANDED'}]};
  const review = attempts => {
    const occupancy = occupiedKeys(data, executionLinks(data), attempts);
    assert.equal(resourceHold(target.id,occupancy),null);
    return launchReview(data,target,occupancy.active);
  };
  const initial = review([]);
  assert.deepEqual(initial.prerequisites,[{id:'p:Done',status:'LANDED'}]);
  assert.deepEqual(initial.overlaps,[]);
  const active = review([{feature:source.id,state:'running',current:true}]);
  assert.deepEqual(active.overlaps,[{id:'p:B', shared:['person kim','file suite/src/page.js']}]);
  assert.deepEqual(active.people,['Kim']);
  assert.deepEqual(active.files,['src/page.js']);
});
