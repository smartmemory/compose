/**
 * pipeline-spec-diff.js: where two versions of a workflow differ, in words (COMP-V2-ACCEPTANCE-FIXES-1 A05-N9).
 *
 * The save route compares what the person sent with what the file would hold. The Flow editor compares the text
 * in its YAML pane with what the editor can keep of it. Both use this file, so both call the same thing a loss.
 */

// ---------------------------------------------------------------------------
// Places in words
// ---------------------------------------------------------------------------

const FIELD_WORDS = {
  after: 'depends on', depends_on: 'depends on', do: 'instruction', intent: 'instruction', out: 'output contract', ensure: 'check',
  expr: '', on_fail: 'on fail', with: 'inputs', when: 'condition', entry: 'first flow (entry)',
};

/** ['flows', 'main', 'steps', 1, 'after', 0] -> 'step "join", depends on 1' (the flow is named when there are several). */
export function placeInWords(spec, keys) {
  const flowCount = Object.keys(spec?.flows ?? {}).filter((name) => name !== 'entry').length;
  const words = [];
  let fields = [];
  let node = spec;
  keys.map(String).forEach((key, i, all) => {
    node = node?.[key];
    const before = all[i - 1];
    if (i === 1 && all[0] === 'flows' && !(key === 'entry' && all.length === 2)) {
      if (flowCount > 1 || all[2] !== 'steps') words.push(`flow "${key}"`);
    } else if (before === 'steps' && /^\d+$/.test(key)) {
      words.push(node?.id ? `step "${node.id}"` : `inner step ${Number(key) + 1}`);
      fields = [];
    } else if ((key !== 'flows' && key !== 'steps') || i === all.length - 1) {
      fields.push(/^\d+$/.test(key) ? String(Number(key) + 1) : FIELD_WORDS[key] ?? key);
    }
  });
  return [...words, fields.filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

// ---------------------------------------------------------------------------
// Comparing
// ---------------------------------------------------------------------------

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** Same data. The order of the keys of a map says nothing, the order of a list does. */
export function sameData(a, b) {
  return firstDifference(a, b) === null;
}

/**
 * The keys that lead to the first difference, or null. With `extraAllowed`, `found` may hold keys that `wanted`
 * does not name (a save of one flow leaves alone what the editor did not send).
 */
export function firstDifference(wanted, found, { extraAllowed = false } = {}, at = []) {
  if (Object.is(wanted, found) || (wanted === 0 && found === 0)) return null;
  if (Array.isArray(wanted) && Array.isArray(found)) {
    for (let i = 0; i < Math.max(wanted.length, found.length); i += 1) {
      if (i >= wanted.length || i >= found.length) return [...at, i];
      const inner = firstDifference(wanted[i], found[i], { extraAllowed }, [...at, i]);
      if (inner) return inner;
    }
    return null;
  }
  if (!isMap(wanted) || !isMap(found)) return at;
  for (const key of Object.keys(wanted)) {
    if (!has(found, key)) return [...at, key];
    const inner = firstDifference(wanted[key], found[key], { extraAllowed }, [...at, key]);
    if (inner) return inner;
  }
  if (extraAllowed) return null;
  const extra = Object.keys(found).find((key) => !has(wanted, key));
  return extra === undefined ? null : [...at, extra];
}

const EMPTY_SAYS_NOTHING = ['after', 'depends_on', 'ensure', 'inputs'];
const isEmpty = (v) => v !== null && typeof v === 'object' && Object.keys(v).length === 0;

function withoutEmptyFields(steps) {
  if (!Array.isArray(steps)) return steps;
  return steps.map((step) => (isMap(step)
    ? Object.fromEntries(Object.entries(step).filter(([key, value]) => !(EMPTY_SAYS_NOTHING.includes(key) && isEmpty(value))))
    : step));
}

/** As plain data, without what says nothing: an empty list of dependencies or checks, an empty contracts block. */
export function comparable(spec) {
  const plain = JSON.parse(JSON.stringify(spec ?? null));
  if (!isMap(plain)) return plain;
  if (isEmpty(plain.contracts)) delete plain.contracts;
  for (const flow of [plain.workflow, ...Object.values(isMap(plain.flows) ? plain.flows : {})]) {
    if (isMap(flow) && has(flow, 'steps')) flow.steps = withoutEmptyFields(flow.steps);
  }
  return plain;
}
