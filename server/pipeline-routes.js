/**
 * pipeline-routes.js — Pipeline authoring REST routes.
 *
 * Routes:
 *   GET  /api/pipeline/templates          — list available pipeline templates
 *   GET  /api/pipeline/templates/:id/spec — full YAML spec for a template
 *   POST /api/pipeline/draft              — create a draft from template or inline spec
 *   GET  /api/pipeline/draft              — get current draft
 *   POST /api/pipeline/draft/approve      — approve and persist current draft
 *   POST /api/pipeline/draft/reject       — reject and discard current draft
 *   GET  /api/pipeline/specs              — list raw spec files (filename-keyed) [COMP-PIPE-EDIT-1]
 *   GET  /api/pipeline/runners            — runner, account, model and tools per step of a saved file [COMP-ROOM-FLEET]
 *   POST /api/pipeline/save               — save an edited model back to its source file [COMP-PIPE-EDIT-1]
 */

import { readdirSync, readFileSync, renameSync, unlinkSync, existsSync, mkdirSync, lstatSync, realpathSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import YAML from 'yaml';
import { tsCompatibilityOf } from '../lib/pipeline-compat.js';
import { checkWorkflow } from './pipeline-check.js';
import { replacement, syncSpec } from './pipeline-spec-sync.js';
import { sha256, workflowSource } from './pipeline-save-source.js';
import { mergeSharedEdits } from './pipeline-shared-edits.js';
import { comparable, firstDifference, placeInWords, sameData } from '../lib/pipeline-spec-diff.js';
import { readDocument } from '../lib/key-files.js';
import { replaceFile } from '../lib/replace-file.js';
import { loadPipelineProfiles } from '../lib/build.js';
import { runnerFactsOf } from './pipeline-runner-facts.js';
import { queryRunners as askStratum } from './stratum-client.js';

/**
 * Symlink/realpath containment guard (COMP-PIPE-EDIT — security). A bare-basename
 * check stops `..`/slashes but NOT a symlink that escapes the pipelines dir. This
 * resolves real paths and refuses anything that is a symlink or whose resolved
 * parent is not the (resolved) pipelines dir.
 *
 * Two modes:
 *   - mustExist:true  (read/overwrite an EXISTING file — /spec, /save): realpath
 *     the file itself, reject if it is a symlink or its real parent ≠ real dir.
 *   - mustExist:false (CREATE a new file — /save-as-template): the target may not
 *     exist yet, so realpath the DIR and require real(dirname(target)) === realDir;
 *     also reject if a node already sits at the target path AS a symlink.
 *
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
function assertWithinPipelines(pipelinesDir, filePath, { mustExist }) {
  try {
    const realDir = realpathSync(pipelinesDir);
    if (mustExist) {
      const realFile = realpathSync(filePath);
      if (lstatSync(filePath).isSymbolicLink() || dirname(realFile) !== realDir) {
        return { ok: false, error: 'refusing to read or write through a symlink or outside the pipelines dir' };
      }
    } else {
      // Create path: refuse a pre-existing symlink at the target, and require the
      // resolved parent directory to be the resolved pipelines dir.
      if (existsSync(filePath) && lstatSync(filePath).isSymbolicLink()) {
        return { ok: false, error: 'refusing to write through a symlink or outside the pipelines dir' };
      }
      const realParent = realpathSync(dirname(filePath));
      if (realParent !== realDir) {
        return { ok: false, error: 'refusing to write through a symlink or outside the pipelines dir' };
      }
    }
  } catch (e) {
    return { ok: false, error: `Cannot resolve spec path: ${e.message}` };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// Shipped Stratum files keep catalog metadata outside the engine schema. Read
// only the leading metadata comment block, preserving the original spec bytes.
function templateMetadata(parsed, raw) {
  if (parsed?.metadata) return parsed.metadata;
  const [header, ...lines] = raw.split(/\r?\n/);
  if (!/^#\s*metadata:\s*$/.test(header)) return null;
  const block = ['metadata:'];
  for (const line of lines) {
    if (!/^# {2,}\S/.test(line)) break;
    block.push(line.replace(/^# ?/, ''));
  }
  return YAML.parse(block.join('\n'))?.metadata;
}

/**
 * Catalogue data as the leading comment `templateMetadata` reads, one value per line. The engine has no field
 * for it: a `metadata:` key made a workflow nothing could start (COMP-V2-ACCEPTANCE-FIXES-1 N6).
 */
function metadataComment(metadata) {
  const lines = Object.entries(metadata)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `#   ${JSON.stringify(key).replace(/^"(\w+)"$/, '$1')}: ${JSON.stringify(value)}`);
  return ['# metadata:', ...lines, '', ''].join('\n');
}

/** A workflow with a real `metadata` key, with that data moved to the leading comment. Any other text as it is. */
function withMetadataAsComment(text) {
  const doc = YAML.parseDocument(text);
  const metadata = doc.toJS()?.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return text;
  const pairs = doc.contents.items;
  const at = pairs.findIndex((pair) => pair.key?.value === 'metadata');
  const comment = pairs[at].key.commentBefore;
  const next = pairs[at + 1]?.key;
  if (comment && next) next.commentBefore = [comment, next.commentBefore].filter(Boolean).join('\n');
  doc.delete('metadata');
  return metadataComment(metadata) + String(doc);
}

/** The approved workflow with its catalogue data, also when that came beside the text. */
function approvedText({ spec, metadata }) {
  const text = withMetadataAsComment(spec);
  const hasOwn = templateMetadata(YAML.parse(text), text);
  return hasOwn || !metadata ? text : metadataComment(metadata) + text;
}

function loadTemplates(pipelinesDir) {
  const templates = [];
  let files;
  try {
    files = readdirSync(pipelinesDir).filter(f => f.endsWith('.stratum.yaml'));
  } catch {
    return templates;
  }
  for (const file of files) {
    try {
      const path = join(pipelinesDir, file);
      if (!assertWithinPipelines(pipelinesDir, path, { mustExist: true }).ok) continue;
      const spec = readFileSync(path, 'utf-8');
      const parsed = YAML.parse(spec);
      const meta = templateMetadata(parsed, spec);
      if (!meta || typeof meta.id !== 'string' || !meta.id.trim()) continue;
      const steps = extractSteps(parsed);
      const compatibility = tsCompatibilityOf(spec);
      const summary = {
        id: meta.id,
        label: String(meta.label || meta.id),
        description: String(meta.description || ''),
        category: String(meta.category || 'general'),
        steps: steps.length,
        estimated_minutes: typeof meta.estimated_minutes === 'number' ? meta.estimated_minutes : 0,
        revision: sha256(spec),
        tsCompatible: compatibility.compatible,
        tsIncompatibleReason: compatibility.reason,
      };
      templates.push({ summary, file, spec, steps, metadata: { ...meta, ...summary } });
    } catch {
      // A broken template must not prevent reading its siblings.
    }
  }
  return templates;
}

