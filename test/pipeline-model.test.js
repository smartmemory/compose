/**
 * pipeline-model.test.js — Unit tests for the pure pipeline-model lib (COMP-PIPE-EDIT-1 / T1).
 *
 * The module is framework-free: it receives an already-parsed JS object (from
 * `YAML.parse`) and returns/manipulates a flow-scoped in-memory model. Step
 * identity is (flowName, id), including after the v1 conversion flattened the
 * production review fanout into the entry flow.
 */
// COMPOSE-GOLDEN-LEAK-1: scrub inherited GIT_* redirection before any git call, even under a bare `node --test`.
import './helpers/git-env-scrub.js';
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const {
  specToModel,
  stepKindWords,
  flowSteps,
  listEditableFlows,
  modelToSpecObject,
  validateFlow,
  renameStep,
  canDeleteStep,
  deleteStep,
  addDependency,
  removeDependency,
  wouldCreateCycle,
  addContract,
  renameContract,
  deleteContract,
  canDeleteContract,
  setContractField,
  removeContractField,
  renameContractField,
  serializeContracts,
} = await import(`${ROOT}/src/lib/pipeline-model.js`);

const buildSpecText = readFileSync(`${ROOT}/pipelines/build.stratum.yaml`, 'utf-8');
// COMP-PIPELINE-QUARANTINE: this was `pipelines/research.stratum.yaml`, used as a
// convenient v0.1 example. That spec is v1 now, so the v0.1 branch of specToModel
// — which still has to read the old dialect for a user workspace that pins an old
// spec — would have silently stopped being exercised. The fixture is inline now so
// it cannot drift out from under the test again.
const researchSpecText = [
  'version: "0.1"',
  'contracts:',
  '  ResearchResult:',
  '    phase:   {type: string}',
  '    summary: {type: string}',
  'functions:',
  '  gather:',
  '    mode: compute',
  '    intent: "Collect sources."',
  '    output: ResearchResult',
  '  analyze:',
  '    mode: compute',
  '    intent: "Synthesize findings."',
  '    output: ResearchResult',
  '  report:',
  '    mode: compute',
  '    intent: "Write the report."',
  '    output: ResearchResult',
  'flows:',
  '  research:',
  '    input:',
  '      task: {type: string}',
  '    output: ResearchResult',
  '    steps:',
  '      - id: gather',
  '        function: gather',
  '      - id: analyze',
  '        function: analyze',
  '        depends_on: [gather]',
  '      - id: report',
  '        function: report',
  '        depends_on: [analyze]',
  '',
].join('\n');
const newSpecText = readFileSync(`${ROOT}/pipelines/new.stratum.yaml`, 'utf-8');

function parseBuild() { return YAML.parse(buildSpecText); }
function parseResearch() { return YAML.parse(researchSpecText); }
function parseNew() { return YAML.parse(newSpecText); }

// ---------------------------------------------------------------------------
// specToModel — multi-flow, duplicate ids per flow
// ---------------------------------------------------------------------------

describe('specToModel — multi-flow document', () => {
  test('returns multiple flows from build.stratum.yaml', () => {
    const model = specToModel(parseBuild());
    assert.equal(model.version, 1);
    const names = model.flows.map(f => f.name);
    // `flows.entry` is metadata; all actual flow objects should appear.
    assert.ok(names.includes('build'));
    assert.ok(names.includes('review_check'));
    assert.ok(names.includes('coverage_check'));
    assert.equal(model.flows.length, 3);
  });

  test('keeps flattened entry review steps distinct from the review subflow', () => {
    const model = specToModel(parseBuild());
    const reviewCheckReview = flowSteps(model, 'review_check').find(s => s.id === 'review');
    const buildReviewMerge = flowSteps(model, 'build').find(s => s.id === 'review_merge');
    assert.ok(reviewCheckReview, 'review_check has a step id `review`');
    assert.ok(buildReviewMerge, 'build has the flattened review_merge step');
    assert.equal(reviewCheckReview.kind, 'agent');
    assert.notEqual(reviewCheckReview.agent, undefined);
    assert.equal(buildReviewMerge.agent, 'claude');
    assert.notEqual(reviewCheckReview.id, buildReviewMerge.id);
  });

  test('contracts are exposed on the model', () => {
    const model = specToModel(parseBuild());
    assert.ok(model.contracts.PhaseResult);
    assert.ok(model.contracts.ReviewResult);
    assert.ok(model.contracts.TaskGraph);
  });

  test('v1 new spec is treated as one editable flow', () => {
    const model = specToModel(parseNew());
    assert.equal(model.version, 1);
    const names = model.flows.map(f => f.name);
    // `new` uses flows.new.steps; one editable flow.
    assert.ok(names.includes('new'));
    assert.ok(flowSteps(model, 'new').length > 0);
  });

  test('v0.1 function-step spec loads with flow steps (research)', () => {
    const model = specToModel(parseResearch());
    assert.equal(model.version, '0.1');
    const steps = flowSteps(model, 'research');
    assert.deepEqual(steps.map(s => s.id), ['gather', 'analyze', 'report']);
    // function-step: function set, no agent.
    assert.equal(steps[0].function, 'gather');
  });
});

