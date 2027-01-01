#!/usr/bin/env node
/**
 * Compose MCP Server — stdio transport
 *
 * Exposes Compose tracker state as MCP tools for Claude Code agents running
 * inside this project. Claude Code launches this process on-demand and
 * communicates via stdin/stdout JSON-RPC. No port, no supervisor entry.
 *
 * Register in .mcp.json:
 *   { "mcpServers": { "compose": { "command": "node", "args": ["server/compose-mcp.js"] } } }
 *
 * Tools: 62, defined in server/mcp-tool-defs.js (the single source; the
 * dispatch switch below must match it). tools/list is trimmed twice:
 *   1. tool surface (COMPOSE-UX-SIMPLIFY-2, server/mcp-tool-policy.js):
 *      core (default, 46 tools: hides the 16 judgment/backfill/xref/resume
 *      tools nobody calls), lean (12 builder tools + 3 setup), full (all 62).
 *      Pick with COMPOSE_TOOL_SURFACE or capabilities.toolSurface.
 *   2. profile x phase (COMP-MCP-ENFORCE-1) when phaseScopedTools is on.
 *      roadmap_apply, work_prepare and work_submit always require an orchestrator profile.
 * Menu filtering alone grants no authority. The call handler checks policy.
 *
 * Token budget: the 2026-02-24 baseline (5 tools, ~519 tokens, soft cap 2,000,
 * docs/features/mcp-connector/design.md Decision 6) is long exceeded; the
 * surfaces above are the current lever, not a per-tool cap.
 */

import { COMPOSE_VERSION } from '../lib/compose-version.js';
import { isModuleError, watchReplaced } from '../lib/release-identity.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { existsSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import {
  toolGetVisionItems,
  toolGetRoadmap,
  toolGetItemDetail,
  toolGetPhasesSummary,
  toolGetBlockedItems,
  toolGetCurrentSession,
  toolGetFeatureLifecycle,
  toolKillFeature,
  toolCompleteFeature,
  toolBackfillCompletion,
  toolAssessFeatureArtifacts,
  toolScaffoldFeature,
  toolApproveGate,
  toolGetPendingGates,
  toolBindSession,
  toolLiveStateGet,
  toolLiveOrderAdd,
  toolLiveOrderSupersede,
  toolLiveStateConfigure,
  toolRecordEvidence,
  toolIterationStart,
  toolIterationReport,
  toolIterationAbort,
  toolAddRoadmapEntry,
  toolSetFeatureStatus,
  toolRoadmapDiff,
  toolLinkArtifact,
  toolLinkFeatures,
  toolGetFeatureArtifacts,
  toolGetFeatureLinks,
  toolProposeFollowup,
  toolAddChangelogEntry,
  toolGetChangelogEntries,
  toolWriteJournalEntry,
  toolGetJournalEntries,
  toolRecordCompletion,
  toolGetCompletions,
  toolValidateFeature,
  toolValidateProject,
  toolRoadmapGraph,
  toolRoadmapMap,
  toolRoadmapGraphCheck,
  toolRoadmapXrefPush,
  toolSetWorkspace,
  toolGetWorkspace,
  toolWriteCheckpoint,
  toolComposeResume,
  toolJudgmentPositionCreate,
  toolJudgmentPositionAmend,
  toolJudgmentJointAdd,
  toolJudgmentTransition,
  toolJudgmentLedgerAppend,
  toolJudgmentPersonWrite,
  toolJudgmentSituationWrite,
  toolJudgmentGoalWrite,
  toolGetJudgmentState,
  toolGetJudgmentTrace,
  _getBinding,
  assertToolPhaseAllowed,
  _getSessionProfile,
  resolveBoundPhase,
  preloadEagerModules,
  EAGER_PRELOAD_MODULES,
} from './compose-mcp-tools.js';
import { isToolAllowed, isToolListed, resolveToolSurface, WORK_MANAGEMENT } from './mcp-tool-policy.js';
import { prepareProject, withProjectContext, getTargetRoot, getStartupRoot, loadProjectConfig } from './project-root.js';
import { readLessonEvidence } from '../lib/lesson-evidence.js';
import { workService } from '../lib/work-service.js';
import { resolveWorkspace } from '../lib/resolve-workspace.js';

// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------

import { TOOLS } from './mcp-tool-defs.js';

// ---------------------------------------------------------------------------
// MCP Server setup
// ---------------------------------------------------------------------------

const server = new Server(
  { name: 'compose', version: COMPOSE_VERSION },
  { capabilities: { tools: {} } }
);

