import { evaluatePolicy } from './policy-evaluator.js';
import { mergeCheck } from '../lib/build-work/test-command.js';
import { getModelCatalog } from '../lib/model-catalog.js';
import { VIEW_KEYS, DEFAULT_VIEW } from '../lib/view-keys.js';
/**
 * Settings Store — JSON-file-backed storage for user preferences.
 * Loads from disk on startup, saves after every mutation.
 * Returns merged view: contract defaults + user overrides.
 */

import path from 'node:path';
import { getDataDir as getDefaultDataDir } from './project-root.js';
import { readJsonFile } from './damaged-file.js';
import { replaceFileSync } from '../lib/fenced-file.js';
import { CONTRASTS, DENSITIES, DISPLAY_DEFAULTS, DRAFT_SECTIONS, MOTIONS, SETTING_SECTIONS, TEXT_SIZE, THEMES, flattenSettings } from '../lib/settings-fields.js';
import { AT_CEILING } from '../lib/feature-budget.js';
import { describeDraft, describeFields, makeDraft, settingsRevision } from './settings-meta.js';

const VALID_VIEWS = VIEW_KEYS;
// COMP-USABILITY-S4: where a unit link opens. 'panel' = the record panel over the current view; 'board' = the old jump to Fleet > Cadence board.
export const VALID_UNIT_LINK_OPENS = ['panel', 'board'];
const VALID_THINKING_MODES = ['adaptive', 'off'];
const VALID_EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** What a person reads in Settings. It names no path: the console line does. */
export const SETTINGS_UNREADABLE_TEXT = 'The saved settings of this project cannot be read. Compose left the file as it is, shows the defaults and saves no change. '
  + 'The terminal where Compose runs shows which file it is. Repair it or move it away, then reload this page.';

/** The same when the file broke after Compose had read it: what is shown is then what was read before. */
export const SETTINGS_BROKE_TEXT = 'The saved settings of this project cannot be read any more. Compose left the file as it is, goes on with the settings it read before and saves no change. '
  + 'The terminal where Compose runs shows which file it is. Repair it or move it away, then reload this page.';

/** A save made on values that are not the saved ones any more. */
export const SETTINGS_CHANGED_TEXT = 'This was not saved: the settings changed after you read them. The newer values are shown now.';
export const DRAFT_CHANGED_TEXT = 'This was not saved: the draft changed after you read it. The newer draft is shown now.';
const NOT_WRITTEN_TEXT = 'This was not saved: the settings of this project cannot be written. What was saved before still applies. '
  + 'The terminal where Compose runs shows the reason.';

/** A save blocks the event loop while it waits for another writer, so it gives up early and the person is told. */
const LOCK_TIMEOUT_MS = 2_000;

const refusal = (text, code) => Object.assign(new Error(text), { code });
const clone = (value) => JSON.parse(JSON.stringify(value));

/** The models an agent accepts today, for the field on the page. A name that is not here can still be saved. */
function modelChoices() {
  const { models, retired } = getModelCatalog().catalog;
  return (models?.claude ?? []).filter((name) => !retired?.claude?.includes(name));
}

export class SettingsStore {
  /** `stepIds()`: the step names a policy may be about, beside the phases of the contract and what is saved already. */
  constructor(dataDir, contract, { stepIds = () => [] } = {}) {
    const dir = dataDir || getDefaultDataDir();
    this._file = path.join(dir, 'settings.json');
    this._contract = contract;
    this._stepIds = stepIds;
    this._userSettings = {};
    this._damaged = null; // damaged when it was read: defaults are in use
    this._broke = false;  // damaged after it was read: the values read before are in use
    this._load();
  }

  _load() {
    const { value, damaged } = readJsonFile(this._file);
    if (damaged && damaged !== this._damaged) {
      console.error(`[settings] WARNING ${this._file} cannot be read (${damaged}). It was left as it is, defaults are used and nothing is saved until it is repaired or moved away.`);
    }
    this._damaged = damaged;
    this._userSettings = value ?? {};
  }

