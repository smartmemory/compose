// Real Stratum groups passed through the desktop writer, read-only transports and record store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './helpers/connect-for-test.js';
import { serve } from './helpers/lesson-server.js';
import { reviewStore } from './helpers/lesson-review.js';

async function fixture(t) {
  const s = reviewStore();
  t.after(s.remove);
  const folder = join(s.root, '.compose');
  mkdirSync(folder);
  writeFileSync(join(folder,'compose.json'), JSON.stringify({ workspaceId:'test-history',
    project:{name:'test-history',modules:[],lanes:[]},capabilities:{phaseScopedTools:true} }));
  const api = await serve(t, s.root, s.env);
  const original = await api.read();
  const sample = original.learning?.available?.find(r => r.revisionId === s.ids.first && r.stepId === 'plan');
  assert.ok(sample, 'real Stratum offers and matching unoffered rows form a selectable sample');
  const command = { action:'freeze', mark:randomUUID(), revisionId:s.ids.first, stepId:'plan', source:sample.source,
    exclusions:[{runId:s.ids.failed, reason:'Test runner was offline.'}] };
  return { ...api, s, sample, command, file:join(folder,'data','records.json') };
}

test('preserve the exact original result, denominator and reason through refresh, CLI and reviewer MCP', async t => {
  const { post, read, command, sample, s, file } = await fixture(t);
  const lifecycle = join(s.root, '.stratum/learn/lifecycle.jsonl');
  const untouched = readFileSync(lifecycle);
  assert.equal(sample.rows.length,5);
  assert.equal(sample.rows.find(r => r.runId === s.ids.used).reportedUse.attempt,1);
  assert.deepEqual(await post(command),{ status:200,body:{saved:true,mark:command.mark,source:command.source} });
  const bytes = readFileSync(file);
  assert.deepEqual(await post(command),{ status:200,body:{saved:true,mark:command.mark,source:command.source} });
  assert.deepEqual(readFileSync(file),bytes);
  const {learning} = await read();
  assert.equal(learning.saved.length,1);
  const [record] = learning.saved;
  assert.equal(record.rows.length,5);
  assert.equal(record.rows.find(r => r.runId === s.ids.failed).outcome,'not-holding');
  assert.deepEqual(record.exclusions, command.exclusions);
  assert.deepEqual(record.counts, { total:5, excluded:1, unknown:0, known:4, recurred:1, offered:2, used:1 });
  assert.equal(record.source,command.source);
  assert.equal(record.current,true);
  assert.deepEqual(readFileSync(lifecycle),untouched);
  const env = { ...process.env, HOME:s.parent, COMPOSE_TARGET:s.root, COMPOSE_SESSION_PROFILE:'reviewer' };
  const cli = JSON.parse(execFileSync(process.execPath,[resolve('bin/compose.js'),'lesson-history'],{cwd:s.root,env}));
  assert.deepEqual(cli.learning,learning);
  const client = new Client({name:'test-cohorts',version:'1'});
  t.after(() => client.close());
  await connectForTest(t,client,new StdioClientTransport({command:process.execPath, cwd:s.parent,
    args:[resolve('server/compose-mcp.js')], env, stderr:'pipe'}));
  const result = await client.callTool({name:'get_lesson_history',arguments:{}});
  assert.deepEqual(JSON.parse(result.content[0].text).learning, learning);
  assert.deepEqual(readFileSync(file),bytes);
});

test('a desktop selection cannot inject results, reuse a request, or remove a row without a reason', async t => {
  const { post, command, sample, read, file } = await fixture(t);
  assert.equal((await post(command, { 'X-Compose-Workspace-Id':'another' })).status,409);
  assert.equal((await post(command, { 'x-compose-token':'other' })).status,401);
  const [one] = command.exclusions;
  for (const edit of [{rows:sample.rows}, {exclusions:[{...one,reason:' '}]}, {exclusions:[one,one]}]) {
    assert.equal((await post({...command,...edit})).status,400);
  }
  for (const edit of [{source:'a'.repeat(64)}, {stepId:'moved'}, {exclusions:[{...one, runId:'other'}]}]) {
    assert.equal((await post({...command,...edit})).status,409);
  }
  assert.deepEqual((await read()).learning.saved,[]);
  assert.deepEqual(await post(command),{ status:200,body:{saved:true,mark:command.mark,source:command.source} });
  assert.equal((await post({...command, exclusions:[]})).status,409);
  const store = JSON.parse(readFileSync(file));
  store.records[0].data.rows[0].outcome = 'unknown';
  writeFileSync(file, JSON.stringify(store));
  const history = await read();
  assert.equal(history.offers.length,4);
  assert.equal(history.learning.unavailable,true);
  assert.ok(!history.learning.saved?.length);
});

test('a new reading cannot revise saved membership or turn an old reply into a second comparison', async t => {
  const { post, read, command, s, file } = await fixture(t);
  const received = await Promise.all([post(command),post(command)]);
  assert.deepEqual(received.map(r => r.status),[200,200]);
  const original = readFileSync(file);
  const { renameSync } = await import('node:fs');
  renameSync(join(s.env.STRATUM_STATE_ROOT,s.ids.silent+'.json'),join(s.parent,'aside.json'));
  const current = (await read()).learning;
  assert.equal(current.saved.length,1);
  assert.equal(current.saved[0].current,false);
  assert.equal(current.saved[0].rows.length,5);
  assert.notEqual(current.available.find(r => r.revisionId === command.revisionId)?.source,command.source);
  assert.equal((await post({...command,mark:randomUUID()})).status,409);
  assert.equal((await post(command)).status,200);
  assert.deepEqual(readFileSync(file),original);
});

test('a missing outcome stays unknown and repeated steps cannot inflate a known count', async () => {
  const { sampleCounts } = await import('../lib/sample-counts.js');
  const rows = [{runId:'one',outcome:'unknown',offered:true},{runId:'two',outcome:'held',offered:false}];
  assert.deepEqual(sampleCounts(rows,[]), {total:2,excluded:0,known:1,unknown:1,offered:1,used:0,recurred:0});
  const { learningSamples } = await import('../lib/learning-samples.js');
  const id = {revisionId:'1'.repeat(64),clusterId:'2'.repeat(64),flow:'build'};
  const at = '2026-12-20T12:00:00Z';
  const first = {...id,steps:['test'],minKnown:5,from:at,to:null,others:[],
    offered:{runs:1,held:0,cameBack:0,unknown:1},without:{runs:0,held:0,cameBack:0,unknown:0}};
  const offer = {...id,...rows[0],stepId:'test',offeredAt:at};
  const input = {revisions:[id],groups:[first],offers:[offer]};
  assert.equal(learningSamples(input,'project')[0].rows.length,1);
  assert.throws(() => learningSamples({...input,offers:[offer,offer]},'project'),/Unverifiable/);
  assert.throws(() => learningSamples({...input,groups:[{...first,offered:first.without}]},'project'),/totals/);
});