/**
 * Extract steps from a parsed spec, version-aware.
 * v0.3: workflow.steps or flows.<name>.steps
 * v0.1: flows.<name>.steps or functions (as step list)
 */
function extractSteps(parsed) {
  // v0.3 with workflow.steps
  if (parsed?.workflow?.steps) {
    return parsed.workflow.steps.map(s => ({ id: s.id, ...s }));
  }

  // flows.<name>.steps (both v0.1 and v0.3)
  if (parsed?.flows) {
    // Helpers can appear first. Never substitute one for an explicit entry.
    if (typeof parsed.flows.entry === 'string') {
      const steps = parsed.flows[parsed.flows.entry]?.steps;
      return Array.isArray(steps) ? steps : [];
    }
    // Legacy multi-flow specs can name their main flow in workflow.name.
    const named = parsed.flows[parsed.workflow?.name];
    if (Array.isArray(named?.steps)) return named.steps;
    for (const flowName of Object.keys(parsed.flows)) {
      const flow = parsed.flows[flowName];
      if (Array.isArray(flow?.steps) && flow.steps.length > 0) {
        return flow.steps.map(s => ({ id: s.id, ...s }));
      }
    }
  }

  // Fallback: list functions as pseudo-steps (v0.1 function-only specs)
  if (parsed?.functions) {
    return Object.keys(parsed.functions).map(id => ({ id }));
  }

  return [];
}

// ---------------------------------------------------------------------------
// Spec discovery + save helpers (COMP-PIPE-EDIT-1)
// ---------------------------------------------------------------------------

/**
 * List raw spec files in the pipelines dir, keyed by filename (NOT metadata).
 * The editor also lists files without template metadata.
 * COMP-PIPELINE-QUARANTINE: each entry also carries `tsCompatible` — false for a
 * spec left on the retired v0.3 dialect, which the engine cannot run at all. The
 * editor lists specs it cannot execute, so the flag is what lets the surface say
 * so instead of presenting them as ordinary choices.
 *
 * @returns {Array<{ file, version, flows: string[], tsCompatible: boolean, tsIncompatibleReason: string|null }>}
 */
function listSpecFiles(pipelinesDir) {
  let files;
  try {
    files = readdirSync(pipelinesDir).filter(f => f.endsWith('.stratum.yaml'));
  } catch {
    return [];
  }
  const out = [];
  for (const file of files) {
    try {
      const raw = readDocument(join(pipelinesDir, file));
      const parsed = YAML.parse(raw);
      const compat = tsCompatibilityOf(raw);
      out.push({
        file,
        version: parsed?.version ?? null,
        flows: flowNamesOf(parsed),
        tsCompatible: compat.compatible,
        tsIncompatibleReason: compat.reason,
      });
    } catch {
      out.push({
        file,
        version: null,
        flows: [],
        tsCompatible: false,
        tsIncompatibleReason: 'spec is not parseable YAML',
      });
    }
  }
  return out;
}

/** Flow names with a non-empty steps[] (workflow.steps or flows.<name>.steps). */
function flowNamesOf(parsed) {
  const names = [];
  if (Array.isArray(parsed?.workflow?.steps)) {
    names.push(parsed.workflow.name || 'workflow');
  }
  if (parsed?.flows && typeof parsed.flows === 'object') {
    for (const name of Object.keys(parsed.flows)) {
      if (Array.isArray(parsed.flows[name]?.steps)) names.push(name);
    }
  }
  return names;
}

/**
 * Reconstruct a plain step object from a normalized model step, merging `_extra`
 * back so nothing the editor never surfaced is lost. Mirrors
 * src/lib/pipeline-model.js `denormalizeStep` (kept in sync; server cannot import
 * the frontend module). `id` leads; surfaced fields override `_extra` on clash.
 */
// D2/D3: the physical instruction key is VERSION-derived — `do` for TS v1,
// `intent` for v0.3 — never presence-derived. Mirrors src/lib/pipeline-model.js.
function intentKeyForVersion(version) {
  return version === 1 ? 'do' : 'intent';
}

// The dependency key is VERSION-derived too — `after` for TS v1, `depends_on` for
// v0.3. Mirrors src/lib/pipeline-model.js `depsKeyFor`.
function depsKeyFor(version) {
  return version === 1 ? 'after' : 'depends_on';
}

function denormalizeModelStep(step, version) {
  const out = { id: step.id };
  if (step._extra && typeof step._extra === 'object') {
    for (const key of Object.keys(step._extra)) out[key] = step._extra[key];
  }
  if (step.agent !== undefined) out.agent = step.agent;
  if (step.function !== undefined) out.function = step.function;
  // C3/D2/D3: write the instruction to its physical field so a serialized v1 step
  // never carries an undeclared `intent`. A NEW step (no `_intentKey`) defaults to
  // the spec version's key, not `intent`.
  if (step.intent !== undefined) out[step._intentKey || intentKeyForVersion(version)] = step.intent;
  if (step.inputs && Object.keys(step.inputs).length > 0) out.inputs = { ...step.inputs };
  if (step.output_contract !== undefined) out.output_contract = step.output_contract;
  if (Array.isArray(step.ensure) && step.ensure.length > 0) out.ensure = [...step.ensure];
  if (step.retries !== undefined) out.retries = step.retries;
  if (Array.isArray(step.depends_on) && step.depends_on.length > 0) out[depsKeyFor(version)] = [...step.depends_on];
  if (step.on_fail !== undefined) out.on_fail = step.on_fail;
  return out;
}

/**
 * Find a model flow by name. The flow-scoped model stores flows as an array of
 * { name, steps[] }.
 */
function modelFlow(model, flowName) {
  if (!model || !Array.isArray(model.flows)) return null;
  return model.flows.find(f => f && f.name === flowName) || null;
}

/**
 * F2: is this a GENUINE full-document (spec-wide) save? An omitted `flowName` is
 * NOT sufficient — a partial model (e.g. `{flows:[oneFlow]}`) with no flowName would
 * otherwise perform a one-flow write through the hash-OPTIONAL spec-wide branch,
 * bypassing E1's staleness guard. A true spec-wide save carries the authoritative
 * full document (`model._doc`) AND covers EVERY flow present on disk (flows with a
 * steps[] array, plus a workflow.steps single flow). Anything missing a disk flow
 * is a flow-scoped write in disguise → classified flow-scoped (baseHash required).
 */