// ---------------------------------------------------------------------------
// flowSteps — normalized step shape
// ---------------------------------------------------------------------------

describe('flowSteps — normalized shape', () => {
  test('normalizes a step to the full field set with _extra carrying unsurfaced fields', () => {
    const model = specToModel(parseBuild());
    const exploreDesign = flowSteps(model, 'build').find(s => s.id === 'explore_design');
    const keys = Object.keys(exploreDesign).sort();
    assert.deepEqual(keys, [
      '_extra', '_intentKey', 'agent', 'depends_on', 'ensure', 'function',
      'id', 'inputs', 'intent', 'kind', 'on_fail', 'output_contract', 'retries',
    ].sort());
    assert.equal(exploreDesign.agent, 'claude');
    assert.equal(exploreDesign._extra.out, 'PhaseResult');
    assert.ok(Array.isArray(exploreDesign.ensure));
    assert.ok(Array.isArray(exploreDesign.depends_on));
    // C3: the v1 `do` instruction is surfaced as `intent` (backed by `do`), NOT
    // left in _extra — so editing it round-trips to `do`, never a stray `intent`.
    assert.equal(exploreDesign._intentKey, 'do');
    assert.ok(exploreDesign.intent.includes('Explore the codebase'));
    assert.equal(exploreDesign._extra.do, undefined, '`do` is surfaced, not duplicated in _extra');
    assert.equal(exploreDesign._extra.attempts, 2);
    assert.equal(exploreDesign.retries, undefined);
  });

  test('_extra carries v1 when, gate, and fanout fields', () => {
    const model = specToModel(parseBuild());
    const steps = flowSteps(model, 'build');

    // v1 condition survives in _extra (prd step).
    const prd = steps.find(s => s.id === 'prd');
    assert.equal(prd._extra.when, 'false');

    // gate routes survive in _extra (design_gate step).
    const designGate = steps.find(s => s.id === 'design_gate');
    assert.equal(designGate._extra.gate.on_approve, 'prd');
    assert.equal(designGate._extra.gate.on_revise, 'explore_design');
    assert.ok('on_kill' in designGate._extra.gate);
    assert.equal(designGate.function, undefined);

    // Native fanout fields survive in _extra (execute step).
    const execute = steps.find(s => s.id === 'execute');
    assert.equal(execute._extra.fanout.dispatch, 'consumer');
    assert.equal(execute._extra.fanout.over, '${decompose.output.tasks}');
    assert.equal(execute._extra.fanout.isolation, 'worktree');
    assert.equal(execute._extra.fanout.concurrency, 3);

    // The read-only review fanout is now flattened into the entry flow.
    const reviewLenses = flowSteps(model, 'build').find(s => s.id === 'review_lenses');
    assert.equal(reviewLenses._extra.fanout.isolation, 'none');
    assert.equal(reviewLenses._extra.fanout.over, '${review_triage.output.tasks}');
  });
});

// ---------------------------------------------------------------------------
// modelToSpecObject ∘ specToModel — shape-preserving
// ---------------------------------------------------------------------------

