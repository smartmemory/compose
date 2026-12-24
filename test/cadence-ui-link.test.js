/** A package build stops without the Cadence screens; leaving them out is said on purpose (COMP-V2-ACCEPTANCE-FIXES-1, packing). */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { resolveCadenceUiDir } from '../lib/cadence-ui-link.js';

const root = mkdtempSync(join(tmpdir(), 'cadence-ui-link-'));
after(() => rmSync(root, { recursive: true, force: true }));
const REPO = new URL('..', import.meta.url).pathname;
const missing = join(root, 'missing');
const ui = join(root, 'ui');
for (const [d, f] of [['src', 'index.ts'], ['server', 'handler.mjs']]) { mkdirSync(join(ui, d), { recursive: true }); writeFileSync(join(ui, d, f), ''); }

test('a package build without the Cadence screens stops and says what to do', () => {
  assert.throws(() => resolveCadenceUiDir({ COMPOSE_REQUIRE_CADENCE: '1', COMPOSE_CADENCE_UI_DIR: missing }),
    /requires the Cadence screens.*COMPOSE_CADENCE_UI_DIR=none/);
});

test('with them it goes on, and none packs without them on purpose', () => {
  assert.equal(resolveCadenceUiDir({ COMPOSE_REQUIRE_CADENCE: '1', COMPOSE_CADENCE_UI_DIR: ui }), ui);
  assert.equal(resolveCadenceUiDir({ COMPOSE_REQUIRE_CADENCE: '1', COMPOSE_CADENCE_UI_DIR: 'none' }), null);
});

test('a development build goes on without them, as before', () => {
  assert.equal(resolveCadenceUiDir({ COMPOSE_CADENCE_UI_DIR: missing }), null);
});

test('npm run build:package asks for them', () => {
  assert.match(JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')).scripts['build:package'], /COMPOSE_REQUIRE_CADENCE=1/);
  const { status, stderr, stdout } = spawnSync('npm', ['run', 'build:package'], { cwd: REPO, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, COMPOSE_NOTICE: 'off', COMPOSE_CADENCE_UI_DIR: missing } });
  assert.notEqual(status, 0);
  assert.match(stdout + stderr, /requires the Cadence screens/);
});