function coversFullDocument(model, diskParsed) {
  if (!model || !model._doc || typeof model._doc !== 'object') return false;
  const diskFlowNames = new Set();
  if (diskParsed && diskParsed.flows && typeof diskParsed.flows === 'object') {
    for (const n of Object.keys(diskParsed.flows)) {
      if (Array.isArray(diskParsed.flows[n]?.steps)) diskFlowNames.add(n);
    }
  }
  if (Array.isArray(diskParsed?.workflow?.steps)) {
    diskFlowNames.add(diskParsed.workflow.name || 'workflow');
  }
  const modelFlowNames = new Set((model.flows || []).map(f => f && f.name).filter(Boolean));
  for (const n of diskFlowNames) {
    if (!modelFlowNames.has(n)) return false;
  }
  return true;
}

// The reserved built-in contract — never written as a user contract (mirrors
// src/lib/pipeline-model.js serializeContracts; server can't import the FE module).
const RESERVED_CONTRACT = 'TaskGraph';

/** The contracts object a model wants persisted, excluding the reserved TaskGraph. */
function serializeModelContracts(model) {
  const out = {};
  const contracts = (model && model.contracts && typeof model.contracts === 'object') ? model.contracts : {};
  for (const key of Object.keys(contracts)) {
    if (key === RESERVED_CONTRACT) continue;
    out[key] = contracts[key];
  }
  return out;
}

/**
 * The whole workflow a model stands for, as plain data: every key of `_doc` as it is, with the steps and the
 * contracts the editor changed. Mirrors src/lib/pipeline-model.js `modelToYamlObject` (the text of the YAML pane).
 */
function specOfModel(model) {
  const doc = (model?._doc && typeof model._doc === 'object') ? model._doc : {};
  const out = { ...doc, contracts: serializeModelContracts(model) };
  if (doc.flows && typeof doc.flows === 'object') out.flows = { ...doc.flows };
  for (const flow of model.flows ?? []) {
    if (!flow || flow.synthetic) continue; // shown for a file of functions only, never a flow of the file
    const steps = (flow.steps ?? []).map((s) => denormalizeModelStep(s, doc.version));
    if (isWorkflowBlock(doc, flow.name)) {
      out.workflow = { ...doc.workflow, steps };
    } else {
      out.flows ??= {};
      out.flows[flow.name] = { ...out.flows[flow.name], steps };
    }
  }
  return out;
}

/** The same for a file that is written from nothing: with the built-in contract, which the source file has. */
function wholeSpecOf(model) {
  const spec = specOfModel(model);
  const builtIn = model.contracts?.[RESERVED_CONTRACT];
  if (builtIn !== undefined) spec.contracts[RESERVED_CONTRACT] = builtIn;
  return spec;
}

/** Whether a model that is sent as the whole workflow really carries it: its document, and the steps of every flow in it. */
function carriesWholeSpec(model) {
  const doc = model._doc;
  return !!doc && typeof doc === 'object' && !Array.isArray(doc) && Object.keys(doc).length > 0 && coversFullDocument(model, doc);
}

/** Whether `name` is the flow of an older file's `workflow.steps`. */
function isWorkflowBlock(doc, name) {
  return Array.isArray(doc?.workflow?.steps) && name === (doc.workflow.name || 'workflow');
}

/** The part of a workflow that a save of one flow over a changed file (force) answers for. */
function onlyFlow(spec, name) {
  const { contracts } = spec;
  if (!spec.flows?.[name]) return { contracts, workflow: { steps: spec.workflow?.steps } };
  return { contracts, flows: { [name]: { steps: spec.flows[name].steps } } };
}

/**
 * A05-N9: the text about to be written against what the person sent. Null when everything is in it, else the
 * refusal in words. `scope`: a save of the whole file has to match it, a save of one flow may leave more in the file.
 */
function unsavedPart(text, model, diskParsed, { specWide, flowName, force }) {
  const sent = { ...model, _doc: model._doc ?? diskParsed };
  const spec = specOfModel(sent);
  const wanted = comparable(!specWide && force && flowName ? onlyFlow(spec, flowName) : spec);
  const found = comparable(YAML.parse(text));
  const builtIn = model.contracts?.[RESERVED_CONTRACT];
  if (builtIn !== undefined && !sameData(builtIn, diskParsed?.contracts?.[RESERVED_CONTRACT])) {
    return notSaved(`contract "${RESERVED_CONTRACT}"`, 'This name belongs to a contract that is built in. Give yours another name, then save again.');
  }
  if (found?.contracts) {
    delete found.contracts[RESERVED_CONTRACT];
    if (Object.keys(found.contracts).length === 0) delete found.contracts;
  }
  const keys = firstDifference(wanted, found, { extraAllowed: !specWide });
  return keys && notSaved(placeInWords(wanted, keys),
    'Undo this one change and save again, or make it in the workflow file with a text editor and then load the file again here.');
}

const notSaved = (place, next) => `Nothing was saved, your edits are still here. This part cannot be saved from here: ${place || 'the whole text'}. ${next}`;

/**
 * Merge a model's contracts into the freshly-parsed Document in place
 * (COMP-PIPE-EDIT-4). Only contracts that differ from disk or are new get a
 * `setIn` (preserving comments on unchanged contracts); contracts on disk but
 * absent from the model get a `deleteIn` (except the reserved TaskGraph).
 *
 * @param {YAML.Document} doc
 * @param {object} diskParsed — the same file's `YAML.parse` output (plain JS)
 * @param {object} model
 */
function mergeContracts(doc, diskParsed, model) {
  const wanted = serializeModelContracts(model);
  const onDisk = (diskParsed && diskParsed.contracts && typeof diskParsed.contracts === 'object')
    ? diskParsed.contracts : {};

  // Add / update changed contracts (skip unchanged to preserve their comments).
  for (const name of Object.keys(wanted)) {
    if (sameData(onDisk[name], wanted[name])) continue;
    doc.setIn(['contracts', name], doc.createNode(wanted[name]));
  }
  // Delete contracts present on disk but absent from the model (never TaskGraph).
  for (const name of Object.keys(onDisk)) {
    if (name === RESERVED_CONTRACT) continue;
    if (!(name in wanted)) doc.deleteIn(['contracts', name]);
  }
}

