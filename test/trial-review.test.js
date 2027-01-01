// Use the existing real Stratum reading. Both revisions have the same wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync,readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { reviewStore } from './helpers/lesson-review.js';
import { serve } from './helpers/lesson-server.js';

const settings = () => ({reason:'A repeat failure',correction:'Name the allowed outcomes.',reviewer:'Ruze',verifier:'Build lead',
  sampleSize:6,maxRecurrence:10,maxCostUsd:12.50,reviewOn:new Date(Date.now()+8*86400000).toISOString().slice(0,10),
  stopWhen:'Stop at the first missing report.'});

async function fixture(t) {
  const s = reviewStore();
  t.after(s.remove);
  mkdirSync(join(s.root,'.compose'));
  const {post,read} = await serve(t,s.root,s.env);
  const available = (await read()).learning.available.find(g => g.revisionId === s.ids.first);
  const baseline = randomUUID();
  const freeze = {action:'freeze',mark:baseline,source:available.source,revisionId:s.ids.first,stepId:'plan',exclusions:[]};
  assert.equal((await post(freeze)).status,200);
  const saved = async () => (await read()).learning.saved[0];
  const base = await saved();
  assert.equal(base.targets[0].revisionId,s.ids.second);
  const draft = { action:'propose-trial',mark:randomUUID(),seen:base.digest,baseline,previous:null,
    revisionId:s.ids.second,settings:settings() };
  return {s,post,saved,draft,freeze,file:join(s.root,'.compose/data/records.json')};
}

test('a trial never changes guidance and identical wording cannot be approved as a correction', async t => {
  const {s,post,saved,draft,file,freeze} = await fixture(t);
  const lesson = join(s.root,'.stratum/learn/lifecycle.jsonl');
  const original = readFileSync(lesson);
  for (const edit of [{maxCostUsd:0.001},{maxRecurrence:101},{reviewer:' '},{sampleSize:-1},{reviewOn:'2027-02-30'}]) {
    assert.equal((await post({...draft,settings:{...draft.settings,...edit}})).status,400);
  }
  assert.equal((await post({...draft,revisionId:s.ids.first})).status,409);
  assert.equal((await post({...draft,settings:{...draft.settings,reviewOn:'2026-01-01'}})).status,400);
  assert.equal((await post(draft)).status,200);
  const [trial] = (await saved()).trials;
  assert.equal(trial.state,'proposed');
  assert.match(trial.hold,/unchanged/);
  assert.ok(!trial.allowed.includes('approve'));
  const record = readFileSync(file);
  const decision = { action:'review-trial',trial:draft.mark,mark:randomUUID(),seen:trial.digest,reason:'A decision.',decision:'approve' };
  assert.equal((await post(decision)).status,409);
  assert.equal((await post(freeze)).status,200);
  assert.equal((await post(draft)).status,200);
  assert.equal((await post({...draft,settings:{...draft.settings,reviewer:'Someone else'}})).status,409);
  assert.deepEqual(readFileSync(file),record);
  const decline = {...decision,decision:'decline'};
  assert.equal((await post(decline)).status,200);
  assert.equal((await post({...decline,mark:randomUUID()})).status,409);
  assert.deepEqual(readFileSync(lesson),original);
  const [after] = (await saved()).trials;
  assert.equal(after.state,'declined');
  assert.equal(after.history[0].reason,decline.reason);
  assert.equal(after.measurement,null);
});

test('version a draft under a single writer and preserve the other reviewer’s decision', async t => {
  const {post,saved,draft,file} = await fixture(t);
  const initial = {...draft,revisionId:null};
  const writes = await Promise.all([post(initial),post({...initial,mark:randomUUID()})]);
  assert.deepEqual(writes.map(r => r.status).sort(),[200,409]);
  const [trial] = (await saved()).trials;
  assert.equal(trial.target,null);
  assert.ok(!trial.allowed.includes('approve'));
  const revision = {...draft,mark:randomUUID(),previous:trial.mark,seen:trial.digest,
    settings:{...draft.settings,correction:'Use the revised checklist.'}};
  assert.equal((await post(revision)).status,200);
  const record = readFileSync(file);
  assert.equal((await post(revision)).status,200);
  assert.deepEqual(readFileSync(file),record);
  const {trials} = await saved();
  assert.deepEqual(trials.map(t => t.state),['proposed','replaced']);
  assert.equal(trials[0].settings.correction,revision.settings.correction);
  assert.equal(trials[1].settings.correction,initial.settings.correction);
  assert.equal((await post({...revision,mark:randomUUID()})).status,409);
});
