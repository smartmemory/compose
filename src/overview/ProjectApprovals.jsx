import React from 'react';
import { ChevronRight, ClipboardCheck } from 'lucide-react';
import { fmtAge } from '../components/cockpit/fleetLogic.js';

// Navigation only. The existing project-scoped publisher and review endpoint
// still decide what may be shown, read or answered. Never match on display text.
export function approvalFocus(workspaceId, row) {
  return JSON.stringify(['approval', workspaceId, row.kind, row.key, row.runId ?? row.flowId,
    row.stepId, row.round, row.sinceAt, row.textHash]);
}

// Render every source row, but only a unique gate can be a shortcut. Keep
// these rendering keys stable on reordering and out of the review protocol.
export function approvalEntries(rows) {
  const counts = new Map();
  const entries = rows.map(row => {
    const index = counts.get(row.key) ?? 0;
    counts.set(row.key, index + 1);
    return { row, key: JSON.stringify([row.key, index]) };
  });
  return entries.map(entry => ({ ...entry, unique: counts.get(entry.row.key) === 1 }));
}

function prompt(row) {
  return row.kind === 'compose-gate' && row.detail ? row.detail : row.title;
}

function description(row, sameName) {
  const compose = row.kind === 'compose-gate';
  const age = fmtAge(row.since);
  return [compose ? 'Compose' : 'Stratum', compose && row.detail && row.stepId,
    sameName && (row.runId ?? row.gateId), row.round > 0 && 'Round ' + row.round,
    age !== '?' && age + ' ago'].filter(Boolean).join(' · ');
}

// Only pending decisions placed here by waitingApprovals. Reviews of landed
// work and runs of unknown origin remain available from Decisions.
export function ProjectApprovals({ approvals, workspaceId, openApproval, place }) {
  const rows = approvals?.rows;
  if (!workspaceId || !rows?.length) return null;
  const names = new Set();
  const repeated = new Set();
  const choices = [];
  for (const { row, unique } of approvalEntries(rows)) {
    if (!unique) continue;
    const id = approvalFocus(workspaceId, row);
    const name = prompt(row);
    if (names.has(name)) repeated.add(name);
    names.add(name);
    choices.push({ row, id, name });
  }
  const render = ({ row, id, name }) => (
    <button type="button" key={id} data-focus={id} onClick={event => {
      event.currentTarget.focus({ preventScroll: true });
      openApproval(id);
    }}>
      <span><strong>{name}</strong><small>{description(row, repeated.has(name))}</small></span>
      <span className="review-link">Review <ChevronRight aria-hidden="true" /></span>
    </button>
  );
  const rest = choices.slice(2);
  return (
    <section className="decision-holds monitor-approvals" aria-label="Project approvals">
      <h2><ClipboardCheck aria-hidden="true" /> Ready for your review</h2>
      {choices.length !== rows.length && <p className="caution" role="status">
        A request was listed more than once. <button type="button" onClick={() => openApproval(null)}>Check Decisions</button>
      </p>}
      {!!choices.length && <div className="approval-shortcuts">
        {choices.slice(0, 2).map(render)}
        {!!rest.length && <details open={rest.some(item => item.id === place?.focus)}>
          <summary>{rest.length} more {rest.length === 1 ? 'approval' : 'approvals'}</summary>
          {rest.map(render)}
        </details>}
      </div>}
    </section>
  );
}
