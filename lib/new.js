/**
 * Product kickoff runner for `compose new` using the Stratum TS ready loop.
 */

import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join, basename } from 'node:path';
import YAML from 'yaml';

import { StratumMcpClient } from './stratum-mcp-client.js';
import { runAndNormalize } from './result-normalizer.js';
import { buildStepPrompt, buildGateContext } from './step-prompt.js';
import { closeAsAnswered, giveAnswer, waitForGateAnswer } from './gate-answer.js';
import { VisionWriter } from './vision-writer.js';
import { readFlowRound } from './flow-state.js';
import { validateStep } from './step-validator.js';
import { tsCompatibilityOf, quarantineMessage } from './pipeline-compat.js';
import {
  PROGRAM_GONE, assertGateReentryWithinCap, closeBrokenOffRun, closeQuestions, closeUnfinishedRuns, gonePastBuild, pollGateResolution,
  stopBeforeDispatch, toEngineUsage,
} from './build.js';
import { changeBuildRecord, claimBuildRecord, recordOfFeature } from './build-record.js';
import { confirmCancellation, createBuildCancel, flowTag, registerBuildCancel, unregisterBuildCancel } from './build-cancel.js';
import { announceStart, takePendingStop } from './build-preparation.js';
import { driverState, runFileName } from './build-stop.js';
import { appendBuildHistory, startThatDied, stepCountOf, stepOutcomeToStatus, stepsOfBuild } from './build-history.js';
import { lastVerified } from './build-facts.js';
import { deriveId } from './discover-workspaces.js';
import { probeWorkspace } from './server-probe.js';
import { keepRun } from './unfinished-runs.js';
import { KICKOFF, withBuildClaim } from './build-start-claim.js';
import { readDocumentOr } from './key-files.js';
import { telemetryField } from './runner-facts.js';
import { replaceFile } from './replace-file.js';

const KICKOFF_VALIDATION = new Map([
  ['research', {
    artifact: 'docs/discovery/research.md',
    criteria: [
      'Contains at least 2 existing tools or prior art entries',
      'Mentions architectural patterns or common approaches',
      'Lists risks or pitfalls',
    ],
  }],
  ['brainstorm', {
    artifact: 'docs/discovery/brainstorm.md',
    criteria: [
      'Contains at least 3 features with short codes',
      'Contains user stories in As a, I want, so that format',
      'Contains at least 2 architecture options with trade-offs',
    ],
  }],
  ['roadmap', {
    artifact: 'ROADMAP.md',
    criteria: [
      'Contains a markdown table with feature codes and status columns',
      'Features are organized into phases',
      'All features have PLANNED status',
    ],
  }],
]);

function outputContract(spec, stepId) {
  const step = spec.flows?.new?.steps?.find((candidate) => candidate.id === stepId);
  const fields = typeof step?.out === 'string' ? spec.contracts?.[step.out] : null;
  return fields && typeof fields === 'object' ? fields : {};
}

function waitingGate(audit) {
  return Object.entries(audit?.steps ?? {})
    .find(([, state]) => state?.status === 'waiting_gate');
}

function gateDispatch(spec, stepId) {
  const step = spec.flows?.new?.steps?.find((candidate) => candidate.id === stepId);
  if (!step?.gate) throw new Error(`Kickoff gate ${stepId} is missing from the local TS spec`);
  return { step_id: stepId, ...step.gate };
}

function kickoffUsageFields(usage) {
  const engineUsage = toEngineUsage(usage);
  if (!engineUsage) return {};

  // Installed Stratum surface 21 accepts only usage here. Re-enable usdSource/split
  // after the dependency ships surface 22 (STRAT-STEPDONE-PROVENANCE-1).
  return { usage: engineUsage };
}

const atWork = (record) => record?.status === 'running' && driverState(record) !== 'gone';

/**
 * The build record of this run: what Home, the pipeline page and Stop read. `show` says where the run is, `end` how it ended.
 * It takes the place of the latest as a feature build does it. A build that is still at work goes on in its own file.
 */
