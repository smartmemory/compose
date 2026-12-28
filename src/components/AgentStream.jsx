import React, { useEffect, useRef, useState, useCallback } from 'react';
import { scrollBehavior } from '../lib/motion.js';
import { streamUrl } from '../lib/wsUrl.js';
import { wsFetch } from '../lib/wsFetch.js';
import { useWorkspace } from '../contexts/WorkspaceContext.jsx';
import { agentServerUrl } from '../lib/agentServer.js';
import MessageCard from './agent/MessageCard.jsx';
import ChatInput from './agent/ChatInput.jsx';
import {
  shouldIncludeMessage,
  getVerboseStream,
  setVerboseStream,
  hydrateVerboseStream,
  groupToolResults,
} from './agent-stream-helpers.js';
import { createAgentStream } from '../lib/agentStream.js';
import { applyLaneEvent, deriveParallelSummary } from './agent-stream-lanes.js';

/**
 * AgentStream — structured SDK message stream + chat input.
 *
 * Replaces Terminal.jsx. Connects to agent-server via SSE (port 3002/3003),
 * renders typed SDK messages, and dispatches the same compose:agent-status
 * CustomEvent that AgentPanel.jsx listens for — so the sidebar needs zero changes.
 *
 * Singleton pattern (module-level _state) mirrors Terminal.jsx so that Vite HMR
 * unmount/remount cycles don't reset the message history or close the SSE stream.
 */

const SESSION_STORAGE_KEY = 'compose-agent-session';
const MAX_MESSAGES = 500;
const MAX_ACTIVITY_LOG = 8;
const IDLE_DEBOUNCE_MS = 2000;
// Stall detection window. Single source of truth for both the stream config
// and the banner text so they can never drift apart.
const STALL_TIMEOUT_MS = 30000;

// Tool category mapping — matches agent-hooks.js (single source in prod,
// duplicated here so the client is self-contained at dev time)
const TOOL_CATEGORIES = {
  Read: 'reading', Glob: 'searching', Grep: 'searching',
  Write: 'writing', Edit: 'writing', NotebookEdit: 'writing',
  Bash: 'executing', Task: 'delegating', Skill: 'delegating',
  WebFetch: 'fetching', WebSearch: 'searching',
  TodoRead: 'reading', TodoWrite: 'writing',
};

const CATEGORY_LABELS = {
  reading: 'Reading', writing: 'Writing', executing: 'Running',
  searching: 'Searching', fetching: 'Fetching', delegating: 'Delegating',
  thinking: 'Thinking', waiting: 'Waiting for gate approval',
};

// Hydrate verboseStream from localStorage once at module load
hydrateVerboseStream();

// Re-export for consumers that want to toggle verbose mode
export { getVerboseStream, setVerboseStream };

// ---------------------------------------------------------------------------
// Module-level singleton — survives Vite HMR remounts
// ---------------------------------------------------------------------------

const _state = {
  es: null,             // EventSource
  connected: false,
  connecting: false,
  reconnectTimer: null,
  reconnectAttempts: 0,
  sessionId: null,      // captured from system/init
  messages: [],         // SDKMessage[]
  agentStatus: 'idle',
  agentTool: null,
  agentCategory: null,
  currentActivity: null,
  activityLog: [],
  _idleTimer: null,
  sourceStatus: { build: null, interactive: null }, // per-source status tracking
  parallelTasks: null, // { total, completed, failed, active } when parallel dispatch is running
  // COMP-AGENT-LANES: per-worker lanes for parallel fanouts, keyed
  // flowId:stepId:itemIndex (see agent-stream-lanes.js). parallelTasks is
  // derived from this map when events carry a lane envelope; lane-less streams
  // keep the legacy aggregate bookkeeping (back-compat).
  lanes: new Map(),
  // Connection error / retry state (issue #24)
  streamError: null,        // latest error message string
  retryInfo: null,          // { attempt, maxRetries, nextBackoffMs } | null
  stalled: false,           // true when no data for stallTimeoutMs
  // React setState callbacks — reattached on each mount
  onConnectedChange: null,
  onMessagesChange: null,
  onAgentStatusChange: null,
  onStreamErrorChange: null,
};

// ---------------------------------------------------------------------------
// Status derivation — replaces OSC title parsing
// ---------------------------------------------------------------------------

