// Folder ownership across a real disposable host, project roots, aliases and modules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeWorld } from './helpers/project-world.js';
import { buildWorkScope, resolveWorkScope } from '../lib/work-scope.js';

function world(t) {
  const w = makeWorld();
  t.after(w.cleanup);
  return w;
}

const at = (scope, folder, hints = {}) => resolveWorkScope(scope, { folder, ...hints });
const resolved = (project, module = null, relativePath = '.') => ({ status: 'resolved', project, module, relativePath });

test('canonical alias chooses the deepest module, while undeclared repositories retain project ownership', t => {
  const w = world(t);
  const nested = join(w.compose, 'packages', 'renderer');
  const sibling = join(w.forge, 'compose-extra');
  const features = join(nested, 'artifacts/features');
  mkdirSync(features, { recursive: true });
  mkdirSync(sibling);
  w.cfg(nested, { paths: { features: 'artifacts/features' } });
  w.cfg(w.forge, { project: { name: 'forge', modules: [
    { name: 'compose', path: 'compose' }, { name: 'renderer', path: 'compose/packages/renderer' },
    { name: 'cadence', path: 'cadence' },
  ] } });
  const scope = buildWorkScope(w.host);
  assert.equal(scope.configured, true);
  assert.equal(scope.hostRoot, w.host);
  assert.deepEqual(scope.errors, []);
  assert.deepEqual(at(scope, join(w.sm, 'cadence')), resolved('forge', 'cadence'));
  assert.deepEqual(at(scope, features), resolved('forge', 'renderer', 'artifacts/features'));
  assert.deepEqual(at(scope, sibling), resolved('forge', null, 'compose-extra'));
  assert.deepEqual(at(scope, w.compose, { project: 'forge', module: 'compose' }), resolved('forge', 'compose'));
  assert.equal(scope.entries.find(e => e.module === 'renderer').featuresPath, features);
  assert.equal(scope.entries.find(e => e.project === 'smartmemory').featuresPath, null);
  assert.equal(at(scope, w.sm, { project: 'forge' }).status, 'conflict');
  assert.equal(at(scope, sibling, { module: 'compose' }).status, 'conflict');
  assert.equal(at(scope, w.compose, { module: 'renderer' }).status, 'conflict');
});

test('nested projects override enclosing roots. Unusable or undeclared project identities cannot leak to parents', t => {
  const w = world(t);
  const child = join(w.compose, 'child');
  const unlisted = join(w.forge, 'another');
  w.cfg(w.host, { projects: { roots: [w.forge, child] } });
  w.cfg(child, { project: { name: 'inner' } });
  w.cfg(unlisted, { project: { name: 'unlisted' } });
  const scope = buildWorkScope(w.host);
  assert.deepEqual(at(scope, child), resolved('inner'));
  assert.equal(at(scope, child, { project: 'forge' }).status, 'conflict');
  assert.equal(at(scope, unlisted).status, 'conflict');
  w.cfg(child, { version: 2 });
  const broken = buildWorkScope(w.host);
  assert.equal(at(broken, child).status, 'unresolved');
  assert.deepEqual(at(broken, w.compose), resolved('forge', 'compose'));
  assert.ok(broken.errors.length);
});

test('no path hints, prefix siblings, files, dangling paths and escaping links cannot claim ownership', t => {
  const w = world(t);
  const outside = join(w.base, 'forge-copy');
  mkdirSync(outside);
  symlinkSync(outside, join(w.forge, 'foreign'));
  const scope = buildWorkScope(w.host);
  for (const folder of [null, '', 'compose', outside, join(w.forge, 'foreign'), join(w.sm, 'missing'),
    join(w.compose, '.compose/compose.json'), w.host]) {
    const result = at(scope, folder, { project: 'forge', module: 'compose', lane: 'forge', unit: 'COMP-2' });
    assert.equal(result.status, 'unresolved', folder);
    assert.ok(result.reason);
  }
});

test('ambiguous names and realpath claims reject both claimants without disabling unrelated projects', t => {
  const w = world(t);
  w.cfg(w.sm, { project: { name: 'smartmemory', modules: [{ name: 'alias', path: 'cadence' }] } });
  const shared = buildWorkScope(w.host);
  assert.equal(at(shared, w.cadence, { project: 'forge' }).status, 'conflict');
  assert.equal(at(shared, join(w.sm, 'cadence')).status, 'conflict');
  assert.equal(shared.entries.filter(e => e.root === w.cadence && e.conflict).length, 2);
  assert.deepEqual(at(shared, w.compose), resolved('forge', 'compose'));
  w.cfg(w.sm, { project: { name: 'forge' } });
  const duplicate = buildWorkScope(w.host);
  for (const folder of [w.sm, w.forge, w.compose]) assert.equal(at(duplicate, folder).status, 'conflict');
  assert.deepEqual(at(duplicate, w.trader), resolved('trader'));
  w.cfg(w.host, { projects: { roots: [w.forge, w.forge] } });
  assert.equal(at(buildWorkScope(w.host), w.forge).status, 'conflict');
});

test('project discovery respects standalone mode, external feature paths and malformed host configuration', t => {
  const w = world(t);
  const catalog = join(w.stratum, 'docs/features');
  w.cfg(w.host, { workspaceId: 'standalone-id', paths: { features: catalog } });
  const standalone = buildWorkScope(w.host);
  assert.equal(standalone.configured, false);
  assert.deepEqual(at(standalone, w.host), resolved('standalone-id'));
  assert.equal(standalone.entries[0].featuresPath, catalog);
  assert.equal(at(standalone, catalog).status, 'unresolved');
  w.cfg(w.host, { project: { name: 'named' }, workspaceId: 'another-id' });
  assert.deepEqual(at(buildWorkScope(w.host), w.host), resolved('named'));
  w.cfg(w.host, { projects: { roots: [] } });
  assert.equal(at(buildWorkScope(w.host), w.host).status, 'unresolved');
  w.cfg(w.host, { projects: { roots: 'bad' } });
  assert.equal(at(buildWorkScope(w.host), w.host).status, 'unresolved');
  writeFileSync(join(w.host, '.compose/compose.json'), '{');
  assert.equal(at(buildWorkScope(w.host), w.host).status, 'unresolved');
});

test('external modules are explicit owners and duplicate module names never fall back to the project', t => {
  const w = world(t);
  const outside = join(w.base, 'external');
  mkdirSync(outside);
  w.cfg(w.forge, { project: { name: 'forge', modules: [{ name: 'outside', path: outside }] } });
  assert.deepEqual(at(buildWorkScope(w.host), outside), resolved('forge', 'outside'));
  w.cfg(w.forge, { project: { name: 'forge', modules: [
    { name: 'duplicate', path: 'compose' }, { name: 'duplicate', path: 'stratum' },
  ] } });
  const scope = buildWorkScope(w.host);
  assert.equal(at(scope, w.compose).status, 'conflict');
  assert.equal(at(scope, w.stratum).status, 'conflict');
});

test('symlink traversal follows the actual directory and malformed standalone projects cannot imply a new owner', t => {
  const w = world(t);
  const scope = buildWorkScope(w.host);
  const route = w.sm + '/cadence/..';
  assert.deepEqual(at(scope, route), resolved('forge'));
  assert.equal(at(scope, route, { project: 'smartmemory' }).status, 'conflict');
  w.cfg(w.host, { project: 'malformed', workspaceId: 'standalone-id' });
  assert.equal(at(buildWorkScope(w.host), w.host).status, 'unresolved');
});