  /**
   * What is wrong with the file now, in a sentence, or null. One that was repaired or moved away meanwhile is read again, and so
   * is a good one that was changed by hand: the version a read gives is then the one of the file, and a save keeps that change.
   */
  _problem() {
    if (this._damaged) this._load();
    else {
      const { value, damaged } = readJsonFile(this._file);
      if (damaged && !this._broke) {
        console.error(`[settings] WARNING ${this._file} cannot be read any more (${damaged}). It was left as it is, the settings read before stay in use and nothing is saved until it is repaired or moved away.`);
      }
      if (!damaged) this._userSettings = value ?? {};
      this._broke = Boolean(damaged);
    }
    if (this._damaged) return SETTINGS_UNREADABLE_TEXT;
    return this._broke ? SETTINGS_BROKE_TEXT : null;
  }

  /** A file that is damaged now is never replaced. */
  _requireReadable() {
    const problem = this._problem();
    if (problem) throw refusal(problem, 'SETTINGS_UNREADABLE');
  }

  _defaults() {
    return {
      policies: Object.fromEntries(
        this._contract.phases.map(p => [p.id, p.defaultPolicy])
      ),
      iterations: { ...this._contract.iterationDefaults },
      models: {
        interactive: getModelCatalog().catalog.claude.default.model,
        agentRun: process.env.CLAUDE_MODEL || getModelCatalog().catalog.claude.default.model,
        summarizer: process.env.SUMMARIZER_MODEL || getModelCatalog().catalog.tiers.claude.fast.model,
      },
      ui: { ...DISPLAY_DEFAULTS, defaultView: DEFAULT_VIEW, unit_link_opens: 'panel' },
      // COMP-CAPS-ENFORCE: runtime capability enforcement policy
      capabilities: { enforcement: 'log' },
      // COMP-HEALTH: quantified quality score settings
      delivery: { tests: 'required' },
      health: {
        enabled: true,
        gate_threshold: null, // null = off, number = min_score required
        weights: {},          // dimension weight overrides (must sum to 1.0 ± 0.01)
      },
      // What happens when a feature reaches the limit a person set for it: 'warn' or 'stop' (no new step starts).
      budget: { at_ceiling: 'warn' },
      governance: { phases: {} },
      // Claude thinking/effort controls. mode='tier' inherits the tier default
      // (critical → adaptive+xhigh, standard → adaptive+high, fast → off).
      // effort=null likewise inherits the tier default.
      thinking: {
        mode: 'tier',    // 'tier' | 'adaptive' | 'off'
        effort: null,    // null (tier default) | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
      },
    };
  }

  /** Returns merged defaults + user overrides, with their version, the scope and origin of each value, and the draft if there is one. */
  get() {
    const unreadable = this._problem();
    const defaults = this._defaults();
    const merged = this._merged(defaults, unreadable);
    const draft = describeDraft(this._userSettings.draft, merged);
    return {
      ...merged,
      revision: settingsRevision(this._userSettings),
      fields: describeFields(defaults, this._userSettings),
      modelChoices: modelChoices(),
      mergeCheck: mergeCheck(path.resolve(path.dirname(this._file), '../..')),
      ...(draft ? { draft } : {}),
    };
  }

  _merged(defaults, unreadable) {
    const user = this._userSettings;
    return {
      // Only there when the saved file is damaged: everything below is then a default or what was read before, not what is saved.
      ...(unreadable ? { unreadable } : {}),
      policies: { ...defaults.policies, ...user.policies },
      // The builder evaluates the saved settings by step key. The merged
      // phase defaults alone cannot establish the policy a build applied.
      policySources: Object.fromEntries(Object.keys(defaults.policies).map(key => [key, {
        inherited: !Object.hasOwn(user.policies ?? {}, key),
        defaultMode: defaults.policies[key],
        stepMode: evaluatePolicy(user, key).mode,
      }])),
      iterations: {
        review: { ...defaults.iterations.review, ...user.iterations?.review },
        coverage: { ...defaults.iterations.coverage, ...user.iterations?.coverage },
      },
      models: { ...defaults.models, ...user.models },
      ui: { ...defaults.ui, ...user.ui },
      capabilities: { ...defaults.capabilities, ...user.capabilities },
      budget: { ...defaults.budget, ...user.budget },
      delivery: { tests: user.delivery?.tests === 'no-tests' && !unreadable ? 'no-tests' : defaults.delivery.tests },
      // COMP-HEALTH: merge health settings
      health: {
        ...defaults.health,
        ...user.health,
        weights: { ...defaults.health.weights, ...user.health?.weights },
      },
      thinking: { ...defaults.thinking, ...user.thinking },
      governance: {
        ...defaults.governance,
        ...user.governance,
        phases: { ...defaults.governance.phases, ...user.governance?.phases },
      },
    };
  }