/**
 * Reconcile `flows.<name>.output`, `functions.<name>.output` and `workflow.output` on a save of ONE flow
 * (COMP-PIPE-EDIT-4). A contract rename in the model edits these values in `model._doc`; the save re-parses disk
 * and would otherwise miss them. Only a value that differs is written. A save of the whole file does not need it.
 */
function reconcileOutputRefs(doc, diskParsed, model) {
  const docOf = model && model._doc;
  if (!docOf || typeof docOf !== 'object') return;
  const update = (path, modelOut, diskOut) => {
    if (modelOut !== undefined && doc.hasIn(path) && !sameData(modelOut, diskOut)) doc.setIn(path, doc.createNode(modelOut));
  };
  for (const section of ['flows', 'functions']) {
    for (const name of Object.keys(docOf[section] ?? {})) {
      update([section, name, 'output'], docOf[section][name]?.output, diskParsed?.[section]?.[name]?.output);
    }
  }
  update(['workflow', 'output'], docOf.workflow?.output, diskParsed?.workflow?.output);
}

/** Resolve where a flow's steps live in the doc (flows.<name>.steps or workflow.steps). */
function stepsPathFor(doc, name) {
  if (doc.hasIn(['flows', name, 'steps'])) return ['flows', name, 'steps'];
  if (doc.hasIn(['workflow', 'steps'])) {
    const wfName = doc.getIn(['workflow', 'name']);
    if (wfName === name || (wfName == null && name === 'workflow')) return ['workflow', 'steps'];
  }
  return null;
}

/**
 * Propagate a contract rename to step.output_contract across EVERY flow, not just
 * the one being saved (COMP-PIPE-EDIT-4). The per-flow step merge only rewrites
 * the saved flow's steps, but renameContract changes output_contract on steps in
 * other flows too; without this, a multi-flow spec saved while editing one flow
 * would leave other flows' steps pointing at the old contract name. Only the
 * output_contract scalar is touched (matched by step id), so non-saved flows'
 * other fields/comments are untouched.
 */
function reconcileStepContractRefs(doc, model) {
  for (const flow of (model.flows || [])) {
    const path = stepsPathFor(doc, flow.name);
    if (!path) continue;
    const seq = doc.getIn(path, true);
    if (!seq || !Array.isArray(seq.items)) continue;
    for (const step of (flow.steps || [])) {
      if (step.output_contract === undefined) continue;
      const node = seq.items.find(it => it && typeof it.get === 'function' && it.get('id') === step.id);
      if (!node) continue;
      if (node.get('output_contract') !== step.output_contract) {
        node.set('output_contract', doc.createNode(step.output_contract));
      }
    }
  }
}

// Surfaced (editable) step fields, with the same include/omit rules as
// denormalizeModelStep so an absent/empty value clears the key.
const SURFACED_STEP_KEYS = ['agent', 'function', 'intent', 'inputs', 'output_contract', 'ensure', 'retries', 'depends_on', 'on_fail'];
function surfacedValue(step, key) {
  if (key === 'inputs') {
    return step.inputs && Object.keys(step.inputs).length > 0
      ? { present: true, value: { ...step.inputs } } : { present: false };
  }
  if (key === 'ensure') {
    return Array.isArray(step.ensure) && step.ensure.length > 0
      ? { present: true, value: [...step.ensure] } : { present: false };
  }
  if (key === 'depends_on') {
    return Array.isArray(step.depends_on) && step.depends_on.length > 0
      ? { present: true, value: [...step.depends_on] } : { present: false };
  }
  return step[key] !== undefined ? { present: true, value: step[key] } : { present: false };
}

// Leave unchanged YAML nodes intact and carry comments over when a value changes.
function updateStepValue(doc, map, key, value) {
  const node = map.get(key, true);
  if (!map.has(key) || !sameData(node?.toJSON?.() ?? map.get(key), value)) {
    map.set(key, replacement(doc, node, value));
  }
}

/**
 * Merge a normalized model step onto an EXISTING YAML map node in place.
 * Surfaced fields are overwritten from the model (or deleted when cleared).
 *
 * `_extra` (unsurfaced) handling depends on the save scope (COMP-PIPE-EDIT-6):
 *   - flow-scoped (specWide=false): ADDITIVE only — disk `_extra` keys are LEFT
 *     untouched (preserving values + comments) and absent model `_extra` keys are
 *     added. An incomplete client `_extra` can never silently delete a disk field.
 *   - spec-wide (specWide=true): model._doc is the authoritative full document, so
 *     `_extra` is fully reconciled — changed keys are UPDATED (only when different,
 *     to keep comments on unchanged nodes) and disk `_extra` keys absent from the
 *     model step are DELETED. The set of unsurfaced disk keys = all map keys minus
 *     `id` and the surfaced keys.
 */
function mergeStepNode(doc, mapNode, step, specWide = false) {
  const extra = (step._extra && typeof step._extra === 'object') ? step._extra : {};
  // C3/D2: the surfaced `intent` is written to its PHYSICAL field — `do` for TS v1,
  // `intent` for v0.3. Prefer the model's remembered key; fall back to the spec
  // VERSION (never the disk node's presence — a v1 step carrying both fields must
  // resolve to `do`, and the stray `intent` is cleaned up below).
  const intentKey = step._intentKey || (intentKeyForVersion(doc.get('version')));
  // The surfaced `depends_on` is written to its PHYSICAL field (`after` for v1).
  const depsKey = depsKeyFor(doc.get('version'));
  // Both scopes write changed values. A partial save may never drop unmentioned fields.
  for (const [key, value] of Object.entries(extra)) updateStepValue(doc, mapNode, key, value);
  if (specWide) {
    const surfacedSet = new Set(['id', ...SURFACED_STEP_KEYS, intentKey, 'after', 'depends_on']);
    // Delete unsurfaced disk keys absent from the model step's _extra.
    for (const item of [...(mapNode.items || [])]) {
      const k = item && item.key && item.key.value !== undefined ? item.key.value : (item && item.key);
      if (k == null || surfacedSet.has(k)) continue;
      if (!(k in extra)) mapNode.delete(k);
    }
  }
  if (mapNode.get('id') !== step.id) mapNode.set('id', step.id);
  for (const key of SURFACED_STEP_KEYS) {
    const { present, value } = surfacedValue(step, key);
    // C3: the `intent` surfaced key maps to its physical field (`do`/`intent`).
    const diskKey = key === 'intent' ? intentKey : key === 'depends_on' ? depsKey : key;
    if (present) updateStepValue(doc, mapNode, diskKey, value);
    else if (mapNode.has(diskKey)) mapNode.delete(diskKey);
    // Never leave the stale sibling — e.g. a python-era `intent` on a v1 step.
    if (key === 'intent') {
      const stray = intentKey === 'do' ? 'intent' : 'do';
      if (mapNode.has(stray)) mapNode.delete(stray);
    }
    // Same for the dependency key: a node never carries both `after` and `depends_on`.
    if (key === 'depends_on') {
      const strayDep = depsKey === 'after' ? 'depends_on' : 'after';
      if (mapNode.has(strayDep)) mapNode.delete(strayDep);
    }
  }
  return mapNode;
}

