/**
 * settings-meta.js: what a read of the settings says about its values: version, scope, origin, and the draft beside them.
 * Pure over the saved record. The store (settings-store.js) reads, checks and writes the file.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SECTION_SCOPES, SETTING_SECTIONS, flattenSettings, settingAt } from '../lib/settings-fields.js';

// 1. Versions

const sorted = (value) => (value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])) : value);

/** A short name for the content, the same after a restart and whatever the order of the keys. */
export function contentRevision(value) {
  return createHash('sha256').update(JSON.stringify(sorted(value ?? {}))).digest('hex').slice(0, 16);
}

/** The version of what is in effect. A draft is not in effect, so it is not part of it. */
export function settingsRevision(saved) {
  const { draft: _draft, ...inEffect } = saved ?? {};
  return contentRevision(inEffect);
}

// 2. Scope and origin

/** Values the start environment of Compose decides as long as nothing is saved. */
const FROM_ENVIRONMENT = { 'models.agentRun': 'CLAUDE_MODEL', 'models.summarizer': 'SUMMARIZER_MODEL' };

/** `{path: {scope, origin, default}}` for every value of `defaults` and every saved one. */
export function describeFields(defaults, saved) {
  const byDefault = flattenSettings(pickSections(defaults));
  const own = flattenSettings(pickSections(saved));
  const paths = new Set([...Object.keys(byDefault), ...Object.keys(own)]);
  return Object.fromEntries([...paths].map((path) => [path, {
    scope: SECTION_SCOPES[path.split('.')[0]],
    origin: Object.hasOwn(own, path) ? 'saved' : (process.env[FROM_ENVIRONMENT[path]] ? 'environment' : 'default'),
    ...(Object.hasOwn(byDefault, path) ? { default: byDefault[path] } : {}),
  }]));
}

function pickSections(settings) {
  return Object.fromEntries(SETTING_SECTIONS.filter((section) => settings?.[section]).map((section) => [section, settings[section]]));
}

// 3. The draft

/** The draft as a read shows it: `moved` names the values that changed after it was written. Null when there is none. */
export function describeDraft(draft, current) {
  if (!draft?.changes) return null;
  const before = draft.before ?? {};
  return {
    changes: draft.changes,
    before,
    savedAt: draft.savedAt ?? null,
    revision: contentRevision(draft),
    moved: Object.keys(before).filter((path) => JSON.stringify(settingAt(current, path) ?? null) !== JSON.stringify(before[path] ?? null)),
  };
}

/** A new draft record over what is in effect now. */
export function makeDraft(changes, current) {
  return {
    changes,
    before: Object.fromEntries(Object.keys(flattenSettings(changes)).map((path) => [path, settingAt(current, path) ?? null])),
    savedAt: new Date().toISOString(),
  };
}

// 4. The step names a policy may be about

/** The step ids of the pipeline files in `folders`. A folder that is missing has none, one that cannot be read is said. */
export function pipelineStepIds(folders) {
  const ids = new Set();
  for (const folder of folders.filter((f) => existsSync(f))) {
    try {
      for (const name of readdirSync(folder).filter((f) => /\.ya?ml$/.test(f))) {
        for (const [, id] of readFileSync(join(folder, name), 'utf8').matchAll(/^\s*-?\s*id:\s*["']?([\w.-]+)/gm)) ids.add(id);
      }
    } catch (err) {
      console.warn(`[settings] WARNING the pipelines in ${folder} cannot be read (${err.message}): a policy for one of their steps may be refused.`);
    }
  }
  return [...ids];
}