describe('modelToSpecObject ∘ specToModel — shape preserving', () => {
  test('round-trips build.stratum.yaml structure', () => {
    const parsed = parseBuild();
    const model = specToModel(parsed);
    const out = modelToSpecObject(model);

    // Same top-level keys (order-insensitive).
    assert.deepEqual(Object.keys(out.flows).sort(), Object.keys(parsed.flows).sort());
    assert.equal(out.version, parsed.version);

    // Review subflow and flattened entry-flow merge both survive.
    const outReviewCheck = out.flows.review_check.steps.find(s => s.id === 'review');
    const outBuildReview = out.flows.build.steps.find(s => s.id === 'review_merge');
    assert.ok(outReviewCheck);
    assert.ok(outBuildReview);

    // Gate routes + fanout source + isolation survive.
    const outDesignGate = out.flows.build.steps.find(s => s.id === 'design_gate');
    assert.equal(outDesignGate.gate.on_approve, 'prd');
    const outExecute = out.flows.build.steps.find(s => s.id === 'execute');
    assert.equal(outExecute.fanout.over, '${decompose.output.tasks}');
    assert.equal(outExecute.fanout.isolation, 'worktree');
    const outLenses = out.flows.build.steps.find(s => s.id === 'review_lenses');
    assert.equal(outLenses.fanout.isolation, 'none');

    // Step counts match per flow.
    for (const name of Object.keys(parsed.flows).filter(name => Array.isArray(parsed.flows[name]?.steps))) {
      assert.equal(
        out.flows[name].steps.length,
        parsed.flows[name].steps.length,
        `step count for flow ${name}`,
      );
    }
  });

  test('round-trips the new (workflow.steps) spec', () => {
    const parsed = parseNew();
    const out = modelToSpecObject(specToModel(parsed));
    // `new` is single-flow; its steps round-trip.
    const outSteps = out.flows ? out.flows.new.steps : out.workflow.steps;
    const origSteps = parsed.workflow?.steps || parsed.flows.new.steps;
    assert.equal(outSteps.length, origSteps.length);
    assert.deepEqual(outSteps.map(s => s.id), origSteps.map(s => s.id));
  });
});

// ---------------------------------------------------------------------------
// listEditableFlows
// ---------------------------------------------------------------------------

describe('listEditableFlows', () => {
  test('returns flow names with a non-empty steps[]', () => {
    const flows = listEditableFlows(parseBuild());
    assert.ok(flows.includes('build'));
    assert.ok(flows.includes('review_check'));
    assert.ok(flows.includes('coverage_check'));
    assert.ok(!flows.includes('entry'));
  });

  test('returns the synthetic flow for workflow.steps specs', () => {
    const flows = listEditableFlows(parseNew());
    assert.deepEqual(flows, ['new']);
  });
});

// ---------------------------------------------------------------------------
// validateFlow — table-driven
// ---------------------------------------------------------------------------

// Build a minimal single-flow parsed doc for targeted validation cases.
function specWithSteps(steps, contracts = { Foo: {} }) {
  return {
    version: '0.3',
    contracts,
    flows: {
      f: { input: {}, output: 'Foo', steps },
    },
  };
}

