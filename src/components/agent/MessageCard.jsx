import React, { useState } from 'react';
import { buildDisposition, buildLabel } from '../../lib/buildDisposition.js';
import { TOOL_CATEGORY_COLORS } from '../vision/constants.js';
import StepOutcome from './StepOutcome.jsx';
import EntityLink from '../shared/EntityLink.jsx';
import ToolResultBlock from './ToolResultBlock.jsx';
import { formatCost as sharedFormatCost } from '../../lib/format-cost.js';
import { errorText } from '../../lib/sessionErrors.js';

/**
 * MessageCard — renders a single SDK message in the stream.
 *
 * Handled types:
 *   system/init       → session metadata header
 *   system/connected  → reconnect notice
 *   assistant         → text + tool_use content blocks
 *   user              → user prompt echo
 *   result            → completion summary (cost, turns, duration)
 *   error             → error banner
 *   tool_progress     → live tool execution ticker (collapsed by default)
 *   stream_event      → skipped (partial streaming events, too noisy)
 *   build telemetry   → compact labeled stream entries
 */

const TOOL_CATEGORIES = {
  Read: 'reading', Glob: 'searching', Grep: 'searching',
  Write: 'writing', Edit: 'writing', NotebookEdit: 'writing',
  Bash: 'executing', Task: 'delegating', Skill: 'delegating',
  WebFetch: 'fetching', WebSearch: 'searching',
  TodoRead: 'reading', TodoWrite: 'writing',
};

function toolColor(name) {
  return TOOL_CATEGORY_COLORS[TOOL_CATEGORIES[name] || 'thinking'];
}

function formatMs(ms) {
  if (!ms) return '';
  if (ms < 1000) return `${ms}ms`;
  const s = (ms / 1000).toFixed(1);
  return `${s}s`;
}

// COMP-COST-OWNER S2: one shared formatter. This surface hides the element when the
// cost is unknown, which is why it passes an empty unknown marker rather than '—'.
const formatCost = (usd) => sharedFormatCost(usd, { digits: 3, unknown: '' });

