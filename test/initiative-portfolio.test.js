import './helpers/git-env-scrub.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import express from 'express';
import { attachInitiativePathsRoutes } from '../server/initiative-paths-routes.js';
import { attachReader } from '../server/roadmap-reader.js';
import { put } from './fixtures/initiative-paths/build-world.js';

test('a held initiative resolves exact files in open workspaces and detects planning-only edits', async t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(),'test_compose_ip_')));
  const root = join(home, 'home'), peer = join(home, 'peer');
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = code => 'docs/features/' + code + '/feature.json';
  const record = (code, extra = {}) => ({ code, status:'PLANNED', description:code, ...extra });
  const config = {sources: [{name:'docs',repo:root,refs:[]},{name:'other',repo:peer,refs:[]}],
    trees:[{ name:'Scope',roots:['A-1','B-1','DUP-1'] }]};
  put(root, { '.compose/initiative-graph.json':config, [file('A-1')]:record('A-1'), [file('DUP-1')]:record('DUP-1') });
  put(peer, { [file('B-1')]:record('B-1'), [file('DUP-1')]:record('DUP-1') });
  const app = express();
  let now = Date.now();
  app.use((req,res,next) => {req.workspace={id:'home',root};next();});
  const paths = {targetRoot:root,featuresDir:join(root,'docs/features'),opsRoot:join(home,'ops'),stratumRoot:join(home,'flows'),claimsDir:join(home,'claims')};
  attachInitiativePathsRoutes(app, { deps:{ paths:()=>paths, now:()=>now } });
  attachReader(app,{resolveKnownWorkspace:id=>id==='peer' ? {root:peer} : null,comparisonBindings:()=>[{id:'peer',root:peer}]});
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const get = path => fetch('http://127.0.0.1:' + server.address().port + '/api/' + path,
    {headers:{'X-Compose-Workspace-Id':'home'}});
  const live = await get('initiative-paths');
  const token = live.headers.get('x-compose-initiative-revision');
  const body = await live.json();
  assert.equal(body.state, 'ready');
  assert.ok(body.entries['B-1']);
  assert.ok(!JSON.stringify(body).includes(home));
  const {cut}=await (await get('roadmap/reader')).json();
  const request = (compare, rev = token) => get('roadmap/reader/' +
    (compare ? 'comparison?peers=peer&' : 'composition?') + 'cut=' + cut + '&reading=' + rev);
  assert.equal((await request(false,'bad')).status,400);
  const local = await request(false);
  assert.equal(local.status,200);
  const first = await local.json();
  assert.equal(first.initiative.entries['A-1'].match.workspace,'home');
  assert.equal(first.initiative.entries['B-1'].reason,'missing');
  assert.equal(first.initiative.entries['DUP-1'].reason,'ambiguous');
  const both = await (await request(true)).json();
  assert.deepEqual(both.initiative.entries['B-1'].match,{workspace:'peer', id:'B-1'});
  assert.ok(!JSON.stringify(both).includes(home));
  put(peer, { [file('B-1')]:record('B-1',{planningFactors:{version:1,remainingMinutes:35}}) });
  const later = await (await request(true)).json();
  assert.equal(later.initiative.entries['B-1'].reason,'changed');
  assert.equal(later.initiative.entries['B-1'].match,undefined);
  // A configured parent uses the same evidence and cannot claim a child.
  put(root, { '.compose/roadmap.json':{workspaces:[{id:'peer'}],integrationItems:['A-1']} });
  const parent = await (await request(false)).json();
  assert.equal(parent.initiative.entries['A-1'].match.workspace,'home');
  assert.equal(parent.initiative.entries['B-1'].reason,'changed');
  assert.equal(parent.peers,undefined);
  assert.equal((await request(true)).status,400);
  now += 3600001;
  assert.equal((await request(false)).status,410);
  assert.equal((await request(true)).status,410);
  assert.equal((await get('roadmap/reader/composition?cut='+cut)).status,200);
});