describe('validateFlow — table-driven', () => {
  test('passes a valid flow', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x', output_contract: 'Foo' },
      { id: 'b', agent: 'claude', intent: 'y', output_contract: 'TaskGraph', depends_on: ['a'] },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.deepEqual(errors, [], `expected no errors, got ${JSON.stringify(errors)}`);
  });

  test('flags a duplicate step id (top-level AND per-step for the badge)', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'a', agent: 'claude', intent: 'y' },
    ]));
    const { errors, warningsByStepId } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /duplicate/i.test(e) && /\ba\b/.test(e)));
    assert.ok(
      (warningsByStepId.a || []).some(e => /duplicate/i.test(e)),
      'duplicate id must also surface per-step so the inspector/canvas can badge it',
    );
  });

  test('flags a dangling depends_on ref', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x', depends_on: ['ghost'] },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /"a"/.test(e) && /waits for "ghost"/.test(e)));
  });

  test('flags a dangling on_fail ref', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x', on_fail: 'ghost' },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /ghost/.test(e) && /on_fail/.test(e)));
  });

  test('flags a dangling on_approve ref', () => {
    const model = specToModel(specWithSteps([
      { id: 'g', function: 'gate', on_approve: 'ghost' },
      { id: 'a', agent: 'claude', intent: 'x' },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /ghost/.test(e) && /on_approve/.test(e)));
  });

  test('flags a dangling on_revise ref', () => {
    const model = specToModel(specWithSteps([
      { id: 'g', function: 'gate', on_revise: 'ghost' },
      { id: 'a', agent: 'claude', intent: 'x' },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /ghost/.test(e) && /on_revise/.test(e)));
  });

  test('flags a dangling on_kill ref', () => {
    const model = specToModel(specWithSteps([
      { id: 'g', function: 'gate', on_kill: 'ghost' },
      { id: 'a', agent: 'claude', intent: 'x' },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /ghost/.test(e) && /on_kill/.test(e)));
  });

  test('flags an unknown output_contract (TaskGraph and none are allowed)', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x', output_contract: 'Nonexistent' },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /Nonexistent/.test(e) && /contract/i.test(e)));
  });

  test('allows TaskGraph and none as output_contract', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x', output_contract: 'TaskGraph' },
      { id: 'b', agent: 'claude', intent: 'y', output_contract: 'none' },
      { id: 'c', agent: 'claude', intent: 'z', output_contract: 'Foo' },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.ok(!errors.some(e => /contract/i.test(e)), `unexpected contract error: ${JSON.stringify(errors)}`);
  });

  test('flags a depends_on cycle', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x', depends_on: ['b'] },
      { id: 'b', agent: 'claude', intent: 'y', depends_on: ['a'] },
    ]));
    const { errors, warningsByStepId } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /circle/i.test(e)));
    assert.deepEqual(Object.keys(warningsByStepId).sort(), ['a', 'b']);
  });

  test('A05-N6: names the steps on the circle and only those', () => {
    const step = (id, ...after) => ({ id, do: 'x', after });
    const flow = (...steps) => specToModel({ version: 1, contracts: {}, flows: { entry: 'f', f: { steps } } });
    const { errors } = validateFlow(flow(step('start'), step('a', 'start', 'c'), step('b', 'a'), step('c', 'b'), step('end', 'c')), 'f');
    assert.equal(errors.length, 1);
    for (const id of ['a', 'b', 'c']) assert.match(errors[0], new RegExp(`"${id}"`));
    assert.doesNotMatch(errors[0], /"start"|"end"/);
    assert.match(validateFlow(flow(step('a', 'a')), 'f').errors[0], /"a".*waits for itself/);
  });

  test('A05-N5: a step that starts no agent is called by its kind', () => {
    const steps = [{ id: 's', set: { a: '1' } }, { id: 'g', gate: { on_approve: null, on_revise: null, on_kill: null } },
      { id: 'c', evaluate: { command: 'true', timeout_ms: 1 } }, { id: 'r', run: 'other' }, { id: 'd', do: 'x' }];
    const model = specToModel({ version: 1, contracts: {}, flows: { entry: 'f', f: { steps } } });
    assert.deepEqual(flowSteps(model, 'f').map(stepKindWords), ['set values', 'gate', 'command', 'runs the flow other', null]);
  });

  test('real build flow validates clean', () => {
    const model = specToModel(parseBuild());
    const { errors } = validateFlow(model, 'build');
    assert.deepEqual(errors, [], `build flow should be valid: ${JSON.stringify(errors)}`);
  });
});

// ---------------------------------------------------------------------------
// renameStep — rewrites ALL ref fields
// ---------------------------------------------------------------------------