/** Collapsible JSON viewer for tool inputs */
function ToolInput({ input }) {
  const [open, setOpen] = useState(false);
  if (!input || Object.keys(input).length === 0) return null;

  // Show a short preview: first key's value truncated
  const firstKey = Object.keys(input)[0];
  const firstVal = String(input[firstKey] ?? '');
  const preview = firstVal.length > 60 ? firstVal.slice(0, 57) + '…' : firstVal;

  return (
    <div className="mt-1">
      <button
        onClick={() => setOpen(o => !o)}
        className="text-[10px] font-mono flex items-center gap-1"
        style={{ color: 'hsl(var(--muted-foreground))', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
      >
        <span style={{ opacity: 0.6 }}>{open ? '▾' : '▸'}</span>
        {!open && <span style={{ opacity: 0.6 }}>{firstKey}: {preview}</span>}
        {open && <span style={{ opacity: 0.6 }}>collapse</span>}
      </button>
      {open && (
        <pre
          className="mt-1 text-[10px] font-mono rounded p-2 overflow-x-auto"
          style={{
            background: 'hsl(var(--muted) / 0.4)',
            color: 'hsl(var(--muted-foreground))',
            maxHeight: '200px',
            overflowY: 'auto',
          }}
        >
          {JSON.stringify(input, null, 2)}
        </pre>
      )}
    </div>
  );
}

/** Renders a tool_use content block */
function ToolUseBlock({ block }) {
  const color = toolColor(block.name);
  return (
    <div
      className="rounded px-2 py-1.5 my-1"
      style={{ background: 'hsl(var(--muted) / 0.3)', borderLeft: `2px solid ${color}` }}
    >
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] font-semibold font-mono" style={{ color }}>
          {block.name}
        </span>
      </div>
      <ToolInput input={block.input} />
    </div>
  );
}

/** Renders an assistant message (text + tool_use blocks) */
function AssistantCard({ msg }) {
  const content = msg.message?.content ?? [];

  return (
    <div className="flex flex-col gap-1 py-1">
      {content.map((block, i) => {
        if (block.type === 'text') {
          return (
            <p key={i} className="text-sm leading-relaxed whitespace-pre-wrap" style={{ color: 'hsl(var(--foreground))' }}>
              {block.text}
            </p>
          );
        }
        if (block.type === 'tool_use') {
          // Attach tool result only to the last tool_use block to avoid duplication
          const isLastToolUse = !content.slice(i + 1).some(b => b.type === 'tool_use');
          return (
            <React.Fragment key={i}>
              <ToolUseBlock block={block} />
              {isLastToolUse && msg._toolResult && (
                <ToolResultBlock
                  summary={msg._toolResult.summary}
                  output={msg._toolResult.output}
                />
              )}
            </React.Fragment>
          );
        }
        return null;
      })}
    </div>
  );
}

/** Renders the result/completion message */
function ResultCard({ msg }) {
  const isError = msg.subtype !== 'success';
  const color = isError ? 'hsl(var(--destructive))' : 'hsl(var(--success, 142 60% 50%))';

  return (
    <div
      className="rounded px-3 py-2 text-xs font-mono flex items-center gap-3 flex-wrap"
      style={{ background: 'hsl(var(--muted) / 0.4)', borderLeft: `2px solid ${color}`, color }}
    >
      <span>{isError ? '✗ error' : '✓ done'}</span>
      {!isError && msg.num_turns != null && (
        <span style={{ color: 'hsl(var(--muted-foreground))' }}>{msg.num_turns} turn{msg.num_turns !== 1 ? 's' : ''}</span>
      )}
      {msg.duration_ms != null && (
        <span style={{ color: 'hsl(var(--muted-foreground))' }}>{formatMs(msg.duration_ms)}</span>
      )}
      {msg.total_cost_usd != null && (
        <span style={{ color: 'hsl(var(--muted-foreground))' }}>{formatCost(msg.total_cost_usd)}</span>
      )}
      {isError && msg.errors && (
        <span style={{ color: 'hsl(var(--destructive))' }}>{[msg.errors].flat().map(errorText).join('; ')}</span>
      )}
    </div>
  );
}

/** Renders a user message echo */
function UserCard({ msg }) {
  const text = typeof msg.message?.content === 'string'
    ? msg.message.content
    : msg.message?.content?.[0]?.text ?? '';

  if (!text || msg.isSynthetic) return null;

  return (
    <div className="flex justify-end py-1">
      <div
        className="rounded-lg px-3 py-2 text-sm max-w-[80%] whitespace-pre-wrap"
        style={{
          background: 'hsl(var(--accent) / 0.15)',
          color: 'hsl(var(--foreground))',
          border: '1px solid hsl(var(--accent) / 0.3)',
        }}
      >
        {text}
      </div>
    </div>
  );
}

/** Main message card dispatcher */
export default function MessageCard({ msg }) {
  // Skip noisy partial/streaming events (unless tagged verbose by COMP-OBS-SURFACE toggle)
  if (msg.type === 'stream_event') return null;
  if (!msg.verbose && msg.type === 'tool_progress') return null;
  if (!msg.verbose && msg.type === 'tool_use_summary') return null;

  // Verbose events — dimmed one-liner rendering
  if (msg.verbose) {
    const label = msg.type === 'tool_progress'
      ? `${msg.tool || 'tool'} · ${msg.elapsed != null ? msg.elapsed + 's' : ''}`
      : msg.summary || 'summary';
    const pill = msg.type === 'tool_progress' ? 'progress' : 'summary';
    return (
      <div style={{
        opacity: 0.6, fontSize: '10px', padding: '2px 0', paddingLeft: 4,
        borderLeft: '1px solid hsl(215 20% 20%)',
        color: 'hsl(var(--muted-foreground))',
        fontFamily: 'ui-monospace, monospace',
      }}>
        <span style={{
          color: 'hsl(210 40% 45%)',
          background: 'hsl(210 40% 45% / 0.1)',
          padding: '0 4px', borderRadius: 2, fontSize: '10px',
        }}>{pill}</span>{' '}
        {label}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'init') {
    return (
      <div className="text-[10px] uppercase tracking-wider py-1 flex gap-3 flex-wrap"
        style={{ color: 'hsl(var(--muted-foreground))', opacity: 0.6 }}>
        <span>session {msg.session_id?.slice(0, 8)}</span>
        <span>{msg.model}</span>
        <span>{msg.permissionMode}</span>
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'connected') {
    return (
      <div className="text-[10px] py-0.5" style={{ color: 'hsl(var(--muted-foreground))', opacity: 0.5 }}>
        reconnected · session {msg.sessionId?.slice(0, 8)}
      </div>
    );
  }

  // Build lifecycle events
  if (msg.type === 'system' && (msg.subtype === 'build_start' || msg.subtype === 'build_resume')) {
    const label = msg.subtype === 'build_resume' ? 'build resumed' : 'build started';
    return (
      <div className="text-[10px] uppercase tracking-wider py-1"
        style={{ color: 'hsl(var(--accent))', opacity: 0.8 }}>
        {label} -- {msg.featureCode && <EntityLink kind="feature" id={msg.featureCode} className="text-[length:inherit]" />}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'build_step') {
    return (
      <div className="text-[10px] uppercase tracking-wider py-1 flex gap-2"
        style={{ color: 'hsl(var(--muted-foreground))' }}>
        <span>step{Number.isFinite(msg.stepNum) && msg.totalSteps ? ` ${msg.stepNum}/${msg.totalSteps}` : ''}</span>
        <span className="font-mono">{msg.stepId}</span>
        <span style={{ opacity: 0.5 }}>{msg.agent}</span>
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'build_step_done') {
    return <StepOutcome msg={msg} mode="stream" />;
  }

  if (msg.type === 'system' && msg.subtype === 'build_gate') {
    return (
      <div className="text-[10px] uppercase tracking-wider py-1"
        style={{ color: 'hsl(38 90% 60%)' }}>
        gate -- {msg.stepId}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'build_gate_resolved') {
    const color = (msg.outcome === 'approved' || msg.outcome === 'approve')
      ? 'hsl(var(--success, 142 60% 50%))'
      : msg.outcome === 'revise'
        ? 'hsl(38 90% 60%)'
        : 'hsl(var(--destructive))';
    return (
      <div className="text-[10px] py-0.5"
        style={{ color, opacity: 0.8 }}>
        gate {msg.outcome} -- {msg.stepId}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'build_end') {
    const color = buildDisposition(msg) === 'review' ? 'hsl(38 90% 60%)' : msg.status === 'complete'
      ? 'hsl(var(--success, 142 60% 50%))'
      : 'hsl(var(--destructive))';
    return (
      <div className="text-[10px] uppercase tracking-wider py-1"
        style={{ color }}>
        build {buildLabel(msg)} -- {msg.featureCode && <EntityLink kind="feature" id={msg.featureCode} className="text-[length:inherit]" />}
        {msg.notes?.map((note) => <div key={note} className="normal-case tracking-normal" style={{ color: 'hsl(38 90% 60%)' }}>{note}</div>)}
      </div>
    );
  }

  if (msg.type === 'system' && (msg.subtype === 'build_paused' || msg.subtype === 'budget_warning')) {
    const paused = msg.subtype === 'build_paused';
    return (
      <div className="text-[10px] py-1" style={{ color: 'hsl(38 90% 60%)' }}>
        <span className="uppercase tracking-wider">{paused ? 'build paused' : 'budget'}</span>
        {msg.featureCode && <> -- <EntityLink kind="feature" id={msg.featureCode} className="text-[length:inherit]" /></>}
        {(msg.reason || msg.text) && <span className="normal-case"> {msg.reason || msg.text}</span>}
      </div>
    );
  }

  // Build telemetry events
  if (msg.type === 'system' && msg.subtype === 'step_usage') {
    const tokens = (msg.input_tokens ?? 0) + (msg.output_tokens ?? 0);
    return (
      <div className="text-[10px] py-0.5 flex gap-2 flex-wrap" style={{ color: 'hsl(var(--muted-foreground))' }}>
        <span className="uppercase tracking-wider">usage</span>
        <span className="font-mono">{msg.stepId}</span>
        <span>{tokens.toLocaleString()} tokens · {formatCost(msg.cost_usd)}</span>
        {msg.model && <span style={{ opacity: 0.6 }}>{msg.model}</span>}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'idea_suggestion') {
    return (
      <div className="text-[10px] py-0.5" style={{ color: 'hsl(var(--muted-foreground))' }}>
        <span className="uppercase tracking-wider">idea</span> -- {msg.text}
      </div>
    );
  }

  if (msg.type === 'system' && (msg.subtype === 'gate_tier_result' || msg.subtype === 'gate_tier_failed')) {
    const passed = msg.subtype === 'gate_tier_result' && msg.passed;
    const color = passed ? 'hsl(var(--success, 142 60% 50%))' : 'hsl(var(--destructive))';
    return (
      <div className="text-[10px] py-0.5" style={{ color }}>
        tier {msg.tierId} {passed ? 'passed' : 'failed'} -- {msg.stepId}
        {(msg.details || msg.summary) ? ` · ${msg.details || msg.summary}` : ''}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'gate_tier_summary') {
    const color = msg.passed ? 'hsl(var(--success, 142 60% 50%))' : 'hsl(var(--destructive))';
    return (
      <div className="text-[10px] py-0.5" style={{ color }}>
        gate tiers {msg.passed ? 'passed' : `failed at ${msg.tierThatFailed || 'unknown'}`}
        {' · '}{(msg.tiersRun || []).length} run
        {msg.costSaved > 0 ? ` · ${formatCost(msg.costSaved)} saved` : ''}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'qa_scope') {
    return (
      <div className="text-[10px] py-0.5" style={{ color: 'hsl(var(--muted-foreground))' }}>
        <span className="uppercase tracking-wider">QA scope</span>
        {' -- '}{(msg.affectedRoutes || []).length} affected · {(msg.adjacentRoutes || []).length} adjacent · {(msg.unmappedFiles || []).length} unmapped
        {msg.docsOnly ? ' · docs-only' : ''}
        {msg.reason ? ` · ${msg.reason}` : ''}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'test_review') {
    const color = msg.clean ? 'hsl(var(--success, 142 60% 50%))' : 'hsl(38 90% 60%)';
    return (
      <div className="text-[10px] py-0.5" style={{ color }}>
        test review {msg.clean ? 'clean' : `${(msg.findings || []).length} finding${(msg.findings || []).length === 1 ? '' : 's'}`}
        {msg.summary ? ` -- ${msg.summary}` : ''}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'health_score') {
    const color = msg.score >= 80 ? 'hsl(var(--success, 142 60% 50%))' : msg.score >= 60 ? 'hsl(38 90% 60%)' : 'hsl(var(--destructive))';
    return (
      <div className="text-[10px] py-0.5" style={{ color }}>
        health {msg.score}/100{(msg.missing || []).length > 0 ? ` · ${(msg.missing || []).length} signal${msg.missing.length === 1 ? '' : 's'} missing` : ''}
      </div>
    );
  }

  if (msg.type === 'system' && msg.subtype === 'capability_violation') {
    const color = msg.severity === 'warning' ? 'hsl(38 90% 60%)' : 'hsl(var(--destructive))';
    return (
      <div className="text-[10px] py-0.5" style={{ color }}>
        capability {msg.severity || 'violation'} -- {msg.stepId} · {msg.agent}: {msg.detail}
      </div>
    );
  }

  if (msg.type === 'buildStreamEvent' && msg.event) {
    return (
      <div className="text-[10px] py-0.5 flex gap-2 flex-wrap" style={{ color: 'hsl(var(--muted-foreground))' }}>
        <span className="uppercase tracking-wider">{msg.event.kind}</span>
        <span className="font-mono">{msg.event.step_id}</span>
        {msg.event.metadata?.detail && <span>{msg.event.metadata.detail}</span>}
      </div>
    );
  }

  if (msg.type === 'assistant') {
    return <AssistantCard msg={msg} />;
  }

  if (msg.type === 'user') {
    return <UserCard msg={msg} />;
  }

  if (msg.type === 'result') {
    return <ResultCard msg={msg} />;
  }

  if (msg.type === 'error') {
    return (
      <div className="text-xs rounded px-2 py-1.5 font-mono"
        style={{ background: 'hsl(var(--destructive) / 0.1)', color: 'hsl(var(--destructive))', borderLeft: '2px solid hsl(var(--destructive))' }}>
        {msg.message}
      </div>
    );
  }

  // Unhandled message types — render as collapsed JSON in dev
  return null;
}