function kickoffRecord(dataDir, base, stepIds) {
  const own = () => claimBuildRecord(dataDir, base).record;
  const write = (fields) => changeBuildRecord(dataDir, base, (now) => ({ ...now, ...fields }));
  /** The steps so far. One that is up again was given back by the engine: it is not verified. */
  const done = (stepHistory, currentStepId) => {
    const before = own() ?? base;
    const steps = stepHistory.map(({ stepId, summary, outcome }) => ({ id: stepId, status: stepOutcomeToStatus(outcome), summary }));
    const refused = steps.length === (before.steps?.length ?? 0) || steps.at(-1).id === currentStepId;
    return { steps, lastVerified: lastVerified({ steps, lastVerified: before.lastVerified }, { refused }) };
  };
  return {
    show(currentStepId, stepHistory) {
      if (own()?.status !== 'running') return;
      write({
        currentStepId,
        stepNum: stepIds.indexOf(currentStepId) + 1, // its place: a step that is sent back runs again, and is no further step
        ...done(stepHistory, currentStepId),
      });
    },
    end(status, failureReason, stepHistory) {
      write({ status, preparing: undefined, pendingStopAt: undefined, completedAt: new Date().toISOString(), ...(failureReason ? { failureReason } : {}),
        ...(status === 'complete' ? done(stepHistory) : {}) });
    },
  };
}

/**
 * The line of this run among the past builds, written once, whoever ends it. Nobody adds up what a kickoff costs, so its cost is
 * null (unknown). `ended` is for a run, `died` for a start that never got one.
 */
function kickoffHistory(dataDir, base, task) {
  const { featureCode, mode, startRequest, startedAt } = base;
  let written = false;
  const write = (row) => { if (!written) { written = true; appendBuildHistory(dataDir, row); } };
  return {
    ended(status, failureReason, { stepHistory = [], current = null, itemId }) {
      const completedAt = new Date().toISOString();
      const steps = stepsOfBuild(stepHistory, null, status === 'failed' ? { failed: true, current, reason: failureReason } : {});
      write({
        featureCode, flowId: base.flowId, mode, workflow: 'new', status, ...(startRequest ? { startRequest } : {}), task, startedAt, completedAt,
        durationMs: Date.parse(completedAt) - Date.parse(startedAt), cost_usd: null, stepCount: stepCountOf(steps, null),
        failureReason: failureReason ?? null, itemId, steps,
      });
    },
    died(error, stopped) {
      write({ ...startThatDied({ featureCode, mode, workflow: 'new', task, startRequest, startedAt, error }),
        ...(stopped && { status: 'aborted', failureReason: 'Stopped before starting.' }) });
    },
  };
}

/** Run the product kickoff pipeline. `opts.startRequest`: the receipt of a start by the page. */
export async function runNew(intent, opts = {}) {
  const cwd = opts.cwd ?? process.cwd();
  const projectName = opts.projectName ?? basename(cwd);
  const requireProject = () => {
    if (!existsSync(join(cwd, '.compose', 'compose.json'))) {
      throw new Error(`No .compose/compose.json found at ${cwd}. Run 'compose init' first.`);
    }
  };
  // The page cannot initialize a folder. Even taking a claim would create .compose there.
  if (!opts.prepare) requireProject();
  // The project label can vary, but the kickoff documents share one folder.
  // Preserve the item claim too, so a feature build cannot take this Stop target.
  const start = async (publishStart) => {
    const setup = opts.prepare ? await opts.prepare() : { intent, skipResearch: opts.skipResearch };
    if (!setup) return { status: 'aborted' };
    if (opts.prepare) requireProject();
    return runKickoff(setup.intent, cwd, projectName, { ...opts, publishStart, skipResearch: setup.skipResearch }).catch(error => {
      if (error?.buildStopped) return { status: 'aborted' };
      throw error;
    });
  };
  const claimItem = () => withBuildClaim(cwd, projectName, 'new', start, opts.startRequest);
  return withBuildClaim(cwd, KICKOFF, 'new', claimItem, opts.startRequest);
}