describe('renameStep', () => {
  test('rewrites every reference field across the flow', () => {
    const model = specToModel(specWithSteps([
      { id: 'old', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y', depends_on: ['old'], on_fail: 'old' },
      { id: 'g', function: 'gate', on_approve: 'old', on_revise: 'old', on_kill: 'old' },
      { id: 'p', fanout: { over: '${old.output.tasks}', dispatch: 'consumer', steps: [] } },
    ]));
    renameStep(model, 'f', 'old', 'renamed');
    const steps = flowSteps(model, 'f');

    assert.ok(steps.find(s => s.id === 'renamed'), 'step itself renamed');
    assert.ok(!steps.find(s => s.id === 'old'), 'no step with old id remains');

    const b = steps.find(s => s.id === 'b');
    assert.deepEqual(b.depends_on, ['renamed']);
    assert.equal(b.on_fail, 'renamed');

    const g = steps.find(s => s.id === 'g');
    assert.equal(g._extra.on_approve, 'renamed');
    assert.equal(g._extra.on_revise, 'renamed');
    assert.equal(g._extra.on_kill, 'renamed');

    const p = steps.find(s => s.id === 'p');
    assert.equal(p._extra.fanout.over, '${renamed.output.tasks}');

    // The rename is flow-scoped: validation stays clean.
    const { errors } = validateFlow(model, 'f');
    assert.deepEqual(errors, [], `rename should keep flow valid: ${JSON.stringify(errors)}`);
  });
});

// ---------------------------------------------------------------------------
// canDeleteStep / deleteStep — blocked when referenced
// ---------------------------------------------------------------------------

describe('deleteStep — blocked when referenced', () => {
  test('canDeleteStep is false when another step references it', () => {
    const model = specToModel(specWithSteps([
      { id: 'target', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y', depends_on: ['target'] },
    ]));
    const res = canDeleteStep(model, 'f', 'target');
    assert.equal(res.ok, false);
    assert.ok(/target/.test(res.reason));
  });

  test('deleteStep throws (or errors) when blocked', () => {
    const model = specToModel(specWithSteps([
      { id: 'target', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y', on_approve: 'target', function: 'gate' },
    ]));
    assert.throws(() => deleteStep(model, 'f', 'target'), /target|referenc/i);
    // Step still present after a blocked delete.
    assert.ok(flowSteps(model, 'f').find(s => s.id === 'target'));
  });

  test('deleteStep removes an unreferenced step', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'leaf', agent: 'claude', intent: 'y', depends_on: ['a'] },
    ]));
    assert.equal(canDeleteStep(model, 'f', 'leaf').ok, true);
    deleteStep(model, 'f', 'leaf');
    assert.ok(!flowSteps(model, 'f').find(s => s.id === 'leaf'));
    assert.ok(flowSteps(model, 'f').find(s => s.id === 'a'));
  });
});

// ---------------------------------------------------------------------------
// inputs JSONPath step references (finding 1) — $.steps.<id>... in inputs
// ---------------------------------------------------------------------------

describe('inputs $.steps.<id> references', () => {
  test('validateFlow flags a dangling inputs ref but ignores $.input refs', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x', inputs: { fromInput: '$.input.task', fromGhost: '$.steps.ghost.output' } },
    ]));
    const { errors } = validateFlow(model, 'f');
    assert.ok(errors.some(e => /ghost/.test(e) && /inputs/.test(e)), `expected dangling inputs ref: ${JSON.stringify(errors)}`);
    assert.ok(!errors.some(e => /\$\.input\b/.test(e)), 'must not flag a $.input flow-input ref');
  });

  test('renameStep rewrites an inputs $.steps path (and only the whole id)', () => {
    const model = specToModel(specWithSteps([
      { id: 'foo', agent: 'claude', intent: 'x' },
      { id: 'foo-bar', agent: 'claude', intent: 'y' },
      { id: 'b', agent: 'claude', intent: 'z', inputs: {
        a: '$.steps.foo.output.x',
        b: '$.steps.foo-bar.output.y',
        c: '$.input.keep',
      } },
    ]));
    renameStep(model, 'f', 'foo', 'renamed');
    const b = flowSteps(model, 'f').find(s => s.id === 'b');
    assert.equal(b.inputs.a, '$.steps.renamed.output.x', 'foo rewritten');
    assert.equal(b.inputs.b, '$.steps.foo-bar.output.y', 'foo-bar NOT corrupted by foo rename');
    assert.equal(b.inputs.c, '$.input.keep', 'flow-input untouched');
    assert.deepEqual(validateFlow(model, 'f').errors, [], 'flow stays valid after rename');
  });

  test('canDeleteStep is blocked when referenced via inputs', () => {
    const model = specToModel(specWithSteps([
      { id: 'producer', agent: 'claude', intent: 'x' },
      { id: 'consumer', agent: 'claude', intent: 'y', inputs: { data: '$.steps.producer.output' } },
    ]));
    const res = canDeleteStep(model, 'f', 'producer');
    assert.equal(res.ok, false);
    assert.ok(/producer/.test(res.reason) && /inputs/.test(res.reason));
  });
});