function deriveStatus(msg) {
  // Build events — derive with _source: 'build'
  if (msg._source === 'build') {
    if (msg.type === 'system') {
      if (msg.subtype === 'build_step' || msg.subtype === 'build_step_done' || msg.subtype === 'build_gate_resolved') {
        return { status: 'working', tool: null, category: 'thinking', _source: 'build' };
      }
      if (msg.subtype === 'build_gate') {
        return { status: 'working', tool: null, category: 'waiting', _source: 'build' };
      }
      if (msg.subtype === 'build_end' || msg.subtype === 'build_paused') {
        return { status: 'idle', tool: null, category: null, _source: 'build' };
      }
    }
    if (msg.type === 'error' && msg.source === 'build') {
      return { status: 'working', tool: null, category: 'thinking', _source: 'build' };
    }
    if (msg.type === 'assistant') {
      const content = msg.message?.content ?? [];
      for (const block of content) {
        if (block.type === 'tool_use') {
          const category = TOOL_CATEGORIES[block.name] || 'thinking';
          return { status: 'working', tool: block.name, category, _source: 'build' };
        }
      }
      if (content.some(b => b.type === 'text')) {
        return { status: 'working', tool: null, category: 'thinking', _source: 'build' };
      }
    }
    return null;
  }

  // Interactive events (no _source or _source !== 'build')
  if (msg.type === 'assistant') {
    const content = msg.message?.content ?? [];
    for (const block of content) {
      if (block.type === 'tool_use') {
        const category = TOOL_CATEGORIES[block.name] || 'thinking';
        return { status: 'working', tool: block.name, category };
      }
    }
    // Text-only turn = thinking
    if (content.some(b => b.type === 'text')) {
      return { status: 'working', tool: null, category: 'thinking' };
    }
  }
  if (msg.type === 'result') {
    return { status: 'idle', tool: null, category: null };
  }
  return null; // no status change for this message type
}

function setAgentStatus(status, tool, category) {
  const now = Date.now();
  const prev = _state.agentStatus;
  const prevTool = _state.agentTool;

  if (_state._idleTimer) { clearTimeout(_state._idleTimer); _state._idleTimer = null; }

  // Log completed activities
  if (prev === 'working' && (status === 'idle' || tool !== prevTool)) {
    const entry = _state.currentActivity;
    if (entry) {
      entry.endTime = now;
      entry.duration = now - entry.startTime;
      _state.activityLog.push(entry);
      if (_state.activityLog.length > MAX_ACTIVITY_LOG) _state.activityLog.shift();
    }
  }

  // Start new activity
  if (status === 'working' && tool !== prevTool) {
    _state.currentActivity = { tool, category, startTime: now, endTime: null, duration: null };
  } else if (status === 'idle') {
    _state.currentActivity = null;
  }

  _state.agentStatus = status;
  _state.agentTool = tool;
  _state.agentCategory = category;

  const payload = getAgentStatus();

  if (_state.onAgentStatusChange) _state.onAgentStatusChange({ ...payload });
  window.dispatchEvent(new CustomEvent('compose:agent-status', { detail: payload }));
}

/**
 * The agent's current status, the same shape as the `compose:agent-status` event detail. COMP-COCKPIT-SOURCE-FAULTS-1
 * (WHAT-LINE M2): a consumer mounted after the last event (`useAgentState`) reads this instead of starting idle.
 */
export function getAgentStatus() {
  return {
    status: _state.agentStatus, tool: _state.agentTool, category: _state.agentCategory,
    activityLog: _state.activityLog,
    currentActivity: _state.currentActivity,
    parallelTasks: _state.parallelTasks,
    // COMP-AGENT-LANES: per-worker lane entries (see agent-stream-lanes.js).
    // Entries are shared by reference; consumers must treat them as read-only.
    lanes: [..._state.lanes.values()],
  };
}

function mergeSourceStatus() {
  const build = _state.sourceStatus.build;
  const interactive = _state.sourceStatus.interactive;
  // Show working if ANY source is working (priority: interactive > build)
  if (interactive?.status === 'working') {
    setAgentStatus(interactive.status, interactive.tool, interactive.category);
  } else if (build?.status === 'working') {
    setAgentStatus(build.status, build.tool, build.category);
  } else {
    // Both idle/null — debounce idle
    _state._idleTimer = setTimeout(() => {
      _state._idleTimer = null;
      setAgentStatus('idle', null, null);
    }, IDLE_DEBOUNCE_MS);
  }
}

