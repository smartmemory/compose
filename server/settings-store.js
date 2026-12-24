import { evaluatePolicy } from './policy-evaluator.js';
import { getModelCatalog } from '../lib/model-catalog.js';
import { VIEW_KEYS, DEFAULT_VIEW } from '../lib/view-keys.js';
/**
 * Settings Store — JSON-file-backed storage for user preferences.
 * Loads from disk on startup, saves after every mutation.
 * Returns merged view: contract defaults + user overrides.
 */

import fs from 'node:fs';
import path from 'node:path';
import { getDataDir as getDefaultDataDir } from './project-root.js';
import { readJsonFile } from './damaged-file.js';

const VALID_VIEWS = VIEW_KEYS;
const VALID_THEMES = ['light', 'dark', 'system'];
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

function settingsUnreadable(text) {
  return Object.assign(new Error(text), { code: 'SETTINGS_UNREADABLE' });
}

export class SettingsStore {
  constructor(dataDir, contract) {
    const dir = dataDir || getDefaultDataDir();
    this._file = path.join(dir, 'settings.json');
    this._contract = contract;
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

  /** What is wrong with the file now, in a sentence, or null. One that was repaired or moved away meanwhile is read again. */
  _problem() {
    if (this._damaged) this._load();
    else {
      const { damaged } = readJsonFile(this._file);
      if (damaged && !this._broke) {
        console.error(`[settings] WARNING ${this._file} cannot be read any more (${damaged}). It was left as it is, the settings read before stay in use and nothing is saved until it is repaired or moved away.`);
      }
      if (!damaged && this._broke) this._load();
      this._broke = Boolean(damaged);
    }
    if (this._damaged) return SETTINGS_UNREADABLE_TEXT;
    return this._broke ? SETTINGS_BROKE_TEXT : null;
  }

  /** A file that is damaged now is never replaced. */
  _requireReadable() {
    const problem = this._problem();
    if (problem) throw settingsUnreadable(problem);
  }

  _save() {
    // AUDIT-2: atomic write (temp + rename) so a partial/failed write can never
    // truncate the live settings.json — the real file is only ever replaced by an
    // atomic rename of a fully-written temp file. On failure the live file is left
    // untouched (last-good), which keeps disk consistent with the in-memory
    // rollback performed by update()/reset().
    const tmp = `${this._file}.tmp-${process.pid}`;
    try {
      fs.mkdirSync(path.dirname(this._file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(this._userSettings, null, 2), 'utf-8');
      fs.renameSync(tmp, this._file);
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore cleanup failure */ }
      console.error('[settings] Failed to save settings:', err.message);
      // Never report a save as successful when it did not reach disk. update()/
      // reset() roll back in-memory state and rethrow; the routes surface it as an
      // error response so the modal shows "Save failed" instead of "Saved".
      throw new Error(`Failed to persist settings: ${err.message}`);
    }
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
      ui: { theme: 'system', defaultView: DEFAULT_VIEW, unit_link_opens: 'panel' },
      // COMP-CAPS-ENFORCE: runtime capability enforcement policy
      capabilities: { enforcement: 'log' },
      // COMP-HEALTH: quantified quality score settings
      health: {
        enabled: true,
        gate_threshold: null, // null = off, number = min_score required
        weights: {},          // dimension weight overrides (must sum to 1.0 ± 0.01)
      },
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

  /** Returns merged defaults + user overrides. */
  get() {
    const unreadable = this._problem();
    const defaults = this._defaults();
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

  /** Validate and apply a partial settings update. */
  update(patch) {
    this._validate(patch);
    this._requireReadable();
    // AUDIT-2: transactional apply — if the persist below fails, roll memory
    // back so the store never reports a failed save while holding the change.
    const prev = JSON.parse(JSON.stringify(this._userSettings));
    // Deep merge into user settings
    for (const section of ['policies', 'iterations', 'models', 'ui', 'capabilities', 'health', 'thinking', 'governance']) {
      if (patch[section]) {
        if (!this._userSettings[section]) this._userSettings[section] = {};
        if (section === 'iterations') {
          for (const [key, val] of Object.entries(patch.iterations)) {
            this._userSettings.iterations[key] = { ...this._userSettings.iterations[key], ...val };
          }
        } else if (section === 'governance') {
          this._userSettings.governance.phases = {
            ...this._userSettings.governance.phases,
            ...patch.governance.phases,
          };
        } else if (section === 'ui') {
          // COMP-PLAN-LOOK-1 fix r1: a nested ui object (e.g. `liveWork`) merges by key, so a patch of one key never drops a sibling.
          const cur = this._userSettings.ui;
          for (const [key, val] of Object.entries(patch.ui)) {
            const plain = (v) => v && typeof v === 'object' && !Array.isArray(v);
            cur[key] = plain(val) && plain(cur[key]) ? { ...cur[key], ...val } : val;
          }
        } else {
          Object.assign(this._userSettings[section], patch[section]);
        }
      }
    }
    try {
      this._save();
    } catch (err) {
      this._userSettings = prev;
      throw err;
    }
    return this.get();
  }

  /** Reset user overrides. If section given, reset only that section. */
  reset(section) {
    this._requireReadable();
    const prev = JSON.parse(JSON.stringify(this._userSettings));
    if (section) {
      delete this._userSettings[section];
    } else {
      this._userSettings = {};
    }
    try {
      this._save();
    } catch (err) {
      this._userSettings = prev;
      throw err;
    }
    return this.get();
  }

  _validate(patch) {
    const validModes = new Set(this._contract.policyModes);

    // Reject unknown top-level keys
    for (const key of Object.keys(patch)) {
      if (!['policies', 'iterations', 'models', 'ui', 'capabilities', 'health', 'thinking', 'governance'].includes(key)) {
        throw new Error(`Unknown settings section: ${key}`);
      }
    }

    if (patch.policies) {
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
      for (const [phase, mode] of Object.entries(patch.governance.phases)) {
        if (mode !== null && !validModes.has(mode)) {
          throw new Error(`Invalid governance policy mode for ${phase}: ${mode}`);
        }
      }
    }

    if (patch.iterations) {
      for (const [type, config] of Object.entries(patch.iterations)) {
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
      if (patch.ui.theme !== undefined && !VALID_THEMES.includes(patch.ui.theme)) {
        throw new Error(`Invalid theme: ${patch.ui.theme} (must be ${VALID_THEMES.join(', ')})`);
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