// ===========================================================================
// GROUP A — dependency wiring helpers (COMP-PIPE-EDIT-3)
// ===========================================================================

describe('addDependency / removeDependency', () => {
  test('addDependency adds depId to a step depends_on', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y' },
    ]));
    assert.equal(addDependency(model, 'f', 'b', 'a'), true);
    assert.deepEqual(flowSteps(model, 'f').find(s => s.id === 'b').depends_on, ['a']);
  });

  test('addDependency is a no-op when the edge already exists', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y', depends_on: ['a'] },
    ]));
    assert.equal(addDependency(model, 'f', 'b', 'a'), false);
    assert.deepEqual(flowSteps(model, 'f').find(s => s.id === 'b').depends_on, ['a'], 'no duplicate');
  });

  test('addDependency rejects a self-edge (returns false, unchanged)', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
    ]));
    assert.equal(addDependency(model, 'f', 'a', 'a'), false);
    assert.deepEqual(flowSteps(model, 'f').find(s => s.id === 'a').depends_on, []);
  });

  test('removeDependency removes the edge', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y', depends_on: ['a'] },
    ]));
    assert.equal(removeDependency(model, 'f', 'b', 'a'), true);
    assert.deepEqual(flowSteps(model, 'f').find(s => s.id === 'b').depends_on, []);
  });

  test('removeDependency is a no-op when the edge is absent', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y' },
    ]));
    assert.equal(removeDependency(model, 'f', 'b', 'a'), false);
  });

  test('addDependency rejects a dangling edge (depId not a real step)', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
    ]));
    assert.equal(addDependency(model, 'f', 'a', 'ghost'), false);
    assert.deepEqual(flowSteps(model, 'f').find(s => s.id === 'a').depends_on, [], 'no dangling dep added');
  });
});

describe('wouldCreateCycle — pure DFS', () => {
  test('direct cycle: b depends_on a, adding a depends_on b closes it', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y', depends_on: ['a'] },
    ]));
    // Add edge a depends_on b → a→b→a cycle.
    assert.equal(wouldCreateCycle(model, 'f', 'a', 'b'), true);
  });

  test('transitive cycle: c->b->a, adding a depends_on c closes it', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y', depends_on: ['a'] },
      { id: 'c', agent: 'claude', intent: 'z', depends_on: ['b'] },
    ]));
    // a depends_on c → a→c→b→a cycle.
    assert.equal(wouldCreateCycle(model, 'f', 'a', 'c'), true);
  });

  test('no cycle: independent steps', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y' },
      { id: 'c', agent: 'claude', intent: 'z', depends_on: ['a'] },
    ]));
    assert.equal(wouldCreateCycle(model, 'f', 'b', 'a'), false);
  });

  test('self-edge counts as a cycle', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
    ]));
    assert.equal(wouldCreateCycle(model, 'f', 'a', 'a'), true);
  });

  test('addDependency does not itself enforce the cycle guard (caller responsibility) — wouldCreateCycle gates it', () => {
    const model = specToModel(specWithSteps([
      { id: 'a', agent: 'claude', intent: 'x' },
      { id: 'b', agent: 'claude', intent: 'y', depends_on: ['a'] },
    ]));
    // The store wraps: only add if !wouldCreateCycle.
    if (!wouldCreateCycle(model, 'f', 'a', 'b')) addDependency(model, 'f', 'a', 'b');
    assert.deepEqual(flowSteps(model, 'f').find(s => s.id === 'a').depends_on, [], 'cycle-forming edge not added');
  });
});

// ===========================================================================
// GROUP B — contract editing (COMP-PIPE-EDIT-4)
// ===========================================================================

// A synthetic spec exercising ALL THREE contract-reference sites:
//   step.output_contract, flows.<name>.output, functions.<name>.output.
function specWithContracts() {
  return {
    version: '0.3',
    contracts: {
      Foo: { a: { type: 'string' }, b: { type: 'number', optional: true } },
      Bar: { x: { type: 'boolean' } },
      Baz: { y: { type: 'array' } },
      TaskGraph: { tasks: { type: 'array' } },
    },
    functions: {
      gen: { output: 'Bar' },
    },
    flows: {
      main: {
        output: 'Foo',
        steps: [
          { id: 's1', agent: 'claude', intent: 'x', output_contract: 'Foo' },
          { id: 's2', agent: 'claude', intent: 'y', output_contract: 'Baz', depends_on: ['s1'] },
        ],
      },
    },
  };
}