  /** A write made for a version is refused when that is not the one that is saved. `undefined` = the caller names none. */
  _requireVersion(revision) {
    if (revision !== undefined && revision !== settingsRevision(this._userSettings)) throw refusal(SETTINGS_CHANGED_TEXT, 'SETTINGS_CHANGED');
  }

  /** `draftRevision`: the draft the caller saw, null for none. */
  _requireDraft(draftRevision) {
    const saved = describeDraft(this._userSettings.draft, {})?.revision ?? null;
    if ((draftRevision ?? null) !== saved) throw refusal(DRAFT_CHANGED_TEXT, 'DRAFT_CHANGED');
  }

  /**
   * One save: `check` and `change` run on what is in the file now, and no other writer comes between that and the new file
   * (lib/fenced-file.js), so of two saves made on one version the second is refused. AUDIT-2: the file is replaced whole or
   * not at all, and when it is not, memory goes back to what was read.
   */
  _commit(check, change) {
    let prev = this._userSettings; let refused = null;
    try {
      replaceFileSync(this._file, () => {
        try {
          this._requireReadable();
          prev = clone(this._userSettings);
          check();
          change(this._userSettings);
        } catch (err) {
          refused = err;
          throw err;
        }
        return JSON.stringify(this._userSettings, null, 2);
      }, { timeoutMs: LOCK_TIMEOUT_MS });
    } catch (err) {
      this._userSettings = prev;
      if (err === refused) throw err;
      console.error('[settings] Failed to save settings:', err.message);
      // Never report a save as successful when it did not reach disk: the routes answer with an error.
      throw refusal(NOT_WRITTEN_TEXT, 'SETTINGS_NOT_WRITTEN');
    }
    return this.get();
  }

  /** Validate and apply a partial settings update. */
  update(patch, { revision } = {}) {
    return this._commit(() => {
      this._validate(patch);
      this._requireVersion(revision);
    }, (user) => mergeInto(user, patch));
  }

  /** Reset user overrides. If section given, reset only that section. A draft is not in effect, so it stays. */
  reset(section, { revision } = {}) {
    return this._commit(() => this._requireVersion(revision), (user) => {
      for (const key of section ? [section] : Object.keys(user)) if (key !== 'draft') delete user[key];
    });
  }

  // ── The draft: a change of rules or project defaults that is written down and not in effect ──

  /** Keep `changes` as the draft of this project. */
  saveDraft(changes, { revision, draftRevision } = {}) {
    let current;
    return this._commit(() => {
      const sections = Object.keys(changes ?? {});
      if (sections.some((section) => !DRAFT_SECTIONS.includes(section))) throw new Error('A draft holds only rules and project defaults.');
      if (!Object.keys(flattenSettings(changes)).length) throw new Error('There is no change to keep.');
      this._validate(changes);
      this._requireVersion(revision ?? null);
      this._requireDraft(draftRevision);
      current = this.get();
    }, (user) => { user.draft = makeDraft(changes, current); });
  }

  /** Put the draft into effect. Both versions are the ones the person saw. */
  applyDraft({ revision, draftRevision } = {}) {
    let changes;
    return this._commit(() => {
      this._requireVersion(revision ?? null);
      this._requireDraft(draftRevision);
      changes = this._userSettings.draft?.changes;
      if (!changes) throw new Error('There is no draft.');
      this._validate(changes);
    }, (user) => { mergeInto(user, changes); delete user.draft; });
  }

