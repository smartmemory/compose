/** Choose the YAML document to edit while keeping the actual disk revision for the final compare. */
import { createHash } from 'node:crypto';
import YAML from 'yaml';

export function sha256(text) {
  return createHash('sha256').update(text, 'utf-8').digest('hex');
}

function hasSteps(parsed) {
  if (!parsed || typeof parsed !== 'object') return false;
  const { flows, workflow, functions } = parsed;
  return Array.isArray(workflow?.steps) || !!(functions && typeof functions === 'object')
    || Object.values(flows && typeof flows === 'object' ? flows : {}).some((flow) => Array.isArray(flow?.steps));
}

function readSource(text) {
  try {
    const doc = YAML.parseDocument(text);
    if (doc.errors.length) throw doc.errors[0];
    return { doc, parsed: doc.toJS() };
  } catch (error) {
    return { error: `Failed to parse current spec: ${error.message}` };
  }
}

/** Check the raw bytes before parsing, including the version in an editor's overwrite question. */
export function workflowSource(diskText, { baseHash, baseText, overwriteHash, force, flowName }, canRecover) {
  if (force !== true && (typeof baseHash !== 'string' || !baseHash)) {
    return { error: 'baseHash is required to save an existing spec (reload the spec, or pass force:true to override)' };
  }
  // Model-only clients can request an unconditional write. An editor
  // supplying a recovery copy may replace only the revision it acknowledged.
  const editorBase = baseText !== undefined ? baseHash ?? null : undefined;
  const expected = force === true ? overwriteHash ?? editorBase : baseHash;
  const currentHash = sha256(diskText);
  if (expected !== undefined && expected !== currentHash) {
    return { error: 'Spec changed on disk since it was loaded', conflict: true, currentHash };
  }
  const source = readSource(diskText);
  if (force !== true) return source;
  const recovering = !hasSteps(source.parsed) && canRecover;
  const merge = flowName && baseText !== undefined && hasSteps(source.parsed);
  if (!recovering && !merge) return source;

  // Model-only callers can rebuild a complete spec. An editor with the original text can also
  // preserve the catalog, comments and key order. Never silently discard an invalid recovery copy.
  if (baseText === undefined) return { rebuild: true };
  if (typeof baseText !== 'string' || sha256(baseText) !== baseHash) {
    return { error: 'The recovery copy does not match the version you opened. Nothing was saved.' };
  }
  const original = readSource(baseText);
  if (!hasSteps(original.parsed)) return { error: 'The recovery copy has no readable workflow. Nothing was saved.' };
  if (merge) return { ...source, original: original.parsed };
  return { ...original, recovered: true };
}