/** What an answer says about the engine's check: nothing hidden when it did not happen. */
function checkedFields(check, done) {
  return check.checked ? { checked: true } : { checked: false, notice: `${done}, but not checked: ${check.why}.` };
}

// ---------------------------------------------------------------------------
// Workspace-local draft state (disk is authoritative)
// ---------------------------------------------------------------------------

const DRAFT_FILE = 'pipeline-draft.json';
const NOT_WRITTEN = 'Compose could not write to the project folder. Check that the folder is writable and the disk has room, then try again.';
const DRAFT_STAYS = 'It is still waiting, because Compose may not change the project folder. Make the folder writable, then try again.';

function saveDraft(dataDir, draft) {
  mkdirSync(dataDir, { recursive: true });
  replaceFile(join(dataDir, DRAFT_FILE), JSON.stringify(draft, null, 2), { flush: true });
}

/** The waiting draft, or why there is none to show: 'damaged' (no draft in the file) or 'closed' (the file does not open). */
function readDraft(dataDir) {
  const p = join(dataDir, DRAFT_FILE);
  if (!existsSync(p)) return { draft: null, unreadable: null };
  let text;
  try {
    text = readFileSync(p, 'utf-8');
  } catch (err) {
    console.warn(`WARNING pipeline-routes: the waiting draft ${p} does not open: ${err.message}`);
    return { draft: null, unreadable: 'closed' };
  }
  try {
    const draft = JSON.parse(text);
    if (typeof draft?.draftId === 'string' && typeof draft.spec === 'string') return { draft, unreadable: null };
  } catch { /* said below */ }
  console.warn(`WARNING pipeline-routes: the waiting draft ${p} is damaged`);
  return { draft: null, unreadable: 'damaged' };
}

const loadDraft = (dataDir) => readDraft(dataDir).draft;

/** Nobody can answer a damaged draft. It makes room for the next one and stays beside it under another name. */
function setAsideDraft(dataDir) {
  const kept = join(dataDir, `pipeline-draft.damaged-${Date.now()}.json`);
  renameSync(join(dataDir, DRAFT_FILE), kept);
  console.warn(`WARNING pipeline-routes: the damaged draft is kept as ${kept}`);
}

