/**
 * settings-fields.js: the one list of settings that says for whom a value is and what it affects.
 *
 * Shared by the store (scope and origin of every value), the Settings page (words) and the tests. Pure: no React, no Node.
 * A new setting is one more line here.
 */

// 1. For whom a value is

/** How a scope reads on the page. */
export const SCOPE_LABELS = {
  personal: 'Personal display',
  project: 'Project default',
  rule: 'Project rule',
};

/** The sections of the settings file and the scope of what is in them. `ui` is kept per project but changes only what is seen. */
export const SECTION_SCOPES = {
  policies: 'rule',
  governance: 'rule',
  capabilities: 'rule',
  health: 'rule',
  delivery: 'rule',
  budget: 'rule',
  iterations: 'project',
  models: 'project',
  thinking: 'project',
  ui: 'personal',
};

export const SETTING_SECTIONS = Object.keys(SECTION_SCOPES);
/** A display choice applies at once. Everything else can wait in a draft. */
export const DRAFT_SECTIONS = SETTING_SECTIONS.filter((section) => SECTION_SCOPES[section] !== 'personal');

// 2. The choices of the display

export const THEMES = ['light', 'dark', 'system'];
export const DENSITIES = ['comfortable', 'compact'];
export const CONTRASTS = ['standard', 'high'];
export const MOTIONS = ['system', 'reduced'];
export const TEXT_SIZE = { min: 10, max: 20, default: 13 };
export const DISPLAY_DEFAULTS = { theme: 'system', density: 'comfortable', textSize: TEXT_SIZE.default, contrast: 'standard', motion: 'system' };
export const DISPLAY_KEYS = Object.keys(DISPLAY_DEFAULTS);

export const ITERATION_LIMIT = { min: 1, max: 100 };

// 3. What a value affects, in the words of the page

const PHASE_AFFECTS = 'Builds started from now on. A build that is running stops at its next step when a phase policy changes.';
const NOT_USED = 'Saved only. No part of Compose uses this value today.';

const AFFECTS = {
  'delivery.tests': 'Applies at the next merge, including retries. A failed test always stops the merge.',
  'iterations.review.maxIterations': 'How often a review may be repeated in a loop that starts from now on.',
  'iterations.coverage.maxIterations': 'How often a test coverage pass may be repeated in a loop that starts from now on.',
  'models.interactive': 'The model of the next agent session you start in Compose. A running session keeps its model.',
  'models.agentRun': NOT_USED,
  'models.summarizer': NOT_USED,
  'capabilities.enforcement': 'Every build step from now on, also in a build that is running.',
  'health.gate_threshold': 'The lowest quality score a build may finish with.',
  'budget.at_ceiling': 'Every feature with a limit, from now on. A build that is running looks at it before each new step.',
  'ui.defaultView': 'The page Compose opens on in this project. What you have open now stays.',
};

/** What changing the value at `path` affects, or null when nothing is written down for it. */
export function settingAffects(path) {
  if (AFFECTS[path]) return AFFECTS[path];
  if (path.startsWith('policies.')) return PHASE_AFFECTS;
  if (path.startsWith('governance.') || path.startsWith('thinking.')) return NOT_USED;
  if (path.startsWith('ui.')) return 'Only how Compose looks in this project. No work and no rule.';
  return null;
}

// 4. Paths into nested values

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** `{policies: {plan: 'gate'}}` as `{'policies.plan': 'gate'}`. An empty object is a value of its own. */
export function flattenSettings(value, prefix = '') {
  const out = {};
  for (const [key, inner] of Object.entries(value ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isRecord(inner) && Object.keys(inner).length) Object.assign(out, flattenSettings(inner, path));
    else out[path] = inner;
  }
  return out;
}

/** The value at a dotted path, undefined when it is not there. */
export function settingAt(settings, path) {
  return path.split('.').reduce((at, key) => (isRecord(at) && Object.hasOwn(at, key) ? at[key] : undefined), settings);
}

/** A patch that sets one path. */
export function patchFor(path, value) {
  return path.split('.').reduceRight((inner, key) => ({ [key]: inner }), value);
}

/** Two patches as one, the second on top. */
export function mergePatches(first, second) {
  const out = { ...first };
  for (const [key, value] of Object.entries(second ?? {})) {
    out[key] = isRecord(value) && isRecord(out[key]) ? mergePatches(out[key], value) : value;
  }
  return out;
}