// COMP-COVERAGE-GATE: `effect`/`writes` are LOCAL declarations consumed by
// lib/tool-inventory.js — they are not part of the MCP tool schema and must not
// reach the wire. Strip them at this one boundary rather than keeping a parallel
// wire-shaped copy of the array, which would be the drift this feature exists
// to stop.
const WIRE_TOOL = ({ name, description, inputSchema }) => ({ name, description, inputSchema });
const toWire = (tools) => tools.map(WIRE_TOOL);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  // COMP-MCP-ENFORCE-1: best-effort surface filter by the session's profile×phase.
  // The hard guarantee is the CallTool gate below; ListTools just hides what the
  // current context can't use (no tools/list_changed dependency).
  const config = loadProjectConfig();
  // COMPOSE-UX-SIMPLIFY-2: the tool surface (core|lean|full) trims the menu
  // first; the profile×phase filter below then applies as before.
  const surface = resolveToolSurface(process.env.COMPOSE_TOOL_SURFACE, config?.capabilities?.toolSurface);
  const listed = TOOLS.filter((t) => isToolListed(t.name, surface));
  const enabled = config?.capabilities?.phaseScopedTools === true;
  const profile = _getSessionProfile();
  if (profile === 'orchestrator') return { tools: toWire(listed) };
  const phase = enabled ? resolveBoundPhase() : null;
  // target match is unknowable at list time → list a tool if its profile base
  // (ignoring the feature-scoped re-permit) would ever permit it in this phase.
  const tools = listed.filter((t) =>
    (!enabled && !WORK_MANAGEMENT.has(t.name)) ||
    isToolAllowed({ tool: t.name, profile, phase, targetMatchesBoundFeature: true }).allowed);
  return { tools: toWire(tools) };
});

// Tools load parts of Compose late. After an update those may no longer fit what is already in memory. Another program on disk:
// nothing runs. A checkout of the same version at another commit: the call runs, and its answer carries a note.
const replacedBelow = watchReplaced();
function updatedText({ from, to }) {
  const name = (it) => (from.version === to.version && it.commit ? `${it.version} (${it.commit.slice(0, 7)})` : it.version);
  const what = name(from) === name(to) ? `at ${name(to)}` : `from ${name(from)} to ${name(to)}`;
  return `Compose was updated ${what} while this connection was open. Reconnect the Compose MCP server ` +
    '(restart your agent session or reconnect the server) and call again.';
}
const updatedAnswer = (replaced) => ({ content: [{ type: 'text', text: updatedText(replaced) }], isError: true });
// Its own content entry: callers parse the tool's text, often as JSON.
function withMovedNote(answer, { from, to }) {
  const text = `Note: the Compose code under this connection changed (commit ${from.commit.slice(0, 7)} to ${to.commit.slice(0, 7)}). ` +
    'Tools may misbehave. If they do, reconnect the Compose MCP server (restart your agent session or reconnect the server).';
  return { ...answer, content: [...answer.content, { type: 'text', text }] };
}

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const before = replacedBelow();
  if (before?.kind === 'other') return updatedAnswer(before);

  let answer;
  try {
    answer = await runTool(request);
  } catch (err) {
    // runTool lets only a module error out, and only after a change on disk.
    const replaced = replacedBelow();
    if (replaced) return updatedAnswer(replaced);
    throw err;
  }
  // Asked again: the checkout can move while the tool runs.
  const after = replacedBelow();
  return after?.kind === 'moved' ? withMovedNote(answer, after) : answer;
});