function processMessage(msg) {
  // COMP-AGENT-LANES: lane-stamped build events feed the per-worker lane map;
  // the legacy aggregate shape is derived from it (a failed worker now counts
  // failed — the old reducer marked every done "complete").
  if (msg._source === 'build' && msg.lane) {
    applyLaneEvent(_state.lanes, msg);
    _state.parallelTasks = deriveParallelSummary(_state.lanes);
  } else if (msg._source === 'build' && msg.type === 'system' && msg.parallel) {
    // Legacy lane-less stream: aggregate bookkeeping unchanged (back-compat).
    if (msg.subtype === 'build_step' && msg.stepNum?.toString().startsWith('∥')) {
      // Individual parallel task started — initialize or increment active
      if (!_state.parallelTasks) {
        _state.parallelTasks = { total: 0, completed: 0, failed: 0, active: 0, tasks: {} };
      }
      _state.parallelTasks.total++;
      _state.parallelTasks.active++;
      _state.parallelTasks.tasks[msg.stepId] = 'working';
    } else if (msg.subtype === 'build_step_done' && _state.parallelTasks?.tasks?.[msg.stepId]) {
      // Individual parallel task completed
      _state.parallelTasks.active = Math.max(0, _state.parallelTasks.active - 1);
      _state.parallelTasks.completed++;
      _state.parallelTasks.tasks[msg.stepId] = 'complete';
    } else if (msg.subtype === 'build_step_done' && _state.parallelTasks && !msg.stepNum?.toString().startsWith('∥')) {
      // Batch-level consumer fanout done — clear parallel state
      _state.parallelTasks = null;
      _state.lanes.clear();
    }
  }
  // Build errors for parallel tasks (legacy lane-less path)
  if (msg._source === 'build' && msg.type === 'error' && !msg.lane && _state.parallelTasks?.tasks?.[msg.stepId]) {
    _state.parallelTasks.active = Math.max(0, _state.parallelTasks.active - 1);
    _state.parallelTasks.failed++;
    _state.parallelTasks.tasks[msg.stepId] = 'failed';
  }

  // Derive and apply agent status before appending to list
  const derived = deriveStatus(msg);
  if (derived) {
    const source = derived._source === 'build' ? 'build' : 'interactive';
    _state.sourceStatus[source] = derived;

    if (derived.status === 'idle') {
      _state.parallelTasks = null; // Clear parallel state on idle
      _state.lanes.clear();
      mergeSourceStatus();
    } else {
      if (_state._idleTimer) { clearTimeout(_state._idleTimer); _state._idleTimer = null; }
      mergeSourceStatus();
    }
  }

  // Capture session ID from init
  if (msg.type === 'system' && msg.subtype === 'init' && msg.session_id) {
    _state.sessionId = msg.session_id;
    sessionStorage.setItem(SESSION_STORAGE_KEY, msg.session_id);
  }

  // Apply verbose stream filter — stream_event always filtered; tool_progress /
  // tool_use_summary filtered unless verboseStream is enabled (tagged verbose: true)
  const { include, msg: filteredMsg } = shouldIncludeMessage(msg, getVerboseStream());
  if (!include) return;

  _state.messages = [..._state.messages, filteredMsg];
  if (_state.messages.length > MAX_MESSAGES) {
    _state.messages = _state.messages.slice(-MAX_MESSAGES);
  }

  if (_state.onMessagesChange) _state.onMessagesChange(_state.messages);
}

// ---------------------------------------------------------------------------
// SSE connection management
// ---------------------------------------------------------------------------

