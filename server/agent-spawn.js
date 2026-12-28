/**
 * agent-spawn.js — Hidden Claude subagent spawn/poll routes.
 *
 * Routes: POST /api/agent/spawn, GET /api/agent/:id, GET /api/agents
 */

import { cleanSpawnEnv } from './spawn-env.js';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getTargetRoot } from './project-root.js';
import { gracefulKill } from './agent-health.js';
import { resolveSpawnProfile } from './mcp-tool-policy.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { identifyProcess } from './port-owner.js';
import { driverState } from '../lib/build-stop.js';
import { stopSurvivor, SURVIVOR_REFUSALS } from './agent-survivor.js';


/** The command with which an agent writes to the board. It is part of Compose, no project has it. */
const TRACK_SCRIPT = fileURLToPath(new URL('../scripts/vision-track.mjs', import.meta.url));

/** Where that command finds this very server and this project (used by the pressure test, ChallengeModal.jsx). */
function trackEnv(req, projectRoot) {
  const host = req.socket.localAddress === '::1' ? '[::1]' : '127.0.0.1';
  return { COMPOSE_TRACK: TRACK_SCRIPT, VISION_API: `http://${host}:${req.socket.localPort}/api/vision`, COMPOSE_WORKSPACE_ID: deriveId({ root: projectRoot }).id };
}

// ---------------------------------------------------------------------------
// Route registration
// ---------------------------------------------------------------------------

/**
 * Attach agent spawn/poll routes to an Express app.
 * Each call creates an isolated agent registry — safe for multiple instances.
 *
 * @param {object} app — Express app
 * @param {{ projectRoot: string, broadcastMessage: function, requireSensitiveToken: function }} deps
 */
function deriveAgentType(prompt) {
  const lower = (prompt ?? '').toLowerCase();
  if (lower.includes('explore') || lower.includes('find features') || lower.includes('map the architecture'))
    return 'compose-explorer';
  if (lower.includes('architect') || lower.includes('competing') || lower.includes('proposal'))
    return 'compose-architect';
  if (lower.includes('review') || lower.includes('codex'))
    return 'codex';
  return 'claude';
}

/** What the saved record of an agent this server does not run may be called, by the living process it names. */
const SEEN_STATUS = { own: 'running', gone: 'ended', unproven: 'unknown', unknown: 'unknown' };

/**
 * A saved 'running' is a note, the process is the fact (COMP-V2-ACCEPTANCE-FIXES-1, A08-F2): a server that ended could not
 * write how its agents ended. 'ended' only when number and start moment match no living process, 'unknown' when that cannot
 * be told. A view: reading the list writes nothing. The start moment stays inside the server.
 */
function agentView({ pidStartId, ...agent }, heldHere, identify) {
  if (agent.status !== 'running' || heldHere) return agent;
  return { ...agent, status: agent.pid ? SEEN_STATUS[driverState({ pid: agent.pid, pidStartId }, identify)] : 'unknown' };
}

