/**
 * BudgetLimits.jsx: the warning that a feature is at its limit, among the alerts of the header.
 *
 * It stays while its cause stays: the rows are what GET /api/lifecycle/budget/limits answers, read again after each change of
 * a limit, at each step of a build and every minute. A read that fails is said ("feature limits" unavailable), never "no limits".
 */
import { useEffect, useRef } from 'react';
import { getWorkspaceId, wsFetch } from '../../lib/wsFetch.js';
import { attentionSink } from '../cockpit/subappHost.js';
import { BUDGET_POLL_MS, budgetMark, onBudgetNews } from './useFeatureBudget.js';

export const LIMITS_SOURCE = 'feature-limits';
export const LIMITS_LABEL = 'feature limits';

/** One row of the alerts per feature at its limit (contracts/subapp-host.schema.json, inboxRow). */
export function limitRows(limits, workspaceId) {
  return limits.map(({ featureCode, title, text, stops }) => ({
    key: `limit:${encodeURIComponent(workspaceId)}/${encodeURIComponent(featureCode)}`,
    kind: 'feature-limit',
    severity: stops ? 'critical' : 'warn',
    title: `${stops ? 'No new step starts' : 'Limit reached'}: ${title || featureCode}`,
    detail: text,
    sourceLabel: 'feature budget',
    action: 'feature-budget',
    limitRef: { workspaceId, featureCode },
  }));
}

async function readLimits() {
  const response = await wsFetch('/api/lifecycle/budget/limits');
  const body = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(body?.limits)) throw new Error(body?.error || `HTTP ${response.status}`);
  return body.limits;
}

/** Publishes the limits of the open project for as long as it is open. */
export default function useBudgetLimits({ workspaceId, activeBuild, settings, sink = attentionSink, everyMs = BUDGET_POLL_MS }) {
  const again = useRef(null);
  useEffect(() => {
    if (!workspaceId) return undefined;
    let turn = 0;
    const read = async () => {
      const mine = ++turn;
      const current = () => mine === turn && getWorkspaceId() === workspaceId;
      if (!current()) return;
      try {
        const limits = await readLimits();
        if (current()) sink.publish(LIMITS_SOURCE, limitRows(limits, workspaceId), { scope: workspaceId });
      } catch (e) {
        if (!current()) return;
        console.warn('[budget] WARNING the limits of the features could not be read, the last known warnings stay:', e.message);
        sink.publish(LIMITS_SOURCE, null, { unavailable: LIMITS_LABEL, scope: workspaceId });
      }
    };
    again.current = read;
    read();
    const stop = onBudgetNews(read, everyMs);
    return () => { turn = NaN; again.current = null; stop(); sink.retire(LIMITS_SOURCE); };
  }, [workspaceId, sink, everyMs]);

  const mark = budgetMark(activeBuild, settings);
  const seen = useRef(mark);
  useEffect(() => {
    if (seen.current === mark) return;
    seen.current = mark;
    again.current?.();
  }, [mark]);
}