function connect() {
  if (_state.es) return; // handle already exists
  const url = () => streamUrl('/api/agent/proxy/stream');

  const handle = createAgentStream({
    url,
    namedEvents: ['hydrate'],
    onOpen: () => {
      _state.connected = true;
      _state.streamError = null;
      _state.retryInfo = null;
      _state.stalled = false;
      _state.sourceStatus.build = null; // clear stale build-working state after reconnect
      if (_state.onConnectedChange) _state.onConnectedChange(true);
      if (_state.onStreamErrorChange) _state.onStreamErrorChange({ error: null, retryInfo: null, stalled: false });
    },
    onClose: () => {
      _state.connected = false;
      if (_state.onConnectedChange) _state.onConnectedChange(false);
    },
    onError: (err) => {
      _state.streamError = err?.message || 'Connection error';
      if (_state.onStreamErrorChange) _state.onStreamErrorChange({
        error: _state.streamError,
        retryInfo: _state.retryInfo,
        stalled: _state.stalled,
      });
    },
    onRetry: (info) => {
      _state.retryInfo = info;
      if (_state.onStreamErrorChange) _state.onStreamErrorChange({
        error: _state.streamError,
        retryInfo: info,
        stalled: _state.stalled,
      });
    },
    onStall: () => {
      _state.stalled = true;
      if (_state.onStreamErrorChange) _state.onStreamErrorChange({
        error: _state.streamError,
        retryInfo: _state.retryInfo,
        stalled: true,
      });
    },
    onExhausted: () => {
      // Retries exhausted — clear the handle so connect() can re-establish.
      _state.es = null;
      // Also clear retryInfo, otherwise the overlay keeps reading
      // "Retrying… 5/5" forever next to the Reconnect button.
      _state.retryInfo = null;
      if (_state.onStreamErrorChange) _state.onStreamErrorChange({
        error: _state.streamError,
        retryInfo: null,
        stalled: _state.stalled,
      });
    },
    onEvent: (payload, name) => {
      // Any event arriving clears stall/error state
      if (_state.stalled || _state.streamError) {
        _state.stalled = false;
        _state.streamError = null;
        _state.retryInfo = null;
        if (_state.onStreamErrorChange) _state.onStreamErrorChange({ error: null, retryInfo: null, stalled: false });
      }
      if (name === 'hydrate') {
        if (Array.isArray(payload)) for (const m of payload) processMessage(m);
        return;
      }
      processMessage(payload);
    },
    maxBackoffMs: 8000,
    maxRetries: 5,
    stallTimeoutMs: STALL_TIMEOUT_MS,
  });
  _state.es = handle;
}

// ---------------------------------------------------------------------------
// REST helpers — send to agent-server
// ---------------------------------------------------------------------------

const COMPOSE_TOKEN = import.meta.env.VITE_COMPOSE_API_TOKEN;