describe('specToModel — deep-copies contracts (no nested leak)', () => {
  test('editing a nested field on the model does not mutate the parsed source', () => {
    const parsed = specWithContracts();
    const model = specToModel(parsed);
    // Mutate a nested field on the model's copy.
    model.contracts.Foo.a.type = 'MUTATED';
    model.contracts.Foo.newField = { type: 'string' };
    assert.equal(parsed.contracts.Foo.a.type, 'string', 'nested field on source unchanged');
    assert.ok(!('newField' in parsed.contracts.Foo), 'added field did not leak to source');
  });
});

describe('addContract', () => {
  test('adds an empty contract', () => {
    const model = specToModel(specWithContracts());
    addContract(model, 'Quux');
    assert.deepEqual(model.contracts.Quux, {});
  });

  test('rejects a duplicate name', () => {
    const model = specToModel(specWithContracts());
    assert.throws(() => addContract(model, 'Foo'), /exist|duplicate/i);
  });

  test('rejects the reserved name TaskGraph', () => {
    const model = specToModel({ version: '0.3', contracts: {}, flows: { f: { steps: [] } } });
    assert.throws(() => addContract(model, 'TaskGraph'), /TaskGraph|reserved/i);
  });
});

describe('renameContract — rewrites ALL THREE ref sites', () => {
  test('rewrites step.output_contract, flows.*.output, functions.*.output', () => {
    const model = specToModel(specWithContracts());
    renameContract(model, 'Foo', 'FooRenamed');

    // Key renamed.
    assert.ok(model.contracts.FooRenamed, 'new key present');
    assert.ok(!('Foo' in model.contracts), 'old key gone');

    // Site 1: step.output_contract.
    const s1 = flowSteps(model, 'main').find(s => s.id === 's1');
    assert.equal(s1.output_contract, 'FooRenamed', 'step output_contract rewritten');

    // Site 2: flows.<name>.output (in _doc).
    assert.equal(model._doc.flows.main.output, 'FooRenamed', 'flows.*.output rewritten');
  });

  test('rewrites a contract referenced ONLY by functions.*.output', () => {
    const model = specToModel(specWithContracts());
    // Bar is referenced only by functions.gen.output (no step uses it).
    renameContract(model, 'Bar', 'BarRenamed');
    assert.equal(model._doc.functions.gen.output, 'BarRenamed', 'functions.*.output rewritten');
    assert.ok(model.contracts.BarRenamed);
    assert.ok(!('Bar' in model.contracts));
  });

  test('rejects renaming to an existing name', () => {
    const model = specToModel(specWithContracts());
    assert.throws(() => renameContract(model, 'Foo', 'Bar'), /exist/i);
  });

  test('rejects renaming to TaskGraph', () => {
    const model = specToModel(specWithContracts());
    assert.throws(() => renameContract(model, 'Foo', 'TaskGraph'), /TaskGraph|reserved/i);
  });
});

