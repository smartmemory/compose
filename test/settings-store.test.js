import { tier, claudeDefault } from './helpers/model-catalog.js';
/**
 * settings-store.test.js — SettingsStore unit tests.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Inlined defaults (previously from contracts/lifecycle.json, now baked in). */
const SETTINGS_DEFAULTS = {
  phases: [
    { id: 'explore_design', defaultPolicy: null },
    { id: 'prd', defaultPolicy: 'skip' },
    { id: 'architecture', defaultPolicy: 'skip' },
    { id: 'blueprint', defaultPolicy: 'gate' },
    { id: 'verification', defaultPolicy: 'gate' },
    { id: 'plan', defaultPolicy: 'gate' },
    { id: 'execute', defaultPolicy: 'flag' },
    { id: 'report', defaultPolicy: 'skip' },
    { id: 'docs', defaultPolicy: 'flag' },
    { id: 'ship', defaultPolicy: 'gate' },
  ],
  iterationDefaults: {
    review: { maxIterations: 4 },
    coverage: { maxIterations: 15 },
  },
  policyModes: ['gate', 'flag', 'skip'],
};

const { SettingsStore } = await import(`${ROOT}/server/settings-store.js`);

function freshDir() {
  return mkdtempSync(join(tmpdir(), 'settings-test-'));
}

