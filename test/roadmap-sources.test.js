import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { once } from 'node:events';
import { WorkspaceRuntime } from '../server/workspace-runtime.js';
import { portfolioSources } from '../server/roadmap-sources.js';
import { createWorkspaceMiddleware } from '../server/workspace-middleware.js';
import { attachLocalReader, attachReader } from '../server/roadmap-reader.js';

test('a local Portfolio source can be compared and included without opening an editor or seeding data', async t => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'test_roadmap_sources_')));
  const app = express();
  const runtime = new WorkspaceRuntime(null);
  let server;
  t.after(() => {
    server?.closeAllConnections();
    server?.close();
    runtime.close();
    rmSync(tmp, { recursive:true, force:true });
  });
  const project = (path, code) => {
    const dir = join(path, 'docs/features', code);
    mkdirSync(dir, {recursive:true});
    writeFileSync(join(dir,'feature.json'), JSON.stringify({code, description:code, status:'PLANNED'}));
    return path;
  };
  const home = project(join(tmp,'home'),'HOME-1');
  const peer = project(join(tmp,'peer'),'OTHER-1');
  runtime.bind(home);
  for (const bad of ['', '{}', '["relative"]', '[""]', '[false]', JSON.stringify(Array(64).fill(peer))])
    assert.throws(() => portfolioSources(runtime,bad));
  const options = portfolioSources(runtime,JSON.stringify([peer,peer,home]));
  assert.equal(options.comparisonBindings().length,2);
  assert.equal(runtime.resolveKnownWorkspace('peer'),null);
  assert.deepEqual(runtime.comparisonBindings(),[{id:'home',root:home}]);
  app.use(createWorkspaceMiddleware({resolveKnownWorkspace:id=>runtime.resolveKnownWorkspace(id)}));
  attachReader(app,options);
  server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const get = (suffix, id='home') => fetch('http://127.0.0.1:'+server.address().port+'/api/roadmap/reader'+suffix,
    {headers:{'X-Compose-Workspace-Id':id}});
  const {cut}=await (await get('')).json();
  assert.ok(cut);
  assert.equal((await get('','peer')).ok,false);
  assert.deepEqual((await (await get('/composition?cut='+cut)).json()).planningOnly,['peer']);
  const query = '/comparison?cut='+cut+'&peers=peer';
  const compare=await (await get(query)).json();
  assert.ok(!JSON.stringify(compare).includes(tmp));
  assert.equal(compare.workspaces[1].portfolioOnly,true);
  assert.equal(compare.workspaces[1].rows[0].id,'OTHER-1');
  mkdirSync(join(home,'.compose'));
  writeFileSync(join(home,'.compose/roadmap.json'),JSON.stringify({workspaces:[{id:'peer'}],integrationItems:['HOME-1']}));
  const family=await (await get('/composition?cut='+cut)).json();
  assert.equal(family.workspaces[1].portfolioOnly,true);
  assert.equal(family.workspaces[0].rollup.total,2);
  assert.equal(runtime.contexts.size,0);
  assert.equal(existsSync(join(peer,'.compose')),false);
  const colliding=project(join(tmp,'other','peer'),'ANOTHER-1');
  runtime.bind(colliding);
  assert.equal(options.resolveKnownWorkspace('peer'),undefined);
  assert.equal(runtime.resolveKnownWorkspace('peer').root,colliding);
  renameSync(peer,join(tmp,'old'));
  project(peer,'NEW-1');
  assert.equal(options.resolveKnownWorkspace('peer'),undefined);
  const alone=new WorkspaceRuntime(null);
  const read=portfolioSources(alone,JSON.stringify([peer]));
  alone.bind(peer);
  assert.equal(read.resolveKnownWorkspace('peer').portfolioOnly,undefined);
  renameSync(peer,join(tmp,'moved'));
  project(peer,'NEW-2');
  assert.equal(read.resolveKnownWorkspace('peer'),undefined);
  alone.close();
});

test('a broken source list cannot substitute a registered namesake in either Portfolio view', async t => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'test_roadmap_startup_')));
  const runtime = new WorkspaceRuntime(null);
  const servers = [];
  t.after(async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    runtime.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  function project(name, status) {
    const root = join(tmp, name);
    const dir = join(root, 'docs/features/SAME');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir,'feature.json'), JSON.stringify({ code:'SAME', description:name, status }));
    return root;
  }
  const home = project('home', 'PLANNED');
  const intended = project('intended/peer', 'PARKED');
  runtime.bind(home);
  async function start(env) {
    const app = express();
    app.use(createWorkspaceMiddleware({ resolveKnownWorkspace: id => runtime.resolveKnownWorkspace(id) }));
    attachLocalReader(app, runtime, env);
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await once(server, 'listening');
    const get = suffix => fetch('http://127.0.0.1:' + server.address().port + '/api/roadmap/reader' + suffix,
      { headers: { 'X-Compose-Workspace-Id': 'home' } });
    const { cut } = await (await get('')).json();
    assert.ok(cut, 'local roadmap still available');
    return (route = 'composition') => get('/' + route + '?cut=' + cut + (route === 'comparison' ? '&peers=peer' : ''));
  }
  const mixed = await start({ COMPOSE_ROADMAP_SOURCES: JSON.stringify([intended, join(tmp, 'missing')]) });
  const substitute = project('other/peer', 'PLANNED');
  runtime.bind(substitute);
  assert.equal(runtime.resolveKnownWorkspace('peer').root, substitute);
  const registry = await start({});
  assert.equal((await (await registry('comparison')).json()).workspaces[1].rows[0].status, 'PLANNED');
  async function unavailable(response) {
    const data = await response.json();
    assert.equal(response.status, 503);
    assert.equal(data.code, 'PORTFOLIO_SOURCE_CONFIG');
    assert.ok(!data.workspaces && !JSON.stringify(data).includes(tmp));
  }
  const empty = await start({ COMPOSE_ROADMAP_SOURCES: '' });
  await unavailable(await empty('comparison'));
  await unavailable(await mixed('comparison'));
  await unavailable(await mixed());
  mkdirSync(join(home, '.compose'), { recursive: true });
  writeFileSync(join(home, '.compose/roadmap.json'), JSON.stringify({
    workspaces: [{ id: 'peer' }], integrationItems: ['SAME'],
  }));
  await unavailable(await mixed());
  assert.equal(runtime.contexts.size, 0);
});