describe('deleteContract / canDeleteContract', () => {
  test('blocked when referenced by a step output_contract', () => {
    const model = specToModel(specWithContracts());
    const res = canDeleteContract(model, 'Foo');
    assert.equal(res.ok, false);
    assert.ok(/Foo/.test(res.reason));
  });

  test('blocked when referenced ONLY by a flows.*.output (not any step)', () => {
    // Build a spec where a contract is referenced solely by flows.<name>.output.
    const model = specToModel({
      version: '0.3',
      contracts: { OnlyFlowOut: { z: { type: 'string' } } },
      flows: { main: { output: 'OnlyFlowOut', steps: [{ id: 's', agent: 'claude', intent: 'x' }] } },
    });
    const res = canDeleteContract(model, 'OnlyFlowOut');
    assert.equal(res.ok, false, 'a flows.*.output ref must block delete even with no step ref');
  });

  test('blocked when referenced ONLY by a functions.*.output', () => {
    const model = specToModel({
      version: '0.3',
      contracts: { OnlyFnOut: { z: { type: 'string' } } },
      functions: { gen: { output: 'OnlyFnOut' } },
      flows: { main: { steps: [{ id: 's', agent: 'claude', intent: 'x' }] } },
    });
    const res = canDeleteContract(model, 'OnlyFnOut');
    assert.equal(res.ok, false, 'a functions.*.output ref must block delete');
  });

  test('deleteContract throws when blocked', () => {
    const model = specToModel(specWithContracts());
    assert.throws(() => deleteContract(model, 'Foo'), /Foo|referenc/i);
    assert.ok(model.contracts.Foo, 'contract still present after blocked delete');
  });

  test('deleteContract removes an unreferenced contract', () => {
    // Add an unreferenced contract, then delete it.
    const model = specToModel(specWithContracts());
    addContract(model, 'Lonely');
    assert.equal(canDeleteContract(model, 'Lonely').ok, true);
    deleteContract(model, 'Lonely');
    assert.ok(!('Lonely' in model.contracts));
  });
});

describe('setContractField / removeContractField / renameContractField', () => {
  test('setContractField adds/updates a field spec', () => {
    const model = specToModel(specWithContracts());
    setContractField(model, 'Foo', 'newField', { type: 'string', optional: true });
    assert.deepEqual(model.contracts.Foo.newField, { type: 'string', optional: true });
    // Update existing.
    setContractField(model, 'Foo', 'a', { type: 'number' });
    assert.deepEqual(model.contracts.Foo.a, { type: 'number' });
  });

  test('removeContractField drops a field', () => {
    const model = specToModel(specWithContracts());
    removeContractField(model, 'Foo', 'b');
    assert.ok(!('b' in model.contracts.Foo));
    assert.ok('a' in model.contracts.Foo, 'other fields intact');
  });

  test('renameContractField renames a field key preserving its spec', () => {
    const model = specToModel(specWithContracts());
    renameContractField(model, 'Foo', 'a', 'alpha');
    assert.ok(!('a' in model.contracts.Foo));
    assert.deepEqual(model.contracts.Foo.alpha, { type: 'string' });
  });
});

describe('serializeContracts — omits the reserved TaskGraph', () => {
  test('returns all user contracts but never TaskGraph', () => {
    const model = specToModel(specWithContracts());
    const out = serializeContracts(model);
    assert.ok(out.Foo);
    assert.ok(out.Bar);
    assert.ok(out.Baz);
    assert.ok(!('TaskGraph' in out), 'TaskGraph (built-in) is never re-emitted');
  });

  test('returns {} when the model has no contracts', () => {
    const model = specToModel({ version: '0.3', flows: { f: { steps: [] } } });
    assert.deepEqual(serializeContracts(model), {});
  });
});

describe('TaskGraph is fully locked (reserved built-in)', () => {
  function modelWithTaskGraph() {
    return specToModel({
      version: '0.3',
      contracts: { TaskGraph: { tasks: { type: 'array' } }, Foo: { x: { type: 'string' } } },
      flows: { f: { steps: [{ id: 'a', agent: 'claude', intent: 'x' }] } },
    });
  }
  test('cannot be renamed (as old or new name)', () => {
    assert.throws(() => renameContract(modelWithTaskGraph(), 'TaskGraph', 'X'), /reserved/i);
    assert.throws(() => renameContract(modelWithTaskGraph(), 'Foo', 'TaskGraph'), /reserved/i);
  });
  test('cannot be deleted', () => {
    const model = modelWithTaskGraph();
    assert.equal(canDeleteContract(model, 'TaskGraph').ok, false);
    assert.throws(() => deleteContract(model, 'TaskGraph'), /reserved/i);
  });
  test('cannot have its fields edited', () => {
    assert.throws(() => setContractField(modelWithTaskGraph(), 'TaskGraph', 'y', { type: 'string' }), /reserved/i);
    assert.throws(() => removeContractField(modelWithTaskGraph(), 'TaskGraph', 'tasks'), /reserved/i);
    assert.throws(() => renameContractField(modelWithTaskGraph(), 'TaskGraph', 'tasks', 'jobs'), /reserved/i);
  });
});