async function runTool(request) {
  const { name, arguments: args = {} } = request.params;

  const WORKSPACE_EXEMPT = new Set(['set_workspace', 'get_workspace']);

  try {
    // set_workspace changes the session default. Every other operation pins its
    // resolved root before awaiting, so a concurrent rebind cannot retarget it.
    let binding = null;
    if (!WORKSPACE_EXEMPT.has(name)) {
      const ws = resolveWorkspace({ workspaceId: _getBinding(), cwd: getTargetRoot() });
      // A folder named by COMPOSE_TARGET alone may be no project: a read must not start one there.
      binding = { ...prepareProject(ws.root, { create: existsSync(join(ws.root, '.compose')) }), workspaceId: ws.id };
    }
    const dispatch = async () => {
      assertToolPhaseAllowed(name, args);
      let result;
      switch (name) {
        case 'get_vision_items':    result = toolGetVisionItems(args); break;
        case 'get_item_detail':     result = toolGetItemDetail(args); break;
        case 'get_phase_summary':   result = toolGetPhasesSummary(args); break;
        case 'get_blocked_items':   result = toolGetBlockedItems(); break;
        case 'get_current_session': result = await toolGetCurrentSession(args); break;
        case 'bind_session':             result = await toolBindSession(args); break;
        case 'live_state_get':           result = toolLiveStateGet(args); break;
        case 'live_order_add':           result = toolLiveOrderAdd(args); break;
        case 'live_order_supersede':     result = toolLiveOrderSupersede(args); break;
        case 'live_state_configure':     result = toolLiveStateConfigure(args); break;
        case 'record_evidence':          result = await toolRecordEvidence(args); break;
        case 'set_workspace':            result = toolSetWorkspace(args); break;
        case 'get_workspace':            result = toolGetWorkspace(); break;
        case 'get_feature_lifecycle':    result = toolGetFeatureLifecycle(args); break;
        case 'kill_feature':             result = await toolKillFeature(args); break;
        case 'complete_feature':         result = await toolCompleteFeature(args); break;
        case 'backfill_completion':       result = await toolBackfillCompletion(args); break;
        case 'start_iteration_loop':     result = await toolIterationStart(args); break;
        case 'report_iteration_result':  result = await toolIterationReport(args); break;
        case 'abort_iteration_loop':     result = await toolIterationAbort(args); break;
        case 'assess_feature_artifacts': result = toolAssessFeatureArtifacts(args); break;
        case 'scaffold_feature':         result = toolScaffoldFeature(args); break;
        case 'approve_gate':             result = await toolApproveGate(args); break;
        case 'get_pending_gates':        result = toolGetPendingGates(args); break;
        case 'review_idea': {
          const root = getTargetRoot();
          if (root !== getStartupRoot()) throw Error('Open the project as the monitored workspace before reviewing ideas');
          const { ideaboxContext } = await import('../lib/fluid/ideabox-ops.js');
          const { reviewIdea } = await import('../lib/fluid/idea-review.js');
          result = await reviewIdea(await ideaboxContext(root, { origin: 'mcp:compose' }), args);
          break;
        }
        case 'capture_idea': {
          const root = getTargetRoot();
          if (root !== getStartupRoot()) throw Error('Open the project as the monitored workspace before capturing ideas');
          const { ideaboxContext } = await import('../lib/fluid/ideabox-ops.js');
          const { submitIdea } = await import('../lib/fluid/idea-submission.js');
          result = await submitIdea(await ideaboxContext(root, { origin: 'mcp:compose' }), args);
          break;
        }
        case 'work_prepare':             result = await workService(getTargetRoot(), 'prepare', args); break;
        case 'work_submit':
          if (getTargetRoot() !== getStartupRoot()) throw Error('Open the project as the monitored workspace before submitting')
          result = await workService(getTargetRoot(), 'submit', args)
          break;
        case 'get_lesson_history':      result = await readLessonEvidence(getTargetRoot(), args); break;
        case 'work_status':              result = await workService(getTargetRoot(), 'status', args); break;
        case 'add_roadmap_entry':        result = await toolAddRoadmapEntry(args); break;
        case 'set_feature_status':       result = await toolSetFeatureStatus(args); break;
        case 'roadmap_diff':             result = await toolRoadmapDiff(args); break;
        case 'get_roadmap':              result = toolGetRoadmap(args); break;
        case 'link_artifact':            result = await toolLinkArtifact(args); break;
        case 'link_features':            result = await toolLinkFeatures(args); break;
        case 'get_feature_artifacts':    result = await toolGetFeatureArtifacts(args); break;
        case 'get_feature_links':        result = await toolGetFeatureLinks(args); break;
        case 'add_changelog_entry':      result = await toolAddChangelogEntry(args); break;
        case 'get_changelog_entries':    result = await toolGetChangelogEntries(args); break;
        case 'write_journal_entry':      result = await toolWriteJournalEntry(args); break;
        case 'get_journal_entries':      result = await toolGetJournalEntries(args); break;
        case 'record_completion':        result = await toolRecordCompletion(args); break;
        case 'get_completions':          result = await toolGetCompletions(args); break;
        case 'validate_feature':         result = await toolValidateFeature(args); break;
        case 'validate_project':         result = await toolValidateProject(args); break;
        case 'roadmap_graph':            result = await toolRoadmapGraph(args); break;
        case 'roadmap_map':              result = await toolRoadmapMap(args); break;
        case 'roadmap_preview':
        case 'roadmap_apply': {
          const { roadmapService } = await import('../lib/roadmap-service.js');
          result = roadmapService(getTargetRoot(), name === 'roadmap_apply' ? 'apply' : 'preview', args);
          break;
        }
        case 'roadmap_graph_check':      result = await toolRoadmapGraphCheck(args); break;
        case 'roadmap_xref_push':        result = await toolRoadmapXrefPush(args); break;
        case 'propose_followup':         result = await toolProposeFollowup(args); break;
        case 'write_checkpoint':         result = await toolWriteCheckpoint(args); break;
        case 'compose_resume':           result = await toolComposeResume(args); break;
        case 'judgment_position_create': result = await toolJudgmentPositionCreate(args); break;
        case 'judgment_position_amend':  result = await toolJudgmentPositionAmend(args); break;
        case 'judgment_joint_add':       result = await toolJudgmentJointAdd(args); break;
        case 'judgment_transition':      result = await toolJudgmentTransition(args); break;
        case 'judgment_ledger_append':   result = await toolJudgmentLedgerAppend(args); break;
        case 'judgment_person_write':    result = await toolJudgmentPersonWrite(args); break;
        case 'judgment_situation_write': result = await toolJudgmentSituationWrite(args); break;
        case 'judgment_goal_write':      result = await toolJudgmentGoalWrite(args); break;
        case 'get_judgment_state':       result = await toolGetJudgmentState(args); break;
        case 'get_judgment_trace':       result = await toolGetJudgmentTrace(args); break;
        // agent_run removed — STRAT-DEDUP-AGENTRUN v1. Use mcp__stratum__stratum_agent_run.
        default:
          return {
            content: [{ type: 'text', text: `Unknown tool: ${name}` }],
            isError: true,
          };
      }
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    };
    return await withProjectContext(binding, dispatch);
  } catch (err) {
    if (isModuleError(err) && replacedBelow()) throw err;
    // Surface typed error codes (e.g. INVALID_INPUT, CHANGELOG_FORMAT) when
    // tools attach them, so MCP callers can branch deterministically. Plain
    // errors fall back to the original "Error: <message>" shape.
    // When err.cause is an Error-shaped object, append it so callers can
    // distinguish partial-write sub-errors (e.g. rollback succeeded vs failed).
    let text = err && err.code
      ? `Error [${err.code}]: ${err.message}`
      : `Error: ${err.message}`;
    // For workspace ambiguity, include the candidate list and the call to fix it
    // so Claude can prompt the user without a follow-up tool call.
    if (err && err.code === 'WorkspaceAmbiguous' && Array.isArray(err.candidates)) {
      text += '\n\nCandidates:';
      for (const c of err.candidates) text += `\n  - ${c.id}  (${c.root})`;
      text += '\n\nNext step: call set_workspace({"workspaceId": "<id>"}) and retry.';
    }
    if (err && err.code === 'WorkspaceIdCollision' && Array.isArray(err.roots)) {
      text += `\n\nworkspaceId "${err.id}" is used by multiple roots:`;
      for (const r of err.roots) text += `\n  - ${r}`;
      text += '\n\nFix: set an explicit workspaceId in each .compose/compose.json.';
    }
    if (err && err.code === 'WorkspaceUnset') {
      text += '\n\nNo .compose/ workspace was found. Run `compose init` to scaffold one.';
    }
    if (err && err.cause && typeof err.cause.message === 'string') {
      text += err.cause.code
        ? `\n  Caused by [${err.cause.code}]: ${err.cause.message}`
        : `\n  Caused by: ${err.cause.message}`;
    }
    return {
      content: [{ type: 'text', text }],
      isError: true,
    };
  }
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

// COMP-MCP-FOLLOWUP-1-1: eager-preload lazily-imported hot-path modules so a
// genuine on-disk break (missing module/export) fails fast at boot instead of
// on first tool call. COMPOSE_PRELOAD_PROBE is an ops/test seam: comma-separated
// entries appended to the default set, each `specifier` or `specifier#export`
// (the `#export` form also exercises the export assertion). Absent → default.
const probeExtra = (process.env.COMPOSE_PRELOAD_PROBE || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map((entry) => {
    const hash = entry.indexOf('#');
    return hash === -1
      ? { specifier: entry }
      : { specifier: entry.slice(0, hash), expect: entry.slice(hash + 1) };
  });
try {
  await preloadEagerModules([...EAGER_PRELOAD_MODULES, ...probeExtra]);
} catch (err) {
  // writeSync (not stderr.write) so the line is guaranteed flushed before
  // process.exit — an async pipe write can otherwise be truncated/dropped.
  writeSync(2, `[compose-mcp] boot aborted: ${err.message}\n`);
  process.exit(1);
}

const transport = new StdioServerTransport();
await server.connect(transport);
// Server runs until stdin closes — no explicit exit needed