function makeStore(dir) {
  return new SettingsStore(dir || freshDir(), SETTINGS_DEFAULTS);
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

describe('defaults', () => {
  test('get() returns contract policy defaults when no settings file', () => {
    const store = makeStore();
    const settings = store.get();
    assert.equal(settings.policies.explore_design, null);
    assert.equal(settings.policies.prd, 'skip');
    assert.deepEqual(settings.policySources.prd, { inherited: true, defaultMode: 'skip', stepMode: 'gate' });
    assert.equal(settings.policies.blueprint, 'gate');
    assert.equal(settings.policies.execute, 'flag');
  });

  test('get() returns contract iteration defaults', () => {
    const store = makeStore();
    const settings = store.get();
    assert.equal(settings.iterations.review.maxIterations, 4);
    assert.equal(settings.iterations.coverage.maxIterations, 15);
  });

  test('get() returns model defaults', () => {
    const store = makeStore();
    const settings = store.get();
    assert.equal(settings.models.interactive, claudeDefault);
    assert.equal(settings.models.summarizer, process.env.SUMMARIZER_MODEL || tier('claude', 'fast').model);
  });

  test('get() returns ui defaults', () => {
    const store = makeStore();
    const settings = store.get();
    assert.equal(settings.ui.theme, 'system');
    // COMP-AUDIT-18: a fresh install lands on Home, not the Graph.
    assert.equal(settings.ui.defaultView, 'first');
  });
});

// ---------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------

describe('update', () => {
  test('update policies persists and returns merged', () => {
    const store = makeStore();
    const result = store.update({ policies: { prd: 'gate' } });
    assert.equal(result.policies.prd, 'gate');
    assert.deepEqual(result.policySources.prd, { inherited: false, defaultMode: 'skip', stepMode: 'gate' });
    // Other policies unchanged
    assert.equal(result.policies.blueprint, 'gate');
    assert.equal(result.policies.execute, 'flag');
  });

  test('update iterations persists and returns merged', () => {
    const store = makeStore();
    const result = store.update({ iterations: { review: { maxIterations: 5 } } });
    assert.equal(result.iterations.review.maxIterations, 5);
    assert.equal(result.iterations.coverage.maxIterations, 15);
  });

  test('update models persists', () => {
    const store = makeStore();
    const result = store.update({ models: { interactive: tier('claude', 'fast').model } });
    assert.equal(result.models.interactive, tier('claude', 'fast').model);
  });

  test('update ui persists', () => {
    const store = makeStore();
    const result = store.update({ ui: { theme: 'dark', defaultView: 'usage' } });
    assert.equal(result.ui.theme, 'dark');
    assert.equal(result.ui.defaultView, 'usage');
  });

  // COMP-AUDIT-17: defaultView accepts any key of the shared VIEW_KEYS list (`gates` was retired by COMP-UI-GATES-IN-DRAWER-1).
  test('defaultView validity follows VIEW_KEYS (one row table)', () => {
    const rows = [
      { value: 'dashboard', ok: true },
      { value: 'graph', ok: true },
      { value: 'gates', ok: false },
      { value: 'wiki', ok: true },
      { value: 'build-history', ok: true },
      { value: 'roadmap', ok: false },
      { value: 'nonexistent', ok: false },
      { value: 'Dashboard', ok: false },
    ];
    for (const { value, ok } of rows) {
      const store = makeStore();
      if (ok) assert.equal(store.update({ ui: { defaultView: value } }).ui.defaultView, value, value);
      else assert.throws(() => store.update({ ui: { defaultView: value } }), /Invalid defaultView/, value);
    }
  });

  test('update with invalid policy mode throws', () => {
    const store = makeStore();
    assert.throws(() => store.update({ policies: { prd: 'bogus' } }), /Invalid policy mode/);
  });

  test('update with null policy mode is valid', () => {
    const store = makeStore();
    const result = store.update({ policies: { prd: null } });
    assert.equal(result.policies.prd, null);
  });

  test('update with invalid iteration count throws', () => {
    const store = makeStore();
    assert.throws(() => store.update({ iterations: { review: { maxIterations: 0 } } }), /must be integer 1-100/);
    assert.throws(() => store.update({ iterations: { review: { maxIterations: 101 } } }), /must be integer 1-100/);
    assert.throws(() => store.update({ iterations: { review: { maxIterations: 2.5 } } }), /must be integer 1-100/);
  });

  test('update with empty model string throws', () => {
    const store = makeStore();
    assert.throws(() => store.update({ models: { interactive: '' } }), /must be non-empty string/);
  });

  test('update with invalid theme throws', () => {
    const store = makeStore();
    assert.throws(() => store.update({ ui: { theme: 'neon' } }), /Invalid theme/);
  });

  test('update with invalid defaultView throws', () => {
    const store = makeStore();
    assert.throws(() => store.update({ ui: { defaultView: 'nonexistent' } }), /Invalid defaultView/);
  });

  // COMP-USABILITY-S4: where a unit link opens; one validated setting, default panel.
  test('ui.unit_link_opens defaults to panel, accepts panel|board, refuses anything else', () => {
    const store = makeStore();
    assert.equal(store.get().ui.unit_link_opens, 'panel');
    assert.equal(store.update({ ui: { unit_link_opens: 'board' } }).ui.unit_link_opens, 'board');
    assert.equal(store.get().ui.theme, 'system', 'a unit_link_opens patch keeps its ui siblings');
    assert.equal(store.update({ ui: { unit_link_opens: 'panel' } }).ui.unit_link_opens, 'panel');
    for (const bad of ['Board', '', 'drawer', 1, null]) {
      assert.throws(() => store.update({ ui: { unit_link_opens: bad } }), /Invalid unit_link_opens/, String(bad));
    }
    assert.equal(store.get().ui.unit_link_opens, 'panel', 'a refused value changes nothing');
  });

  test('unknown top-level key throws', () => {
    const store = makeStore();
    assert.throws(() => store.update({ bogus: 'value' }), /Unknown settings section/);
  });
});

// ---------------------------------------------------------------------------
// Reset
// ---------------------------------------------------------------------------

describe('reset', () => {
  test('reset() clears all user settings', () => {
    const store = makeStore();
    store.update({ policies: { prd: 'gate' }, models: { interactive: 'opus' } });
    const result = store.reset();
    assert.equal(result.policies.prd, 'skip'); // back to contract default
    assert.equal(result.models.interactive, claudeDefault);
  });

  test('reset(section) clears only that section', () => {
    const store = makeStore();
    store.update({ policies: { prd: 'gate' }, models: { interactive: 'opus' } });
    const result = store.reset('policies');
    assert.equal(result.policies.prd, 'skip'); // reset to default
    assert.equal(result.models.interactive, 'opus'); // unchanged
  });
});

// ---------------------------------------------------------------------------
// Corrupt file
// ---------------------------------------------------------------------------

describe('corrupt settings file', () => {
  test('malformed JSON falls back to defaults', () => {
    const dir = freshDir();
    writeFileSync(join(dir, 'settings.json'), '{not valid json!!!', 'utf-8');
    const store = new SettingsStore(dir, SETTINGS_DEFAULTS);
    const settings = store.get();
    assert.equal(settings.ui.theme, 'system');
    assert.equal(settings.policies.prd, 'skip');
  });

  test('empty file falls back to defaults', () => {
    const dir = freshDir();
    writeFileSync(join(dir, 'settings.json'), '', 'utf-8');
    const store = new SettingsStore(dir, SETTINGS_DEFAULTS);
    const settings = store.get();
    assert.equal(settings.ui.theme, 'system');
  });
});

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

describe('persistence', () => {
  test('file round-trip: update, new store from same dir', () => {
    const dir = freshDir();
    const store1 = makeStore(dir);
    store1.update({ policies: { prd: 'gate' } });

    const store2 = new SettingsStore(dir, SETTINGS_DEFAULTS);
    assert.equal(store2.get().policies.prd, 'gate');
  });

  test('no file on disk until first update', () => {
    const dir = freshDir();
    makeStore(dir);
    assert.throws(() => readFileSync(join(dir, 'settings.json')), { code: 'ENOENT' });
  });
});

describe('ui nested merge (COMP-PLAN-LOOK-1 fix r1)', () => {
  test('a patch of one ui.liveWork key keeps its siblings and the top-level ui keys', () => {
    const dir = freshDir();
    const store = makeStore(dir);
    store.update({ ui: { theme: 'dark', liveWork: { look: 'board', other: 'kept' } } });
    store.update({ ui: { liveWork: { look: 'sky' } } });
    const ui = new SettingsStore(dir, SETTINGS_DEFAULTS).get().ui;
    assert.equal(ui.theme, 'dark');
    assert.deepEqual(ui.liveWork, { look: 'sky', other: 'kept' });
  });
});

test('Forge pane preferences persist per app and reject connection material atomically', () => {
  const dir = freshDir();
  const store = makeStore(dir);
  const patch = appPanes => store.update({ ui: { appPanes } });
  patch({ wiki: 'sources', cadence: 'chains' });
  patch({ stratum: 'gates' });
  patch({ wiki: 'remember' });
  const expected = { wiki: 'remember', cadence: 'chains', stratum: 'gates' };
  for (const invalid of [null, [], 'search', { wiki: 'full' }, { wiki: { token: 'x' } },
    { wiki: 'graph', cadence: 'search' }, { constructor: 'remember' }, { unknown: 'remember' }]) {
    assert.throws(() => patch(invalid), /Invalid ui.appPanes/);
  }
  assert.deepEqual(makeStore(dir).get().ui.appPanes, expected);
  store.reset('ui');
  assert.equal(makeStore(dir).get().ui.appPanes, undefined);
});