export function attachAgentSpawnRoutes(app, { projectRoot = getTargetRoot(), broadcastMessage, requireSensitiveToken, registry, sessionManager, healthMonitor, worktreeGC, identify = identifyProcess, graceMs }) {
  const _agents = new Map();
  /** Ids of agents of an earlier server that were asked to end and are still being watched. */
  const _ending = new Set();
  /** Record an agent change. A failed save must not stop the process handling, so its message is returned for the caller to report. */
  const record = (change) => {
    if (!registry) return undefined;
    try { change(registry); return undefined; }
    catch (err) { return err.message; }
  };
  // POST /api/agent/spawn — spawn a hidden Claude subagent
  app.post('/api/agent/spawn', requireSensitiveToken, (req, res) => {
    const { prompt, id, profile, template } = req.body || {};
    if (!prompt || typeof prompt !== 'string') return res.status(400).json({ error: 'prompt is required and must be a string' });

    if (id != null && (typeof id !== 'string' || !id)) return res.status(400).json({ error: 'id must be a non-empty string when given' });
    const agentId = id || `agent-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    if (_agents.has(agentId)) {
      return res.status(409).json({ error: `Agent ${agentId} already running` });
    }

    const cleanEnv = cleanSpawnEnv({ COMPOSE_TARGET: projectRoot, NO_COLOR: '1', ...trackEnv(req, projectRoot) });
    // COMP-MCP-ENFORCE-1: inject a TRUSTED, spawn-time MCP profile the subagent
    // cannot rewrite (its compose-mcp child inherits this env). Only restrictive
    // profiles are injected; an orchestrator/unspecified spawn stays unrestricted.
    const spawnProfile = resolveSpawnProfile({ profile, template });
    if (spawnProfile) cleanEnv.COMPOSE_SESSION_PROFILE = spawnProfile;

    const proc = spawn('claude', [
      '-p', prompt,
      '--dangerously-skip-permissions',
    ], {
      cwd: projectRoot,
      env: cleanEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const attemptId = randomUUID();
    const agent = {
      attemptId,
      process: proc,
      output: '',
      stderr: '',
      status: 'running',
      prompt,
      startedAt: new Date().toISOString(),
    };
    _agents.set(agentId, agent);

    // Register with persistent registry + broadcast spawn event
    const agentType = deriveAgentType(prompt);
    const parentSessionId = sessionManager?.currentSession?.id ?? null;
    const persistError = record(r => r.register(agentId, { attemptId, parentSessionId, agentType, prompt, pid: proc.pid, pidStartId: proc.pid && identify(proc.pid)?.startId }));
    broadcastMessage({
      type: 'agentSpawned', attemptId,
      agentId,
      parentSessionId,
      agentType,
      prompt: prompt.slice(0, 200),
      startedAt: agent.startedAt,
    });
    broadcastMessage({
      type: 'agentRelay', attemptId,
      fromAgentId: parentSessionId || 'session',
      toAgentId: agentId,
      direction: 'dispatch',
      messagePreview: (prompt || '').slice(0, 80),
      timestamp: new Date().toISOString(),
    });

    proc.stdout.on('data', (chunk) => {
      agent.output += chunk.toString();
    });

    proc.stderr.on('data', (chunk) => {
      agent.stderr += chunk.toString();
    });

    // COMP-AGT-1: Wire health monitor after stdout/stderr listeners
    if (healthMonitor) healthMonitor.track(agentId, proc);

    const reportFailure = message => broadcastMessage({
      type: 'agentError', errorType: 'runtime_error', severity: 'error',
      agentId, attemptId, parentSessionId, message, timestamp: new Date().toISOString(),
    });

    proc.on('close', (code, signal) => {
      // COMP-AGT-1: Untrack from health monitor, preserve terminal reason
      if (healthMonitor) {
        const terminalReason = healthMonitor.getTerminalReason(agentId);
        healthMonitor.untrack(agentId);
        if (terminalReason) {
          agent.status = 'killed';
          if (terminalReason !== 'manual_stop') reportFailure('Agent stopped: ' + terminalReason);
          agent.terminalReason = terminalReason;
          agent.exitCode = code;
          const persistError = record(r => r.updateStatus(agentId, 'killed', terminalReason));
          broadcastMessage({
            type: 'agentComplete', attemptId,
            agentId,
            agentType,
            status: 'killed',
            terminalReason,
            output: agent.output,
            ...(persistError && { persistError }),
          });
          broadcastMessage({
            type: 'agentRelay', attemptId,
            fromAgentId: agentId,
            toAgentId: parentSessionId || 'session',
            direction: 'result',
            messagePreview: `Killed: ${terminalReason}`,
            timestamp: new Date().toISOString(),
          });
          return; // skip normal close handling
        }
      }
      agent.status = code === 0 ? 'complete' : 'failed';
      if (agent.status === 'failed') {
        reportFailure(agent.spawnError || (signal ? 'Agent stopped by ' + signal : 'Agent exited with code ' + code));
      }
      agent.exitCode = code;
      const persistError = record(r => r.complete(agentId, { status: agent.status, exitCode: code }));
      broadcastMessage({
        type: 'agentComplete', attemptId,
        agentId,
        agentType,
        status: agent.status,
        output: agent.output,
        ...(persistError && { persistError }),
      });
      broadcastMessage({
        type: 'agentRelay', attemptId,
        fromAgentId: agentId,
        toAgentId: parentSessionId || 'session',
        direction: 'result',
        messagePreview: (agent.output || '').slice(0, 80),
        timestamp: new Date().toISOString(),
      });
    });

    proc.on('error', (err) => {
      agent.status = 'failed';
      agent.spawnError = 'Agent could not start: ' + (err.code || 'process error');
      agent.stderr += err.message;
      console.error(`[vision] Agent ${agentId} spawn error:`, err.message);
    });

    console.log(`[vision] Agent ${agentId} spawned (PID ${proc.pid})`);
    res.status(201).json({ agentId, attemptId, pid: proc.pid, status: 'running', ...(persistError && { persistError }) });
  });

  // GET /api/agent/:id — poll agent status + output
  app.get('/api/agent/:id', (req, res) => {
    const agent = _agents.get(req.params.id);
    if (!agent) return res.status(404).json({ error: 'Agent not found' });
    res.json({
      agentId: req.params.id, attemptId: agent.attemptId,
      status: agent.status,
      output: agent.output,
      stderr: agent.stderr,
      exitCode: agent.exitCode,
      startedAt: agent.startedAt,
      ...(registry?.saveError && { persistError: registry.saveError.message }),
    });
  });

  // GET /api/agents — list all agents
  app.get('/api/agents', (_req, res) => {
    const agents = [];
    for (const [id, agent] of _agents) {
      agents.push({
        agentId: id, attemptId: agent.attemptId,
        status: agent.status,
        startedAt: agent.startedAt,
        outputLength: agent.output.length,
      });
    }
    res.json({ agents });
  });

  // GET /api/agents/tree — agent hierarchy for current session
  app.get('/api/agents/tree', (_req, res) => {
    if (!registry) return res.json({ agents: [] });
    const parentId = sessionManager?.currentSession?.id ?? null;
    // An agent this server started is known first hand: its end is recorded when its process closes.
    const heldHere = ({ agentId, attemptId }) => {
      const held = _agents.get(agentId);
      return held?.status === 'running' && held.attemptId === attemptId;
    };
    // One that still runs is listed whichever session started it, else nobody could stop it after a restart.
    const agents = registry.getAll()
      .filter((a) => !parentId || a.parentSessionId === parentId || a.status === 'running')
      .map((a) => agentView(a, heldHere(a), identify))
      .filter((a) => !parentId || a.parentSessionId === parentId || a.status === 'running');
    res.json({ sessionId: parentId, agents });
  });

  /** Stop an agent of which this server has only the saved record. */
  const stopSaved = (saved, res) => {
    const { agentId, attemptId, agentType } = saved;
    const told = { type: 'agentComplete', attemptId, agentId, agentType };
    if (saved.status !== 'running') return res.json({ ok: true, status: saved.status, note: 'already stopped' });
    if (_ending.has(agentId)) return res.json({ ok: true, agentId, action: 'already asked to end' });
    const outcome = stopSurvivor(saved, { identify, graceMs, onEnd: (ended) => {
      _ending.delete(agentId);
      if (!ended) {
        return broadcastMessage({ type: 'agentError', errorType: 'runtime_error', severity: 'error', agentId, attemptId,
          parentSessionId: saved.parentSessionId, message: 'The agent was asked to stop and still runs.', timestamp: new Date().toISOString() });
      }
      const persistError = record((r) => r.updateStatus(agentId, 'killed', 'manual_stop'));
      broadcastMessage({ ...told, status: 'killed', terminalReason: 'manual_stop', ...(persistError && { persistError }) });
    } });
    if (outcome === 'asked') {
      _ending.add(agentId);
      return res.json({ ok: true, agentId, action: 'SIGTERM sent, SIGKILL in 5s if needed' });
    }
    if (outcome === 'gone') {
      broadcastMessage({ ...told, status: 'ended' });
      return res.json({ ok: true, status: 'ended', note: 'already ended' });
    }
    res.status(409).json({ error: SURVIVOR_REFUSALS[outcome] });
  };

  // POST /api/agent/:id/stop — COMP-AGT-1: graceful stop (SIGTERM → 5s → SIGKILL)
  app.post('/api/agent/:id/stop', requireSensitiveToken, (req, res) => {
    const agentId = req.params.id;
    const agent = _agents.get(agentId);
    const saved = agent ? null : registry?.get(agentId);

    const scoped = Object.hasOwn(req.body ?? {}, 'attemptId');
    if (scoped && (!(agent ?? saved) || req.body.attemptId !== (agent ?? saved).attemptId))
      return res.status(409).json({ error: 'The selected attempt is no longer available. Refresh the agent list.' });

    // For SDK sessions, proxy to agent-server's interrupt endpoint
    const currentSessionId = sessionManager?.currentSession?.id ?? null;
    if (!scoped && agentId === currentSessionId) {
      const agentPort = process.env.AGENT_PORT || 4002;
      const headers = { 'Content-Type': 'application/json', 'x-compose-project-root': projectRoot };
      if (process.env.COMPOSE_API_TOKEN) headers['x-compose-token'] = process.env.COMPOSE_API_TOKEN;
      fetch(`http://127.0.0.1:${agentPort}/api/agent/interrupt`, {
        method: 'POST',
        headers,
      }).then(r => {
          if (!r.ok) {
            return res.status(r.status).json({ ok: false, error: `Interrupt proxy failed: ${r.status}` });
          }
          return r.json().then(data => res.json({ ok: true, proxied: true, ...data }));
        })
        .catch(err => res.status(502).json({ error: `Interrupt proxy failed: ${err.message}` }));
      return;
    }

    if (saved) return stopSaved(saved, res);
    if (!agent) return res.status(404).json({ error: 'Agent not found' });
    if (agent.status !== 'running') return res.json({ ok: true, status: agent.status, note: 'already stopped' });

    // Set terminal reason before killing
    if (healthMonitor) healthMonitor.setTerminalReason(agentId, 'manual_stop');

    gracefulKill(agent.process);

    res.json({ ok: true, agentId, action: 'SIGTERM sent, SIGKILL in 5s if needed' });
  });

  // POST /api/agent/gc — COMP-AGT-1: trigger worktree garbage collection
  app.post('/api/agent/gc', requireSensitiveToken, async (_req, res) => {
    if (!worktreeGC) return res.status(503).json({ error: 'WorktreeGC not available' });
    try {
      const removed = await worktreeGC.runNow();
      broadcastMessage({ type: 'agentGC', removed, timestamp: new Date().toISOString() });
      res.json({ ok: true, removed });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });
}
