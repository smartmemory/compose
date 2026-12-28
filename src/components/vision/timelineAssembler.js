import { gateClosure } from '../../../lib/gate-state.js';
/**
 * timelineAssembler.js — Merge sessions, gates, and lifecycle data into
 * a sorted array of normalized timeline events.
 *
 * COMP-UX-11: Feature Event Timeline
 */
import { GATE_STEP_LABELS, LIFECYCLE_PHASE_LABELS } from './constants.js';
import { versionWords } from '../../../lib/work-version-words.js';

/**
 * @typedef {Object} TimelineEvent
 * @property {string} id
 * @property {string} timestamp - ISO 8601
 * @property {'phase'|'gate'|'session'|'iteration'|'error'} category
 * @property {string} title
 * @property {string|null} detail
 * @property {'info'|'success'|'warning'|'error'} severity
 * @property {string|null} sessionId
 * @property {Object|null} meta
 */

/**
 * Assemble a chronological timeline from persisted data sources.
 *
 * @param {Array|null} sessions - From GET /api/session/history
 * @param {Array|null} gates - From store, pre-filtered or will be filtered by itemId
 * @param {Object|null} currentItem - Tracker item with { id }
 * @returns {TimelineEvent[]}
 */
export function assembleTimeline(sessions, gates, currentItem) {
  const events = [];
  const itemId = currentItem?.id ?? null;

  // COMP-UI-AUDIT-FIXES-1 (row 20): the server records every transition in
  // item.lifecycle.phaseHistory (server/lifecycle-phase-history.js appendPhaseHistory:
  // from, to, outcome, timestamp, origin). That record is the source. Sessions are used
  // to infer a transition only for an item with no recorded history (legacy items).
  const recorded = Array.isArray(currentItem?.lifecycle?.phaseHistory) ? currentItem.lifecycle.phaseHistory : [];
  const inferFromSessions = recorded.length === 0;
  let prevPhase = null;
  recorded.forEach((entry, i) => {
    const to = entry.to ?? entry.phase ?? entry.step ?? null;
    const from = entry.from !== undefined ? entry.from : prevPhase;
    const timestamp = entry.timestamp ?? entry.enteredAt ?? null;
    prevPhase = to;
    if (!to || !timestamp) return;
    const severity = to === 'killed' ? 'error' : (entry.outcome === 'skipped' ? 'warning' : 'success');
    events.push({
      id: `phase-${itemId ?? 'item'}-${i}`,
      timestamp,
      category: 'phase',
      title: from ? `Phase: ${from} → ${to}` : `Phase: ${to}`,
      detail: [entry.outcome, entry.origin === 'backfill' ? 'backfilled' : null, versionWords(entry.version)].filter(Boolean).join(', ') || null,
      severity,
      sessionId: null,
      meta: { from, to, outcome: entry.outcome ?? null, origin: entry.origin ?? 'live' },
    });
  });

  if (Array.isArray(sessions)) {
    for (const session of sessions) {
      // Session start
      events.push({
        id: `session-start-${session.id}`,
        timestamp: session.startedAt,
        category: 'session',
        title: 'Session started',
        detail: session.source ? `Source: ${session.source}` : null,
        severity: 'info',
        sessionId: session.id,
        meta: { toolCount: session.toolCount, source: session.source },
      });

      // Session end
      if (session.endedAt) {
        events.push({
          id: `session-end-${session.id}`,
          timestamp: session.endedAt,
          category: 'session',
          title: `Session ended (${session.toolCount ?? 0} tools${session.errors?.length ? `, ${session.errors.length} error${session.errors.length > 1 ? 's' : ''}` : ''})`,
          detail: null,
          severity: 'info',
          sessionId: session.id,
          meta: { toolCount: session.toolCount, errorCount: session.errors?.length ?? 0 },
        });
      }

      // Errors from session
      if (Array.isArray(session.errors)) {
        for (let i = 0; i < session.errors.length; i++) {
          const err = session.errors[i];
          events.push({
            id: `error-${session.id}-${i}`,
            timestamp: err.timestamp || session.startedAt,
            category: 'error',
            title: err.message || `${err.type} error`,
            detail: err.tool ? `Tool: ${err.tool}` : null,
            severity: err.severity === 'error' ? 'error' : 'warning',
            sessionId: session.id,
            meta: { type: err.type, tool: err.tool },
          });
        }
      }

      // Phase transition inferred from phaseAtBind → phaseAtEnd (legacy items only, see above)
      if (inferFromSessions && session.phaseAtBind && session.phaseAtEnd && session.phaseAtBind !== session.phaseAtEnd) {
        // Place transition midway through the session
        const startMs = new Date(session.startedAt).getTime();
        const endMs = session.endedAt ? new Date(session.endedAt).getTime() : startMs;
        const midTs = new Date(startMs + (endMs - startMs) * 0.8).toISOString();
        events.push({
          id: `phase-${session.id}`,
          timestamp: midTs,
          category: 'phase',
          title: `Phase: ${session.phaseAtBind} → ${session.phaseAtEnd}`,
          detail: null,
          severity: 'success',
          sessionId: session.id,
          meta: { from: session.phaseAtBind, to: session.phaseAtEnd },
        });
      }
    }
  }

  if (Array.isArray(gates)) {
    const filtered = itemId ? gates.filter(g => g.itemId === itemId) : gates;
    for (const gate of filtered) {
      // Gate created
      if (gate.createdAt) {
        const label = GATE_STEP_LABELS[gate.stepId]
          ?? (gate.fromPhase && gate.toPhase
            ? `${LIFECYCLE_PHASE_LABELS[gate.fromPhase] ?? gate.fromPhase} → ${LIFECYCLE_PHASE_LABELS[gate.toPhase] ?? gate.toPhase}`
            : 'Gate created');
        events.push({
          id: `gate-created-${gate.id}`,
          timestamp: gate.createdAt,
          category: 'gate',
          title: label,
          detail: null,
          severity: 'info',
          sessionId: null,
          meta: { gateId: gate.id, fromPhase: gate.fromPhase, toPhase: gate.toPhase },
        });
      }

      // Gate resolved
      if (gate.resolvedAt && gate.outcome) {
        // Normalize both short-form (approve/revise/kill) and long-form (approved/revised/killed)
        const outcomeMap = { approve: 'approve', approved: 'approve', revise: 'revise', revised: 'revise', kill: 'kill', killed: 'kill' };
        const closed = gateClosure(gate);
        const normalized = outcomeMap[gate.outcome] || gate.outcome;
        const severityMap = { approve: 'success', revise: 'warning', kill: 'error' };
        const labelMap = { approve: 'approved', revise: 'revised', kill: 'killed' };
        events.push({
          id: `gate-resolved-${gate.id}`,
          timestamp: gate.resolvedAt,
          category: 'gate',
          title: closed ?? `Gate ${labelMap[normalized] || gate.outcome}`,
          detail: gate.comment || null,
          severity: closed ? 'info' : severityMap[normalized] || 'info',
          sessionId: null,
          meta: { gateId: gate.id, outcome: closed ? null : gate.outcome, comment: gate.comment },
        });
      }
    }
  }

  // Deduplicate by id (in case of merge with live events)
  const seen = new Set();
  const unique = [];
  for (const event of events) {
    if (!seen.has(event.id)) {
      seen.add(event.id);
      unique.push(event);
    }
  }

  // Sort ascending by timestamp
  unique.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  return unique;
}
