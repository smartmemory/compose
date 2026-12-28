/**
 * pipeline-spec-sync.js: puts a whole edited workflow into the YAML document read from its file
 * (COMP-V2-ACCEPTANCE-FIXES-1 A05-N9). There is no list of fields here: every key of the workflow is written,
 * and a key the person took out is taken out. Only what differs is touched, so comments stay where they are.
 */
import YAML from 'yaml';
import { sameData } from '../lib/pipeline-spec-diff.js';

const isPlainMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nameOf = (pair) => String(pair.key?.value ?? pair.key);
const dataOf = (doc, node) => (YAML.isNode(node) ? node.toJS(doc) : node ?? null);

/** A new node for `value` with the comments of the node it replaces. */
export function replacement(doc, node, value) {
  const next = doc.createNode(value);
  if (YAML.isNode(node)) {
    for (const key of ['commentBefore', 'comment', 'spaceBefore']) if (node[key]) next[key] = node[key];
  }
  return next;
}

/** The pairs of `map` in the order of `names`. Pairs without a name in the list keep their place at the end. */
function reorder(map, names) {
  const at = new Map(names.map((name, i) => [name, i]));
  const rank = (pair) => at.get(nameOf(pair)) ?? names.length;
  const sorted = [...map.items].sort((a, b) => rank(a) - rank(b));
  if (sorted.some((pair, i) => pair !== map.items[i])) map.items = sorted;
}

/**
 * Make `map` say what `wanted` says.
 * @param {(path: string[], node: unknown) => boolean} leave true for what another writer looks after
 */
function syncMap(doc, map, wanted, leave, path) {
  const pairs = new Map(map.items.map((pair) => [nameOf(pair), pair]));
  for (const [name, pair] of pairs) {
    if (!Object.hasOwn(wanted, name) && !leave([...path, name], pair.value)) map.items.splice(map.items.indexOf(pair), 1);
  }
  for (const name of Object.keys(wanted)) {
    const pair = pairs.get(name);
    const here = [...path, name];
    if (!pair) map.items.push(doc.createPair(name, wanted[name]));
    else if (leave(here, pair.value)) continue;
    else if (YAML.isMap(pair.value) && isPlainMap(wanted[name])) syncMap(doc, pair.value, wanted[name], leave, here);
    else if (!sameData(wanted[name], dataOf(doc, pair.value))) pair.value = replacement(doc, pair.value, wanted[name]);
  }
  reorder(map, Object.keys(wanted));
}

/** The catalogue comment and the notes above the file hang on its first line. They stay on top when that line goes. */
function keepTopComment(map, sync) {
  const first = map.items[0]?.key;
  const comment = first?.commentBefore;
  sync();
  const now = map.items[0]?.key;
  if (!comment || !now || now === first) return;
  if (map.items.some((pair) => pair.key === first)) first.commentBefore = undefined;
  now.commentBefore = [comment, now.commentBefore].filter(Boolean).join('\n');
}

/**
 * Write everything of `wanted` into `doc`, except the steps of a flow that is there already: those are merged
 * step by step (`mergeStepNode`), so that a renamed step keeps its comments.
 */
export function syncSpec(doc, wanted, { reservedContract }) {
  if (!YAML.isMap(doc.contents)) {
    doc.contents = doc.createNode(wanted);
    return;
  }
  const isSteps = (path) => (path.length === 3 && path[0] === 'flows' && path[2] === 'steps')
    || (path.length === 2 && path[0] === 'workflow' && path[1] === 'steps');
  const leave = (path, node) => (isSteps(path) && YAML.isSeq(node) && Array.isArray(path.reduce((o, key) => o?.[key], wanted)))
    || (path.length === 2 && path[0] === 'contracts' && path[1] === reservedContract);
  // An empty contracts block says nothing: neither added to a file without one nor taken out.
  const target = { ...wanted };
  const contractsHere = doc.has('contracts');
  if (Object.keys(target.contracts ?? {}).length === 0) {
    if (contractsHere) target.contracts = {};
    else delete target.contracts;
  }
  keepTopComment(doc.contents, () => syncMap(doc, doc.contents, target, leave, []));
}