async function runKickoff(intent, cwd, projectName, opts) {
  const task = intent;
  const designDocPath = join(cwd, 'docs', 'design.md');
  if (existsSync(designDocPath)) {
    console.log('Found design doc at docs/design.md — using as enriched intent');
    intent = `${intent}\n\n## Design Document\n${readDocumentOr(designDocPath, '(left out: it leads to a file that may hold keys)')}`;
  }

  const dataDir = join(cwd, '.compose', 'data');
  mkdirSync(join(cwd, 'docs', 'discovery'), { recursive: true });

  const specPath = join(cwd, 'pipelines', 'new.stratum.yaml');
  if (!existsSync(specPath)) {
    throw new Error(`Kickoff spec not found: ${specPath}. Run 'compose init' to get default pipelines.`);
  }

  // COMP-PIPELINE-QUARANTINE follow-up: `compose new` has its own runner and
  // calls stratum.plan directly, so it never passed through runBuild's
  // compatibility check. An existing workspace pinning an old new.stratum.yaml
  // (init never overwrites one) still got the opaque engine rejection this check
  // exists to replace.
  const specText = readFileSync(specPath, 'utf-8');
  const specCompat = tsCompatibilityOf(specText);
  if (!specCompat.compatible) {
    throw new Error(quarantineMessage(specPath, specCompat));
  }

  const spec = YAML.parse(specText);
  if (opts.skipResearch) {
    const research = spec.flows?.new?.steps?.find((step) => step.id === 'research');
    if (research) research.when = 'false';
    console.log('Skipping research step (per questionnaire).\n');
  }

  const validateConfigs = KICKOFF_VALIDATION;
  const cleanSpecYaml = YAML.stringify(spec, { lineWidth: 120 });

  const workspaceId = deriveId({ root: cwd }).id;
  const visionWriter = new VisionWriter(dataDir, { workspaceId });
  const stratum = opts.stratum ?? new StratumMcpClient();
  const buildCancel = createBuildCancel();
  const stepIds = (spec.flows?.new?.steps ?? []).map((step) => step.id);
  const earlier = recordOfFeature(dataDir, projectName);
  const base = {
    featureCode: projectName, pipeline: 'new', mode: 'new', specPath: 'pipelines/new.stratum.yaml',
    totalSteps: stepIds.length, status: 'running', startedAt: new Date().toISOString(), preparing: true, startupId: randomUUID(),
    lastVerified: null, ...(opts.startRequest ? { startRequest: opts.startRequest } : {}),
  };
  const notTaken = announceStart(dataDir, base, opts.publishStart);
  const record = kickoffRecord(dataDir, base, stepIds);
  const history = kickoffHistory(dataDir, base, task);
  const context = { cwd, featureCode: projectName, projectName, intent, stepHistory: [] };
  let current = null; // the last step that was started
  let refused = false; // a start that was not let in is no build
  let itemId = null;
  let flowId = null;
  let openGate = null;
  try {
    itemId = await visionWriter.ensureFeatureItem(projectName, projectName);
    if (!opts.stratum) await stratum.connect({ cwd });
    console.log(`Starting product kickoff for "${projectName}"...`);
    console.log(`Intent: ${intent}\n`);
    // An earlier New of this project that broke off (its server was closed) is still open in the engine: it is closed first.
    const again = earlier && earlier.status !== 'complete' && !atWork(earlier);
    const noteEarlier = again && earlier.flowId && earlier.status === 'running'
      && gonePastBuild(dataDir, earlier, { status: 'aborted', failureReason: PROGRAM_GONE });
    if (again) keepRun(dataDir, earlier, { stopped: false });
    refused = true;
    await closeUnfinishedRuns(stratum, dataDir, again ? { featureCode: projectName } : {});
    refused = false;
    if (noteEarlier) noteEarlier();
    if (claimBuildRecord(dataDir, base).record?.pendingStopAt) {
      history.died(null, true);
      record.end('aborted', 'abort');
      return { status: 'aborted' };
    }
    let response = await stratum.plan(
      cleanSpecYaml,
      'new',
      { projectName, intent },
      { workspaceRoot: cwd },
    );
    flowId = response.runId;
    registerBuildCancel(flowId, buildCancel);
    const ready = changeBuildRecord(dataDir, base, (now) => ({ ...now, flowId, workflowRevision: response.revisionDigest }));
    if (!ready) throw new Error('Kickoff changed during startup. No agent was started.');
    base.flowId = flowId;
    if (takePendingStop(dataDir, base)) await stopBeforeDispatch(stratum, dataDir, base, buildCancel);
    let killed = false;
    const gateVisits = new Map();
    await visionWriter.updateItemStatus(itemId, 'in_progress');

    while (!['completed', 'failed', 'budget_exhausted', 'cancelled'].includes(response.status)) {
      buildCancel.signal.throwIfAborted();
      if (response.status === 'ready') {
        const step = response.ready?.[0];
        if (!step) throw new Error('Stratum returned ready without a kickoff step');
        const dispatch = {
          ...step,
          step_id: step.id,
          flow_id: response.runId,
          intent: step.do,
          output_fields: outputContract(spec, step.id),
          has_out_contract: true,
        };
        console.log(`${step.id}...`);
        current = { stepId: step.id, agent: step.agent, startedAt: Date.now(), before: context.stepHistory.length };
        record.show(step.id, context.stepHistory);
        const run = { buildSignal: buildCancel.signal, flow: flowTag(flowId, step.id), flowId, buildCancel };
        await visionWriter.updateItemPhase(itemId, step.id);
        const prompt = buildStepPrompt(dispatch, context);
        const { result, usage, telemetry } = await runAndNormalize(null, prompt, dispatch, { ...run, stratum, cwd });

        const validation = validateConfigs.get(step.id);
        if (validation) {
          console.log(`  ✓ Validating ${step.id}...`);
          const checked = await validateStep({
            artifact: validation.artifact,
            criteria: validation.criteria,
            stepId: step.id,
            stratum,
            cwd,
            run,
          });
          if (!checked.valid) {
            console.log('  ✗ Validation failed:');
            for (const issue of checked.issues) console.log(`    - ${issue}`);
            const fixPrompt =
              `Read "${validation.artifact}" and fix these issues:\n` +
              checked.issues.map((issue) => `- ${issue}`).join('\n') +
              `\n\nUpdate the file in place. Do not skip any issue.\n\n` +
              `## Context\nWorking directory: ${cwd}\nProject: ${projectName}`;
            await runAndNormalize(null, fixPrompt, { ...dispatch, agent: 'claude' }, { ...run, stratum, cwd });
          }
        }

        if (result?.summary) console.log(`  ✓ ${result.summary}`);
        else console.log(`  ✓ ${step.id} complete`);
        context.stepHistory.push({ stepId: step.id, summary: result?.summary ?? 'Step complete' });
        response = await stratum.stepDone(
          response.runId,
          step.id,
          {
            output: result ?? { summary: 'Step complete' },
            ...kickoffUsageFields(usage),
            ...telemetryField(telemetry),
          },
          step.dispatchToken,
        );
        continue;
      }

      if (response.status === 'running') {
        const audit = await stratum.audit(response.runId);
        const waiting = waitingGate(audit);
        if (!waiting) throw new Error('Kickoff flow is running without ready work or a waiting gate');
        const [stepId, state] = waiting;
        const dispatch = gateDispatch(spec, stepId);
        current = { stepId, startedAt: Date.now(), before: context.stepHistory.length };
        console.log(`\nGate: ${stepId}`);
        const visit = (gateVisits.get(stepId) ?? 0) + 1;
        gateVisits.set(stepId, visit);
        assertGateReentryWithinCap(visit, stepId);

        const priorStepId = dispatch.on_revise;
        const priorValidation = validateConfigs.get(priorStepId);
        const artifact = priorValidation?.artifact ? join(cwd, priorValidation.artifact) : null;
        if (artifact && existsSync(artifact)) {
          const content = readDocumentOr(artifact, 'This file may hold keys, so it is not shown.');
          console.log(`\n--- ${priorValidation.artifact} ---`);
          const lines = content.split('\n');
          console.log(lines.length <= 80 ? content : `${lines.slice(0, 60).join('\n')}\n\n... (${lines.length - 60} more lines)`);
          console.log('--- end ---\n');
        }

        const gateId = await visionWriter.createGate(
          response.runId,
          stepId,
          itemId,
          {
            fromPhase: priorStepId ?? null,
            toPhase: dispatch.on_approve ?? null,
            artifact: artifact && existsSync(artifact) ? priorValidation.artifact : null,
            summary: context.stepHistory.at(-1)?.summary ?? null,
            policyMode: 'gate',
            round: Math.max(readFlowRound(response.runId), visit - 1), // each visit is an approval of its own
          },
        );
        openGate = gateId;
        record.show(stepId, context.stepHistory);
        const preamble = buildGateContext(dispatch, context, null);
        const askAgent = async (question, artifactPath) => {
          const fileRef = artifactPath
            ? `Read the file "${artifactPath}" and answer`
            : 'Look at the project files in the working directory and answer';
          return stratum.runAgentText(
            'claude',
            `${preamble}\n\n---\n\n${fileRef} this question concisely:\n\n${question}`,
            { cwd, cancellationId: randomUUID() },
          );
        };
        const askedAt = new Date().toISOString();
        console.log('Waiting for the answer to this approval.');
        const decision = await waitForGateAnswer(dispatch, {
          prompt: { ...(opts.gateOpts ?? {}), artifact: artifact ?? cwd, askAgent },
          writer: visionWriter, gateId, poll: pollGateResolution, signal: buildCancel.signal,
          fromPage: Boolean(opts.startRequest), pageAlive: () => probeWorkspace(undefined, workspaceId),
        });
        const counted = await giveAnswer(stratum, { flowId: response.runId, stepId, createdAt: askedAt }, { ...decision, gateToken: state.gateToken });
        response = counted.response;
        killed = counted.outcome === 'kill';
        if (decision.from !== 'page') await closeAsAnswered(visionWriter, { id: gateId }, { outcome: counted.outcome, comment: counted.rationale, resolvedBy: counted.resolvedBy });
        openGate = null;
        context.stepHistory.push({
          stepId,
          summary: `Gate ${counted.outcome}${counted.rationale ? `: ${counted.rationale}` : ''}`,
          outcome: counted.outcome,
        });
        continue;
      }

      throw new Error(`Unknown TS kickoff status: ${response.status}`);
    }

    if (response.status === 'cancelled') buildCancel.cancel('flow_cancelled');
    buildCancel.signal.throwIfAborted();
    const outcome = killed ? 'killed' : response.status === 'completed' ? 'complete' : 'failed';
    history.ended(outcome, response.failure?.reason, { stepHistory: context.stepHistory, current, itemId }); // first: a page that reads the end finds it there
    record.end(outcome, response.failure?.reason, context.stepHistory);
    if (response.status === 'completed') {
      console.log('\nProduct kickoff complete.');
      await visionWriter.updateItemStatus(itemId, 'complete', { endOf: projectName });
      console.log('\nNext steps:');
      console.log('  compose pipeline show          # review the build pipeline');
      console.log('  compose build <FEATURE-CODE>   # build the first feature');
    } else {
      await visionWriter.updateItemStatus(itemId, killed ? 'planned' : 'blocked', { endOf: projectName }); // turned down: the run ended, not the product
    }

    try {
      const audit = await stratum.audit(flowId);
      const audits = join(dataDir, 'kickoff-audits');
      mkdirSync(audits, { recursive: true });
      const text = JSON.stringify(audit, null, 2);
      replaceFile(join(audits, runFileName({ flowId }) + '.json'), text, { flush: true, mode: 0o600 });
      replaceFile(join(cwd, 'docs', 'discovery', 'kickoff-audit.json'), text, { flush: true });
      console.log('Audit trace written to docs/discovery/kickoff-audit.json');
    } catch (err) {
      console.warn(`Warning: could not write audit trace: ${err.message}`);
    }
    return killed ? { ...response, status: 'killed' } : response; // the engine says "failed" of a run somebody turned down
  } catch (error) {
    if (!flowId) {
      const pendingStop = Boolean(notTaken()?.pendingStopAt);
      if (pendingStop || !refused) history.died(error, pendingStop);
      if (pendingStop) return { status: 'aborted' };
      throw error;
    }
    const stopped = await confirmCancellation(error, { stratum, flowId, buildCancel });
    history.ended(stopped ? 'aborted' : 'failed', stopped ? buildCancel.reason : error.message, { stepHistory: context.stepHistory, current, itemId });
    record.end(stopped ? 'aborted' : 'failed', stopped ? buildCancel.reason : error.message);
    if (openGate) await closeQuestions(visionWriter, flowId, stopped ? 'stopped' : 'ended');
    if (!stopped) {
      try { await visionWriter.updateItemStatus(itemId, 'blocked', { endOf: projectName }); } catch (failure) {
        console.warn(`Warning: the project item still says "in progress": ${failure.message}`);
      }
      // The next New closes it anyway and starts over.
      await closeBrokenOffRun(stratum, dataDir, { featureCode: projectName, flowId }, { goesOn: false });
      throw error;
    }
    console.log('\nProduct kickoff stopped.');
    return { status: 'aborted', runId: flowId };
  } finally {
    unregisterBuildCancel(flowId);
    await stratum.close();
  }
}