  discardDraft({ draftRevision } = {}) {
    return this._commit(() => this._requireDraft(draftRevision), (user) => { delete user.draft; });
  }

  /** The names a policy may have: the phases, the steps of the pipelines, and what is saved already. */
  _requireKnownSteps(names, saved) {
    const known = (name) => this._contract.phases.some((phase) => phase.id === name) || Object.hasOwn(saved ?? {}, name);
    const open = names.filter((name) => !known(name));
    if (!open.length) return;
    const steps = new Set(this._stepIds());
    const unknown = open.find((name) => !steps.has(name));
    if (unknown) throw new Error(`Unknown phase: ${unknown}. It is not a phase of Compose or a step of a pipeline in this project.`);
  }

  _validate(patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Settings must be an object');
    const validModes = new Set(this._contract.policyModes);

    // Reject unknown top-level keys
    for (const key of Object.keys(patch)) {
      if (!SETTING_SECTIONS.includes(key)) {
        throw new Error(`Unknown settings section: ${key}`);
      }
    }

    if (Object.hasOwn(patch, 'delivery') && (!['required', 'no-tests'].includes(patch.delivery?.tests) ||
      Object.keys(patch.delivery).some(key => key !== 'tests'))) {
      throw new Error('Invalid delivery.tests: choose required or no-tests.');
    }
    if (patch.policies) {
      this._requireKnownSteps(Object.keys(patch.policies), this._userSettings.policies);
      for (const [phase, mode] of Object.entries(patch.policies)) {
        if (mode !== null && !validModes.has(mode)) {
          throw new Error(`Invalid policy mode for ${phase}: ${mode}`);
        }
      }
    }

    if (patch.governance) {
      if (!patch.governance.phases || typeof patch.governance.phases !== 'object' || Array.isArray(patch.governance.phases)) {
        throw new Error('Invalid governance.phases: must be an object');
      }
      this._requireKnownSteps(Object.keys(patch.governance.phases), this._userSettings.governance?.phases);
      for (const [phase, mode] of Object.entries(patch.governance.phases)) {
        if (mode !== null && !validModes.has(mode)) {
          throw new Error(`Invalid governance policy mode for ${phase}: ${mode}`);
        }
      }
    }

    if (patch.iterations) {
      for (const [type, config] of Object.entries(patch.iterations)) {
        if (!config || typeof config !== 'object') throw new Error(`Invalid iterations for ${type}: must be an object`);
        if (config.maxIterations !== undefined) {
          const n = config.maxIterations;
          if (!Number.isInteger(n) || n < 1 || n > 100) {
            throw new Error(`Invalid maxIterations for ${type}: must be integer 1-100`);
          }
        }
        if (config.timeout !== undefined) {
          const t = config.timeout;
          if (!Number.isInteger(t) || t < 1 || t > 120) {
            throw new Error(`Invalid timeout for ${type}: must be integer 1-120 (minutes)`);
          }
        }
        if (config.maxTotal !== undefined) {
          const m = config.maxTotal;
          if (!Number.isInteger(m) || m < 1 || m > 200) {
            throw new Error(`Invalid maxTotal for ${type}: must be integer 1-200`);
          }
        }
      }
    }

    if (patch.models) {
      for (const [key, val] of Object.entries(patch.models)) {
        if (typeof val !== 'string' || val.length === 0) {
          throw new Error(`Invalid model for ${key}: must be non-empty string`);
        }
      }
    }

    if (patch.ui) {
      for (const [key, choices] of Object.entries({ theme: THEMES, density: DENSITIES, contrast: CONTRASTS, motion: MOTIONS })) {
        if (patch.ui[key] !== undefined && !choices.includes(patch.ui[key])) {
          throw new Error(`Invalid ${key}: ${patch.ui[key]} (must be ${choices.join(', ')})`);
        }
      }
      const size = patch.ui.textSize;
      if (size !== undefined && (!Number.isInteger(size) || size < TEXT_SIZE.min || size > TEXT_SIZE.max)) {
        throw new Error(`Invalid textSize: must be a whole number from ${TEXT_SIZE.min} to ${TEXT_SIZE.max}`);
      }
      if (patch.ui.defaultView !== undefined && !VALID_VIEWS.includes(patch.ui.defaultView)) {
        throw new Error(`Invalid defaultView: ${patch.ui.defaultView} (must be ${VALID_VIEWS.join(', ')})`);
      }
      if (patch.ui.unit_link_opens !== undefined && !VALID_UNIT_LINK_OPENS.includes(patch.ui.unit_link_opens)) {
        throw new Error(`Invalid unit_link_opens: ${patch.ui.unit_link_opens} (must be ${VALID_UNIT_LINK_OPENS.join(', ')})`);
      }
    }

    if (patch.capabilities) {
      if (patch.capabilities.enforcement !== undefined) {
        const VALID_ENFORCEMENT = ['log', 'block'];
        if (!VALID_ENFORCEMENT.includes(patch.capabilities.enforcement)) {
          throw new Error(`Invalid enforcement: ${patch.capabilities.enforcement} (must be ${VALID_ENFORCEMENT.join(', ')})`);
        }
      }
    }

    if (patch.budget) {
      const other = Object.keys(patch.budget).find((key) => key !== 'at_ceiling');
      if (other) throw new Error(`Unknown budget setting: ${other}`);
      if (!AT_CEILING.includes(patch.budget.at_ceiling)) {
        throw new Error(`Invalid budget.at_ceiling: ${patch.budget.at_ceiling} (must be ${AT_CEILING.join(', ')})`);
      }
    }

    if (patch.thinking) {
      if (patch.thinking.mode !== undefined) {
        const m = patch.thinking.mode;
        if (m !== 'tier' && !VALID_THINKING_MODES.includes(m)) {
          throw new Error(`Invalid thinking.mode: ${m} (must be tier, ${VALID_THINKING_MODES.join(', ')})`);
        }
      }
      if (patch.thinking.effort !== undefined && patch.thinking.effort !== null) {
        if (!VALID_EFFORT_LEVELS.includes(patch.thinking.effort)) {
          throw new Error(`Invalid thinking.effort: ${patch.thinking.effort} (must be null or ${VALID_EFFORT_LEVELS.join(', ')})`);
        }
      }
    }

    if (patch.health) {
      // Validate gate_threshold: must be null or 0-100
      if (patch.health.gate_threshold !== undefined && patch.health.gate_threshold !== null) {
        const t = patch.health.gate_threshold;
        if (typeof t !== 'number' || t < 0 || t > 100) {
          throw new Error(`Invalid health.gate_threshold: must be null or a number 0-100`);
        }
      }
      // Validate weights: each value must be a number; sum must be 1.0 ± 0.01
      if (patch.health.weights !== undefined) {
        const vals = Object.values(patch.health.weights);
        if (vals.some(v => typeof v !== 'number' || v < 0)) {
          throw new Error('Invalid health.weights: all values must be non-negative numbers');
        }
        if (vals.length > 0) {
          const sum = vals.reduce((s, v) => s + v, 0);
          if (Math.abs(sum - 1.0) > 0.01) {
            throw new Error(`Invalid health.weights: values must sum to 1.0 ± 0.01 (got ${sum.toFixed(4)})`);
          }
        }
      }
    }
  }
}

/** Deep merge of a checked patch into the saved record. Existing keys keep their place: a running build compares the policies. */
function mergeInto(user, patch) {
  const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
  for (const section of SETTING_SECTIONS.filter((name) => patch[name])) {
    if (!user[section]) user[section] = {};
    if (section === 'governance') {
      user.governance.phases = { ...user.governance.phases, ...patch.governance.phases };
    } else if (section === 'iterations' || section === 'ui') {
      // COMP-PLAN-LOOK-1 fix r1: a nested object (e.g. `ui.liveWork`) merges by key, so a patch of one key never drops a sibling.
      const cur = user[section];
      for (const [key, val] of Object.entries(patch[section])) cur[key] = plain(val) && plain(cur[key]) ? { ...cur[key], ...val } : val;
    } else {
      Object.assign(user[section], patch[section]);
    }
  }
}