async function postAgent(path, body) {
  const target = agentServerUrl(path);
  const res = await wsFetch(
    target,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-compose-token': COMPOSE_TOKEN || '',
      },
      body: JSON.stringify(body),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// AgentStream component
// ---------------------------------------------------------------------------

function formatElapsed(ms) {
  if (!ms) return '';
  if (ms < 1000) return '<1s';
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}

export default function AgentStream() {
  const { workspace } = useWorkspace();
  const [connected, setConnected] = useState(_state.connected);
  const [messages, setMessages] = useState(_state.messages);
  const [agentStatus, setAgentStatusState] = useState({
    status: _state.agentStatus,
    tool: _state.agentTool,
    category: _state.agentCategory,
    activityLog: _state.activityLog,
    currentActivity: _state.currentActivity,
  });
  const [sending, setSending] = useState(false);
  const [elapsed, setElapsed] = useState(null);
  const [streamError, setStreamError] = useState({
    error: _state.streamError,
    retryInfo: _state.retryInfo,
    stalled: _state.stalled,
  });
  const bottomRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const userHasScrolledUp = useRef(false);
  const isFirstMessage = messages.length === 0 || messages.every(
    m => m.type === 'system' && (m.subtype === 'init' || m.subtype === 'connected')
  );

  // Wire React state setters into singleton
  useEffect(() => {
    _state.onConnectedChange = setConnected;
    _state.onMessagesChange = setMessages;
    _state.onAgentStatusChange = setAgentStatusState;
    _state.onStreamErrorChange = setStreamError;
    return () => {
      _state.onConnectedChange = null;
      _state.onMessagesChange = null;
      _state.onAgentStatusChange = null;
      _state.onStreamErrorChange = null;
    };
  }, []);

  // Retain the stream through HMR, but never retain another workspace's session.
  useEffect(() => {
    if (!workspace?.root) return;
    if (_state.workspaceRoot !== workspace.root) {
      _state.es?.close();
      clearTimeout(_state._idleTimer);
      Object.assign(_state, {
        workspaceRoot: workspace.root, es: null, connected: false, sessionId: null,
        messages: [], agentStatus: 'idle', agentTool: null, agentCategory: null,
        currentActivity: null, activityLog: [], sourceStatus: { build: null, interactive: null },
        parallelTasks: null, lanes: new Map(), streamError: null, retryInfo: null, stalled: false,
      });
      setMessages([]); setConnected(false);
      setAgentStatusState({ status: 'idle', tool: null, category: null, currentActivity: null });
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    }
    connect();
  }, [workspace?.root]);

  // Sticky scroll: auto-scroll only when user is already at bottom
  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    // Consider "at bottom" if within 48px of the end
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    userHasScrolledUp.current = !atBottom;
  }, []);

  useEffect(() => {
    if (!userHasScrolledUp.current) {
      bottomRef.current?.scrollIntoView({ behavior: scrollBehavior() });
    }
  }, [messages.length]);

  // Tick elapsed time while working
  useEffect(() => {
    if (agentStatus.status !== 'working' || !agentStatus.currentActivity) {
      setElapsed(null);
      return;
    }
    const start = agentStatus.currentActivity.startTime;
    const tick = () => setElapsed(Date.now() - start);
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [agentStatus.status, agentStatus.currentActivity?.startTime]);

  const handleSend = useCallback(async (text) => {
    setSending(true);

    // COMP-UX-1f: Pre-select feature in context panel if message contains a feature code
    const featureMatch = text.match(/[A-Z]+-\d+/);
    if (featureMatch) {
      window.dispatchEvent(new CustomEvent('compose:select-feature', {
        detail: { featureCode: featureMatch[0] },
      }));
    }

    try {
      if (isFirstMessage || !_state.sessionId) {
        // First message — create a new session
        await postAgent('/api/agent/session', { prompt: text });
      } else {
        // Follow-up — resume existing session
        await postAgent('/api/agent/message', { prompt: text });
      }
    } catch (err) {
      // Inject an error message into the stream
      processMessage({ type: 'error', message: `Failed to send: ${err.message}` });
    } finally {
      setSending(false);
    }
  }, [isFirstMessage]);

  const handleInterrupt = useCallback(async () => {
    try {
      await postAgent('/api/agent/interrupt', {});
    } catch { /* ignore */ }
  }, []);

  const isWorking = connected && (agentStatus.status === 'working' || sending);
  const statusColor = !connected ? 'hsl(var(--destructive))' : isWorking ? '#fbbf24' : 'hsl(var(--success, 142 60% 50%))';
  const categoryLabel = agentStatus.category ? CATEGORY_LABELS[agentStatus.category] : null;
  const statusLabel = !connected ? 'offline' : isWorking ? (categoryLabel || 'working') : 'ready';
  const recentLog = agentStatus.activityLog || [];

  return (
    <div className="relative w-full h-full flex flex-col" style={{ background: 'hsl(var(--background))' }}>

      {/* Status bar */}
      <div
        className="shrink-0 flex items-center justify-between px-3 py-1.5"
        style={{ borderBottom: '1px solid hsl(var(--border) / 0.5)' }}
      >
        {/* Activity pills */}
        <div className="flex items-center gap-0.5">
          {connected && recentLog.length > 0 && recentLog.slice(-5).map((entry, i) => (
            <div
              key={i}
              className="h-1 rounded-full"
              title={`${entry.tool || 'thinking'} — ${formatElapsed(entry.duration)}`}
              style={{
                width: Math.max(6, Math.min(20, (entry.duration || 0) / 1000 * 2)),
                background: 'hsl(var(--muted-foreground))',
                opacity: 0.25 + (i / 5) * 0.5,
              }}
            />
          ))}
        </div>

        {/* Status dot + label */}
        <div className="flex items-center gap-1.5">
          {isWorking && (
            <button
              onClick={handleInterrupt}
              title="Interrupt"
              className="text-[10px] px-1.5 py-0.5 rounded"
              style={{
                background: 'hsl(var(--destructive) / 0.15)',
                color: 'hsl(var(--destructive))',
                border: '1px solid hsl(var(--destructive) / 0.3)',
                cursor: 'pointer',
              }}
            >
              stop
            </button>
          )}
          <div
            className="w-1.5 h-1.5 rounded-full flex-shrink-0"
            style={{ background: statusColor, animation: isWorking ? 'pulse 1.5s ease-in-out infinite' : 'none' }}
          />
          <span className="text-[10px] uppercase tracking-wider" style={{ color: isWorking ? '#fbbf24' : 'hsl(var(--muted-foreground))' }}>
            {statusLabel}
          </span>
          {isWorking && agentStatus.tool && (
            <span className="text-[10px] font-mono" style={{ color: 'hsl(var(--muted-foreground))' }}>
              {agentStatus.tool}
            </span>
          )}
          {isWorking && elapsed != null && (
            <span className="text-[10px] tabular-nums" style={{ color: 'hsl(var(--muted-foreground))', opacity: 0.6 }}>
              {formatElapsed(elapsed)}
            </span>
          )}
        </div>
      </div>

      {/* Message stream */}
      <div ref={scrollContainerRef} onScroll={handleScroll} className="flex-1 min-h-0 overflow-y-auto px-3 py-2" style={{ scrollBehavior: 'smooth' }}>
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center h-full gap-3 opacity-40">
            <span className="text-2xl">⬡</span>
            <span className="text-xs uppercase tracking-widest" style={{ color: 'hsl(var(--muted-foreground))' }}>
              {connected ? 'ready' : 'connecting…'}
            </span>
          </div>
        )}
        {groupToolResults(messages).map((msg, i) => (
          <MessageCard key={msg.uuid || i} msg={msg} />
        ))}
        <div ref={bottomRef} />
      </div>

      {/* Disconnected overlay */}
      {!connected && (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none"
          style={{ background: 'hsl(var(--background) / 0.7)', backdropFilter: 'blur(2px)' }}
        >
          <div className="flex flex-col items-center gap-3" role="status" aria-live="polite">
            <div
              className="w-5 h-5 rounded-full animate-spin"
              style={{ border: '2px solid hsl(var(--accent) / 0.2)', borderTopColor: 'hsl(var(--accent))' }}
            />
            <span className="text-xs" style={{ color: 'hsl(var(--muted-foreground))' }}>
              {streamError.retryInfo
                ? `Retrying… ${streamError.retryInfo.attempt}/${streamError.retryInfo.maxRetries}`
                : 'connecting to agent server…'}
            </span>
            {streamError.error && (
              <span className="text-[10px]" style={{ color: 'hsl(var(--destructive))' }}>
                {streamError.error}
              </span>
            )}
            {/* Reconnect button — shown when retries are exhausted */}
            {!_state.es && streamError.error && (
              <button
                onClick={() => {
                  _state.streamError = null;
                  _state.retryInfo = null;
                  _state.stalled = false;
                  setStreamError({ error: null, retryInfo: null, stalled: false });
                  connect();
                }}
                className="pointer-events-auto px-3 py-1 rounded text-[11px] font-medium"
                style={{
                  background: 'hsl(var(--accent) / 0.15)',
                  border: '1px solid hsl(var(--accent) / 0.3)',
                  color: 'hsl(var(--accent-foreground))',
                  cursor: 'pointer',
                }}
              >
                Reconnect
              </button>
            )}
          </div>
        </div>
      )}

      {/* Stream error banner — shown while connected but experiencing issues */}
      {connected && (streamError.error || streamError.stalled) && (
        <div
          role="status"
          aria-live="polite"
          className="shrink-0 flex items-center gap-2 px-3 py-1.5 text-[11px]"
          style={{
            background: streamError.stalled ? 'hsl(45 93% 47% / 0.1)' : 'hsl(var(--destructive) / 0.1)',
            borderBottom: `1px solid ${streamError.stalled ? 'hsl(45 93% 47% / 0.2)' : 'hsl(var(--destructive) / 0.2)'}`,
            color: streamError.stalled ? 'hsl(45 93% 47%)' : 'hsl(var(--destructive))',
          }}
        >
          {streamError.stalled ? (
            <>
              <span>No data received for {STALL_TIMEOUT_MS / 1000}s — connection may be stalled.</span>
              <button
                onClick={() => {
                  // Force reconnect by closing and reopening. handle.close()
                  // does NOT invoke onClose, so mark the connection down
                  // explicitly — otherwise the status bar stays green during
                  // the reconnect gap and misreports a healthy connection.
                  if (_state.es) { _state.es.close(); _state.es = null; }
                  _state.connected = false;
                  if (_state.onConnectedChange) _state.onConnectedChange(false);
                  _state.streamError = null;
                  _state.retryInfo = null;
                  _state.stalled = false;
                  setStreamError({ error: null, retryInfo: null, stalled: false });
                  connect();
                }}
                className="ml-auto px-2 py-0.5 rounded text-[10px] font-medium"
                style={{
                  background: 'hsl(45 93% 47% / 0.15)',
                  border: '1px solid hsl(45 93% 47% / 0.3)',
                  cursor: 'pointer',
                }}
              >
                Reconnect
              </button>
            </>
          ) : (
            <span>{streamError.error}</span>
          )}
        </div>
      )}

      {/* Chat input */}
      <ChatInput
        onSend={handleSend}
        disabled={isWorking || !connected}
        placeholder={isWorking ? 'Working…' : 'Message Claude…'}
      />
    </div>
  );
}
