/**
 * SDK hook callbacks for the Agent Server.
 *
 * These are in-process JavaScript functions passed to query() — not shell
 * scripts. They POST structured events to the api-server (port 4001), which
 * feeds SessionManager and VisionServer, preserving all Phase 3 monitoring.
 *
 * Single source of truth for TOOL_CATEGORIES (previously duplicated in
 * Terminal.jsx and vision-server.js).
 */

import { getTargetRoot, withProjectContext } from './project-root.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { resolvePort } from '../lib/resolve-port.js';

const API_SERVER = `http://127.0.0.1:${resolvePort()}`;

/** Semantic category for each Claude Code tool */
export const TOOL_CATEGORIES = {
  Read: 'reading', Glob: 'searching', Grep: 'searching',
  Write: 'writing', Edit: 'writing', NotebookEdit: 'writing',
  Bash: 'executing', Task: 'delegating', Skill: 'delegating',
  WebFetch: 'fetching', WebSearch: 'searching',
  TodoRead: 'reading', TodoWrite: 'writing',
};

async function post(path, body) {
  try {
    const res = await fetch(`${API_SERVER}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-compose-workspace-id': deriveId({ root: getTargetRoot() }).id,
        ...(process.env.COMPOSE_API_TOKEN ? { 'x-compose-token': process.env.COMPOSE_API_TOKEN } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    return res;
  } catch {
    // api-server might not be ready yet — swallow silently
  }
}

/** Whose report it is: the agent's session, and its number for this one tool call. */
const senderOf = (input) => ({
  sessionId: input.session_id, agentId: input.agent_id, eventId: input.tool_use_id, timestamp: new Date().toISOString(),
});

/**
 * PostToolUse — fires after each successful tool execution.
 * Sends tool name, input, and response to /api/agent/activity.
 */
export async function postToolUseHook(input) {
  const response = input.tool_response;
  const responseStr = typeof response === 'string'
    ? response
    : JSON.stringify(response);

  await post('/api/agent/activity', {
    tool: input.tool_name,
    input: input.tool_input,
    response: responseStr,
    ...senderOf(input),
  });

  return { continue: true };
}

/**
 * PostToolUseFailure — fires when a tool execution fails.
 * Sends error details to /api/agent/error for severity classification.
 */
export async function postToolUseFailureHook(input) {
  await post('/api/agent/error', {
    tool: input.tool_name,
    input: input.tool_input,
    error: input.error,
    ...senderOf(input),
  });

  return { continue: true };
}

/**
 * SessionStart — fires at session startup or resume.
 * Triggers SessionManager.startSession() via api-server. `origin` is what the starter said the session is for: `{featureCode, attemptId}`.
 */
export async function sessionStartHook(input, origin = {}) {
  await post('/api/session/start', {
    source: input.source || 'startup',
    sessionId: input.session_id,
    ...(origin.featureCode && { featureCode: origin.featureCode }),
    ...(origin.attemptId && { attemptId: origin.attemptId }),
  });

  return { continue: true };
}

/**
 * SessionEnd — fires when Claude Code exits.
 * Triggers SessionManager.endSession() and potentially journal generation.
 */
export async function sessionEndHook(input) {
  await post('/api/session/end', {
    reason: input.reason || 'completed',
    transcriptPath: input.transcript_path || null,
    sessionId: input.session_id,
  });

  return { continue: true };
}

/** Hook configuration object for query() options.hooks */
export const HOOK_OPTIONS = {
  PostToolUse: [{ matcher: '.*', hooks: [postToolUseHook] }],
  PostToolUseFailure: [{ matcher: '.*', hooks: [postToolUseFailureHook] }],
  SessionStart: [{ hooks: [(input) => sessionStartHook(input)] }],
  SessionEnd: [{ hooks: [sessionEndHook] }],
};

/** SDK callbacks can be invoked outside the HTTP async context. Pin explicitly. */
export function hooksForProject(binding, origin = {}) {
  const options = { ...HOOK_OPTIONS, SessionStart: [{ hooks: [(input) => sessionStartHook(input, origin)] }] };
  return Object.fromEntries(Object.entries(options).map(([event, groups]) => [event,
    groups.map(group => ({ ...group, hooks: group.hooks.map(hook => (...args) => withProjectContext(binding, () => hook(...args))) })),
  ]));
}