/** Take the waiting draft away. False when it is still there (a folder nobody may write to). */
function clearDraft(dataDir) {
  const p = join(dataDir, DRAFT_FILE);
  try {
    if (existsSync(p)) unlinkSync(p);
  } catch (err) {
    console.warn(`WARNING pipeline-routes: the waiting draft ${p} cannot be removed: ${err.message}`);
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Route attachment
// ---------------------------------------------------------------------------

/**
 * Attach pipeline authoring routes to an Express app.
 *
 * @param {object} app — Express app
 * @param {{
 *   broadcastMessage: function,
 *   scheduleBroadcast: function,
 *   getDataDir: function,
 *   getPipelinesDir: function,
 *   stratumClient?: { validate(text: string): Promise<{ valid: boolean, errors?: object[] }> } | null,
 * }} deps
 */
export function attachPipelineRoutes(app, { broadcastMessage, scheduleBroadcast, getDataDir, getPipelinesDir, stratumClient, queryRunners = askStratum }) {
  // Express 4 does not catch a rejected async handler: answer it instead of leaving the request hanging.
  // An error of the file system (it has a syscall) is told in plain words after `outcome`; its own text is for the console.
  const safe = (fn, outcome = '') => (req, res) => fn(req, res).catch((error) => {
    const raw = String(error?.message ?? error);
    console.warn(`WARNING pipeline-routes: ${req.method} ${req.path}: ${raw}`);
    if (res.headersSent) return;
    res.status(500).json(outcome && error?.syscall ? { error: `${outcome} ${NOT_WRITTEN}`, detail: raw } : { error: raw });
  });

  // GET /api/pipeline/templates
  app.get('/api/pipeline/templates', (_req, res) => {
    const templates = loadTemplates(getPipelinesDir());
    res.json({ templates: templates.map(t => t.summary) });
  });

  // GET /api/pipeline/templates/:id/spec
  app.get('/api/pipeline/templates/:id/spec', (req, res) => {
    const templates = loadTemplates(getPipelinesDir());
    const matches = templates.filter(t => t.summary.id === req.params.id);
    if (matches.length > 1) return res.status(409).json({ error: 'Duplicate template ID' });
    const tmpl = matches[0];
    if (!tmpl) return res.status(404).json({ error: `Template "${req.params.id}" not found` });

    res.json({ spec: tmpl.spec, revision: tmpl.summary.revision });
  });

  // POST /api/pipeline/draft
  app.post('/api/pipeline/draft', safe(async (req, res) => {
    const { templateId, spec: inlineSpec, metadata: inlineMeta } = req.body || {};
    const dataDir = getDataDir();

    let spec;
    let metadata;
    let parsed;
    let template;
    if (templateId) {
      const matches = loadTemplates(getPipelinesDir()).filter(t => t.summary.id === templateId);
      if (matches.length > 1) return res.status(409).json({ error: 'Duplicate template ID' });
      template = matches[0];
      if (!template) return res.status(404).json({ error: 'Template not found' });
      if (req.body.templateRevision !== undefined) {
        if (req.body.templateRevision !== template.summary.revision)
          return res.status(409).json({ error: 'Template changed. Refresh the list and review it again.' });
      }
      spec = template.spec;
      metadata = template.metadata;
    } else if (inlineSpec) {
      // Inline spec
      spec = inlineSpec;
      try {
        parsed = YAML.parse(spec);
      } catch (e) {
        return res.status(400).json({ error: `Invalid YAML: ${e.message}` });
      }
      metadata = parsed?.metadata || inlineMeta;
      if (!metadata || !metadata.id) {
        return res.status(400).json({ error: 'Spec must include a metadata block with at least an id field, or metadata must be provided separately' });
      }
    } else {
      return res.status(400).json({ error: 'Provide either templateId or spec + metadata' });
    }

    // A draft waits for a person's answer. No other one takes its place, however it is sent.
    const waiting = readDraft(dataDir);
    if (waiting.draft) return res.status(409).json({ error: 'A draft already exists. Refresh to review it first.' });
    if (waiting.unreadable === 'closed')
      return res.status(409).json({ error: 'A draft is waiting, but Compose may not read it. Make the project folder readable, then try again.' });
    if (waiting.unreadable) setAsideDraft(dataDir);

    const steps = template?.steps ?? extractSteps(parsed);
    const draftId = randomUUID();

    const draft = {
      draftId,
      ...(template && { source: { file: template.file, revision: template.summary.revision } }),
      spec,
      metadata,
      steps,
      createdAt: new Date().toISOString(),
      status: 'pending',
    };

    saveDraft(dataDir, draft);

    broadcastMessage({ type: 'pipelineDraft', ...draft });

    res.json(draft);
  }, 'No draft was made.'));

  // GET /api/pipeline/draft
  app.get('/api/pipeline/draft', (_req, res) => {
    const { draft, unreadable } = readDraft(getDataDir());
    res.json({ draft, ...(unreadable && { unreadable }) });
  });

  // POST /api/pipeline/draft/approve
  app.post('/api/pipeline/draft/approve', safe(async (req, res) => {
    const { draftId } = req.body || {};
    const dataDir = getDataDir();
    const draft = loadDraft(dataDir);

    if (!draft) return res.status(404).json({ error: 'No draft to approve' });
    if (draft.draftId !== draftId) return res.status(409).json({ error: 'Draft ID mismatch' });
    if (req.body.revision !== undefined && req.body.revision !== sha256(draft.spec)) {
      return res.status(409).json({ error: 'Draft content changed. Review the current copy.' });
    }

    // Validate spec before approval
    try {
      YAML.parse(draft.spec);
    } catch (parseErr) {
      return res.status(422).json({ error: `Invalid YAML: ${parseErr.message}` });
    }
    const check = await checkWorkflow(draft.spec, stratumClient);
    if (!check.ok) return res.status(422).json({ error: check.error, errors: check.errors });

    // Validation may have yielded to another reviewer. Keep the replacement draft.
    const current = loadDraft(dataDir);
    if (current?.draftId !== draftId || current.spec !== draft.spec)
      return res.status(409).json({ error: 'Draft changed during validation. Review the current draft.' });

    // Write approved spec to approved-specs/
    const approvedDir = join(dataDir, 'approved-specs');
    mkdirSync(approvedDir, { recursive: true });
    const specPath = join(approvedDir, `${draftId}.yaml`);
    replaceFile(specPath, approvedText(draft), { flush: true });

    // Only delete draft AFTER spec file written
    if (!clearDraft(dataDir)) {
      unlinkSync(specPath);
      return res.status(500).json({ error: `Nothing was approved. ${DRAFT_STAYS}` });
    }

    broadcastMessage({
      type: 'pipelineDraftResolved',
      draftId,
      outcome: 'approved',
      specPath,
    });

    res.json({ ok: true, specPath, draftId, started: false, ...checkedFields(check, 'Approved') });
  }, 'Nothing was approved. The draft is still waiting.'));

  // POST /api/pipeline/draft/reject
  app.post('/api/pipeline/draft/reject', (req, res) => {
    const { draftId } = req.body || {};
    const dataDir = getDataDir();
    const draft = loadDraft(dataDir);

    if (!draft) return res.status(404).json({ error: 'No draft to reject' });
    if (draft.draftId !== draftId) return res.status(409).json({ error: 'Draft ID mismatch' });
    if (req.body.revision !== undefined && req.body.revision !== sha256(draft.spec)) {
      return res.status(409).json({ error: 'Draft content changed. Review the current copy.' });
    }

    if (!clearDraft(dataDir)) return res.status(500).json({ error: `The draft was not rejected. ${DRAFT_STAYS}` });

    broadcastMessage({
      type: 'pipelineDraftResolved',
      draftId,
      outcome: 'rejected',
    });

    res.json({ ok: true, draftId, outcome: 'rejected', started: false });
  });

  // GET /api/pipeline/specs — filename-keyed spec discovery (COMP-PIPE-EDIT-1).
  app.get('/api/pipeline/specs', (_req, res) => {
    res.json({ specs: listSpecFiles(getPipelinesDir()) });
  });

  // GET /api/pipeline/spec?file=<name> — raw YAML text for one spec, keyed by
  // filename (NOT metadata id — the shipped specs carry metadata as a comment
  // the template loader can't see, so /templates/:id/spec misses them).
  app.get('/api/pipeline/spec', (req, res) => {
    const file = req.query?.file;
    if (!file || typeof file !== 'string' || basename(file) !== file || !file.endsWith('.stratum.yaml')) {
      return res.status(400).json({ error: 'file must be a bare *.stratum.yaml filename' });
    }
    const pipelinesDir = getPipelinesDir();
    const filePath = join(pipelinesDir, file);
    if (!existsSync(filePath)) {
      return res.status(404).json({ error: `Spec "${file}" not found` });
    }
    // Symlink/containment guard: never read through a symlink or a resolved path
    // outside the pipelines dir (basename alone does not stop symlink escape).
    {
      const guard = assertWithinPipelines(pipelinesDir, filePath, { mustExist: true });
      if (!guard.ok) return res.status(400).json({ error: guard.error });
    }
    const text = readFileSync(filePath, 'utf-8');
    // COMP-PIPE-EDIT-6: sha-256 of the on-disk text as a conflict-detection
    // baseline. Computed on the file only (never on a serialized model), so it
    // stays a true disk-divergence signal.
    res.json({ file, text, hash: sha256(text) });
  });

  // GET /api/pipeline/runners?file=<name>: what each step of the SAVED file would run on. Reads settings,
  // starts no agent. `hash` says which version of the file was looked up.
  // Contract: contracts/pipeline-runners.schema.json
  app.get('/api/pipeline/runners', safe(async (req, res) => {
    const file = req.query?.file;
    if (!file || typeof file !== 'string' || basename(file) !== file || !file.endsWith('.stratum.yaml')) {
      return res.status(400).json({ error: 'file must be a bare *.stratum.yaml filename' });
    }
    const pipelinesDir = getPipelinesDir();
    const filePath = join(pipelinesDir, file);
    if (!existsSync(filePath)) return res.status(404).json({ error: `Spec "${file}" not found` });
    const guard = assertWithinPipelines(pipelinesDir, filePath, { mustExist: true });
    if (!guard.ok) return res.status(400).json({ error: guard.error });
    const text = readFileSync(filePath, 'utf-8');
    const answer = await runnerFactsOf({
      text, cwd: dirname(pipelinesDir), queryRunners, readProfiles: () => loadPipelineProfiles(filePath),
    });
    return res.json({ file, hash: sha256(text), ...answer });
  }));

  // POST /api/pipeline/save — save an edited model back to its source file.
  // Body: { file, model, flowName }. Mutates the on-disk YAML Document in place
  // so the `# metadata:` comment header, body comments, key ordering, and every
  // untouched flow/field survive (COMP-PIPE-EDIT-1).
  app.post('/api/pipeline/save', safe(async (req, res) => {
    const { file, flowName, force, wholeSpec } = req.body || {};
    let model = req.body?.model;

    if (!file || typeof file !== 'string') {
      return res.status(400).json({ error: 'file is required' });
    }
    // Path-traversal-safe: reject anything whose basename differs (no slashes / ..).
    if (basename(file) !== file || !file.endsWith('.stratum.yaml')) {
      return res.status(400).json({ error: 'file must be a bare *.stratum.yaml filename' });
    }
    const pipelinesDir = getPipelinesDir();
    const filePath = join(pipelinesDir, file);
    if (!existsSync(filePath)) {
      return res.status(400).json({ error: `Spec "${file}" not found in pipelines dir` });
    }
    // Symlink/containment guard: never write through a symlink or to a resolved
    // path outside the pipelines dir (basename alone does not stop symlink escape).
    {
      const guard = assertWithinPipelines(pipelinesDir, filePath, { mustExist: true });
      if (!guard.ok) return res.status(400).json({ error: guard.error });
    }
    if (!model || !Array.isArray(model.flows)) {
      return res.status(400).json({ error: 'model with flows[] is required' });
    }
    if (wholeSpec === true && !carriesWholeSpec(model)) {
      return res.status(400).json({ error: 'A save of the whole workflow has to carry the whole workflow. Nothing was saved, your edits are still here.' });
    }

    let diskText;
    try {
      diskText = readFileSync(filePath, 'utf-8');
    } catch (e) {
      return res.status(400).json({ error: `Cannot read current spec: ${e.message}` });
    }

    // Only a complete model may restore a damaged workflow. Keep diskText unchanged so the
    // comparison after engine validation catches a second writer even during recovery.
    const source = workflowSource(diskText, req.body, force === true && carriesWholeSpec(model) && (!flowName || modelFlow(model, flowName)));
    if (source.error) return res.status(source.conflict ? 409 : 400).json(source);
    const { doc, parsed: diskParsed, recovered } = source;
    if (source.original) {
      try { model = mergeSharedEdits(model, flowName, source.original, diskParsed); }
      catch (error) { return res.status(422).json({ error: error.message }); }
    }
    if (source.rebuild) {
      const comment = /^(?:[ \t]*(?:#.*)?\r?\n)*/.exec(diskText)[0]; // what is left of the head, a template's catalogue data included
      const spec = wholeSpecOf(model);
      const text = comment + YAML.stringify(spec);
      return await checkAndWrite(text, () => unsavedPart(text, model, spec, { specWide: true, flowName, force }),
        'Saved. The file on disk was empty or damaged, so the whole workflow was written again. Comments in the old file may be missing.');
    }

    // A SPEC-WIDE save treats model._doc as the authoritative full document:
    // every key is written, changed or taken out (syncSpec, A05-N9). The flow-scoped path stays
    // additive and never touches other flows/blocks. This classification now drives
    // MERGE BEHAVIOR ONLY (full replace vs additive) — it never relaxes the baseHash
    // guard above (G1). An omitted `flowName` alone does NOT make a save spec-wide:
    // the model must genuinely cover the full document (model._doc + every disk flow),
    // else a partial model writes additively as a flow-scoped save.
    // The editor says so itself (wholeSpec): only then can a flow that is on disk be taken out.
    const specWide = recovered || (!flowName && (wholeSpec === true || coversFullDocument(model, diskParsed)));
    // First, because the step merge reads the version of the document.
    if (specWide) syncSpec(doc, specOfModel(model), { reservedContract: RESERVED_CONTRACT });

    // Determine which flows to write back. If flowName is given, write only that
    // flow (the editor edits one flow at a time); otherwise write every flow the
    // model carries that exists in the document.
    const flowsToWrite = flowName && !recovered
      ? [flowName]
      : model.flows.filter(f => f && !f.synthetic).map(f => f.name).filter(Boolean);

    for (const name of flowsToWrite) {
      const flow = modelFlow(model, name);
      if (!flow) {
        return res.status(400).json({ error: `Flow "${name}" not present in model` });
      }

      // Where do this flow's steps live? Prefer flows.<name>.steps; fall back to
      // workflow.steps only on an exact name match (or the synthetic 'workflow'
      // name when the doc omits workflow.name) — never on a blanket null match.
      let stepsPath = null;
      if (doc.hasIn(['flows', name, 'steps'])) {
        stepsPath = ['flows', name, 'steps'];
      } else if (doc.hasIn(['workflow', 'steps'])) {
        const wfName = doc.getIn(['workflow', 'name']);
        if (wfName === name || (wfName == null && name === 'workflow')) {
          stepsPath = ['workflow', 'steps'];
        }
      }
      if (!stepsPath) {
        return res.status(400).json({ error: `Flow "${name}" has no steps location in the spec` });
      }

      // Merge in place: existing steps are mutated by id (preserving disk-only
      // fields/comments), new steps are created, dropped steps are removed, and
      // the sequence is reordered to match the model.
      const seq = doc.getIn(stepsPath, true);
      const oldById = new Map();
      for (const item of (seq?.items || [])) {
        const id = item && typeof item.get === 'function' ? item.get('id') : undefined;
        if (id != null) oldById.set(id, item);
      }
      seq.items = (flow.steps || []).map((step) => {
        // Match a renamed step to its ORIGINAL disk node via _renamedFrom FIRST
        // (so a rename chain like A->B, B->C maps each step to its true node),
        // else by current id. Consume the matched node so it is never claimed
        // twice. Unmatched steps are created fresh.
        let existing;
        if (step._renamedFrom != null && oldById.has(step._renamedFrom)) {
          existing = oldById.get(step._renamedFrom);
          oldById.delete(step._renamedFrom);
        } else if (oldById.has(step.id)) {
          existing = oldById.get(step.id);
          oldById.delete(step.id);
        }
        return existing
          ? mergeStepNode(doc, existing, step, specWide)
          : doc.createNode(denormalizeModelStep(step, doc.get('version')));
      });
    }

    // A save of ONE flow brings the contracts and the names that follow a rename along (COMP-PIPE-EDIT-4).
    // Order matters: the output refs read the contracts of the file as they were.
    if (!specWide && model.contracts && typeof model.contracts === 'object') {
      reconcileOutputRefs(doc, diskParsed, model);
      reconcileStepContractRefs(doc, model);
      mergeContracts(doc, diskParsed, model);
    }

    // A05-N9: what is about to be written, read back and compared with what the person sent.
    let out;
    return await checkAndWrite(() => (out = String(doc)), () => unsavedPart(out, model, diskParsed, { specWide, flowName, force }),
      recovered ? 'The file was empty or damaged. The workflow was restored from your open copy.' : null);

    /** The last steps of every save: nothing lost, the engine's check, nobody else came in between, then the whole file at once. */
    async function checkAndWrite(textOrMake, unsavedIn, done) {
      let text;
      let unsaved;
      try {
        text = typeof textOrMake === 'function' ? textOrMake() : textOrMake;
        unsaved = unsavedIn();
      } catch (e) {
        console.warn(`WARNING pipeline-routes: the edited ${file} does not make a workflow file: ${e.message}`);
        unsaved = notSaved('a block that the file repeats in several places (& and *)',
          'Undo the change to this block and save again, or make it in the workflow file with a text editor and then load the file again here.');
      }
      if (unsaved) return res.status(422).json({ error: unsaved });

      // N5: the engine's own check. A refused workflow never replaces the file.
      const check = await checkWorkflow(text, stratumClient);
      if (!check.ok) return res.status(422).json({ error: check.error, errors: check.errors });

      // The check yielded: another save, or a link put in the file's place, may have come in between. This
      // text was merged into what was read above, so it is not written over anything else (force included).
      let latest = null;
      if (assertWithinPipelines(pipelinesDir, filePath, { mustExist: true }).ok) latest = readFileSync(filePath, 'utf-8');
      if (latest !== diskText) {
        return res.status(409).json({
          error: 'Spec changed on disk since it was loaded', conflict: true, currentHash: latest === null ? null : sha256(latest),
        });
      }

      replaceFile(filePath, text, { flush: true });
      const written = readFileSync(filePath, 'utf-8');
      if (written !== text) {
        return res.status(409).json({ error: 'Spec changed on disk while it was saved', conflict: true, currentHash: sha256(written) });
      }
      // COMP-PIPE-EDIT-6: return the hash of the freshly-written text so the editor
      // updates its conflict baseline (editorSpecHash) without an extra GET.
      const fields = checkedFields(check, 'Saved');
      if (done) fields.notice = [done, fields.notice].filter(Boolean).join(' ');
      return res.json({ ok: true, file, hash: sha256(text), text, ...fields });
    }
  }, 'Your edits are still here.'));

  // POST /api/pipeline/save-as-template — write the current model as a NEW
  // discoverable template file (COMP-PIPE-EDIT-7). Body:
  //   { filename, model, metadata: { id, label?, description?, category? } }
  // Create-only (refuses to overwrite); refuses an id colliding with any existing
  // spec's metadata.id (the template system keys on metadata.id). The catalogue data goes
  // into the leading comment, as in the shipped templates, so the engine accepts the file.
  app.post('/api/pipeline/save-as-template', safe(async (req, res) => {
    const { filename, model, metadata } = req.body || {};

    if (!filename || typeof filename !== 'string'
        || basename(filename) !== filename || !filename.endsWith('.stratum.yaml')) {
      return res.status(400).json({ error: 'filename must be a bare *.stratum.yaml filename' });
    }
    if (!model || !Array.isArray(model.flows)) {
      return res.status(400).json({ error: 'model with flows[] is required' });
    }
    if (!metadata || typeof metadata !== 'object' || !metadata.id || typeof metadata.id !== 'string') {
      return res.status(400).json({ error: 'metadata.id is required' });
    }

    const pipelinesDir = getPipelinesDir();
    const filePath = join(pipelinesDir, filename);

    // Symlink/containment guard FIRST: refuse a target that is a symlink or whose
    // resolved parent escapes the pipelines dir, before the create-only check (so a
    // symlink-escape reports as such, not as "already exists").
    {
      const guard = assertWithinPipelines(pipelinesDir, filePath, { mustExist: false });
      if (!guard.ok) return res.status(400).json({ error: guard.error });
    }

    // Create-only: refuse to overwrite an existing file (editing is /save).
    if (existsSync(filePath)) {
      return res.status(400).json({ error: `File "${filename}" already exists (create-only; use /save to edit)` });
    }

    // Refuse a metadata.id that collides with any existing spec's metadata.id.
    const idTaken = () => {
      const existing = loadTemplates(pipelinesDir).find(t => t.summary.id === metadata.id);
      if (existing) res.status(409).json({ error: `metadata.id "${metadata.id}" already used by ${existing.file}` });
      return !!existing;
    };
    if (idTaken()) return;

    // Build the spec object: version/flows passthrough from the model + the
    // serialized contracts block, under the catalogue comment.
    const spec = wholeSpecOf(model);
    delete spec.metadata; // goes into the comment

    let text;
    try {
      text = metadataComment(metadata) + YAML.stringify(spec);
      const lost = firstDifference(comparable(spec), comparable(YAML.parse(text)));
      if (lost) return res.status(422).json({ error: `Nothing was saved. This part cannot go into a template: ${placeInWords(spec, lost)}.` });
    } catch (e) {
      return res.status(400).json({ error: `Refusing to write invalid YAML: ${e.message}` });
    }

    const check = await checkWorkflow(text, stratumClient);
    if (!check.ok) return res.status(422).json({ error: check.error, errors: check.errors });
    if (idTaken()) return; // another template may have been saved while the check ran

    try {
      replaceFile(filePath, text, { create: true, flush: true }); // create-only, a link put there meanwhile included
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      return res.status(400).json({ error: `File "${filename}" already exists (create-only; use /save to edit)` });
    }
    if (readFileSync(filePath, 'utf-8') !== text) {
      return res.status(409).json({ error: 'Another program changed the template while it was saved. Open it and check it.' });
    }
    res.json({ ok: true, file: filename, ...checkedFields(check, 'Saved') });
  }, 'The template was not saved.'));
}
