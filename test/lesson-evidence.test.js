import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { connectForTest } from './helpers/connect-for-test.js';
import { attachLessonEvidence } from '../server/lesson-evidence.js';
import { projectLessonEvidence } from '../lib/lesson-evidence.js';
import { resolveStratumBin } from '../lib/stratum-engine.js';

test('rejects foreign roots, conflicting identities and forged references and removes private fields', () => {
  const data = { schema:'stratum.lesson-evidence.v1', root:'/a', deliver:false, inline:false,
    decisions:[], issues:[], offers:[], revisions:[], private:'x' };
  assert.throws(() => projectLessonEvidence(data, '/b'), /mismatch/);
  assert(!('private' in projectLessonEvidence(data, '/a')));
  const revision = { revisionId:'a'.repeat(64), clusterId:'c'.repeat(64), flow:'plan',
    claim:'Check work', guidance:null, activeReceipt:null, origins:[] };
  data.revisions = [revision,revision];
  assert.throws(() => projectLessonEvidence(data, '/a'), /Unverifiable/);
  data.revisions.pop();
  data.offers.push({ ...revision, clusterId:'b'.repeat(64), stepId:'ship',runId:'r', at:'', outcome:'held' });
  assert.throws(() => projectLessonEvidence(data, '/a'), /Unverifiable/);
  data.offers[0].clusterId = revision.clusterId;
  assert(!('claim' in projectLessonEvidence(data, '/a').offers[0]));
  data.offers.push({...data.offers[0], outcome:'not-holding'});
  assert.throws(() => projectLessonEvidence(data, '/a'), /Duplicate/);
});

test('real Stratum decisions agree through HTTP, CLI and reviewer MCP without writing', {timeout:30000}, async t => {
  if (process.env.COMPOSE_TEST_LESSON_CLI) {
    const previous = process.env.COMPOSE_STRATUM_TS_CLI_BIN;
    process.env.COMPOSE_STRATUM_TS_CLI_BIN = process.env.COMPOSE_TEST_LESSON_CLI;
    t.after(() => {
      if (previous === undefined) delete process.env.COMPOSE_STRATUM_TS_CLI_BIN;
      else process.env.COMPOSE_STRATUM_TS_CLI_BIN = previous;
    });
  }
  const parent = realpathSync(mkdtempSync(join(tmpdir(),'test_compose_lesson_')));
  t.after(() => rmSync(parent,{recursive:true,force:true}));
  const root = join(parent,'test-history');
  const dir = join(root,'.stratum/learn');
  const flows = join(parent,'flows');
  mkdirSync(flows);
  mkdirSync(dir,{recursive:true});
  mkdirSync(join(root,'.compose'));
  writeFileSync(join(root,'.compose/compose.json'),JSON.stringify({ workspaceId:'test-history',
    project:{name:'test-history',modules:[],lanes:[]},capabilities:{phaseScopedTools:true} }));
  const decision = { kind:'retire', reason:'Changed contract', withdrawn:true,
    clusterId:'a'.repeat(64), at:'2026-01-10T01:00:00.000Z' };
  writeFileSync(join(dir,'lifecycle.jsonl'), JSON.stringify({...decision,private:'sensitive'})+'\n{');
  const env = { HOME:parent, PATH:process.env.PATH, COMPOSE_TARGET:root, COMPOSE_SESSION_PROFILE:'reviewer',
    STRATUM_STATE_ROOT:flows, COMPOSE_STRATUM_TS_CLI_BIN:resolveStratumBin('cli') };
  const app = express();
  app.use((req,res,next) => { req.workspace = { id:'test-history',root }; next(); });
  attachLessonEvidence(app);
  const server = app.listen(0,'127.0.0.1');
  t.after(() => server.close());
  await once(server,'listening');
  const url = 'http://127.0.0.1:'+server.address().port+'/api/process/lessons';
  const headers = { 'X-Compose-Workspace-Id':'test-history' };
  assert.equal((await fetch(url)).status,409);
  assert.equal((await fetch(url+'?root=other',{headers})).status,400);
  const old = process.env.STRATUM_STATE_ROOT;
  process.env.STRATUM_STATE_ROOT = flows;
  let response;
  try { response = await fetch(url,{headers}); }
  finally { if (old === undefined) delete process.env.STRATUM_STATE_ROOT; else process.env.STRATUM_STATE_ROOT = old; }
  assert.equal(response.status,200);
  assert.match(response.headers.get('cache-control'),/no-store/);
  const {workspaceId,observedAt,...history} = await response.json();
  assert.equal(workspaceId,'test-history');
  assert(Number.isFinite(Date.parse(observedAt)));
  assert.deepEqual(history.decisions,[decision]);
  assert.deepEqual(history.issues,['invalid-decisions']);
  assert(!('root' in history));
  const cli = execFileSync(process.execPath,[resolve('bin/compose.js'),'lesson-history'],{cwd:root,env});
  assert.deepEqual(JSON.parse(cli),history);
  const client = new Client({name:'test-lesson-history', version:'1'});
  t.after(() => client.close());
  await connectForTest(t, client, new StdioClientTransport({command:process.execPath, cwd:parent,
    args:[resolve('server/compose-mcp.js')], env, stderr:'pipe'}));
  const result = await client.callTool({ name:'get_lesson_history', arguments:{} });
  assert.deepEqual(JSON.parse(result.content[0].text),history);
  assert.deepEqual(readdirSync(dir),['lifecycle.jsonl']);
  assert.deepEqual(readdirSync(flows),[]);
});
