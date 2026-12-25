/**
 * COMP-V2-ACCEPTANCE-FIXES-1 (C4): of two saves made on one version, by two processes, one is refused. A save that was
 * reported as done is in the file.
 */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SettingsStore } from '../server/settings-store.js';

const contract = {
  phases: [{ id: 'plan', defaultPolicy: 'gate' }], policyModes: ['gate', 'flag', 'skip'],
  iterationDefaults: { review: { maxIterations: 4 }, coverage: { maxIterations: 5 } },
};
let dir; let other; let meanwhile;
/** A store whose check of a step name (its last look outside its own values) lets the other process save in between. */
const paused = () => new SettingsStore(dir, contract, { stepIds: () => { meanwhile?.(); meanwhile = null; return ['own_step']; } });
const saved = () => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));
const attempt = (save) => { try { save(); return true; } catch { return false; } };

beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'settings-one-')); other = new SettingsStore(dir, contract); other.update({ ui: { theme: 'dark' } }); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test('two changes made on one version: the one that is in the file is the one that was reported', () => {
  const store = paused();
  const { revision } = store.get();
  let otherSaved;
  meanwhile = () => { otherSaved = attempt(() => other.update({ budget: { at_ceiling: 'stop' } }, { revision })); };
  const mine = attempt(() => store.update({ policies: { own_step: 'skip' } }, { revision }));
  assert.equal([mine, otherSaved].filter(Boolean).length, 1, 'both were made on one version, so one of them is refused');
  assert.equal(saved().budget?.at_ceiling === 'stop', otherSaved);
  assert.equal(saved().policies?.own_step === 'skip', mine);
});

test('two drafts made on one version: the same', () => {
  const store = paused();
  const { revision } = store.get();
  let otherSaved;
  meanwhile = () => { otherSaved = attempt(() => other.saveDraft({ budget: { at_ceiling: 'stop' } }, { revision, draftRevision: null })); };
  const mine = attempt(() => store.saveDraft({ policies: { own_step: 'skip' } }, { revision, draftRevision: null }));
  assert.equal([mine, otherSaved].filter(Boolean).length, 1);
  assert.equal(saved().draft.changes.budget?.at_ceiling === 'stop', otherSaved);
});
