/**
 * useFeatureBudget: the budget of one feature, from GET /api/lifecycle/budget (contracts/feature-budget.schema.json).
 * `budget` is null until it is known. `error` is a sentence when it cannot be read, never an empty budget.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getWorkspaceId, wsFetch } from '../../lib/wsFetch.js';
import { withComposeToken } from '../../lib/compose-api.js';
import { useVisionStore } from './useVisionStore.js';

// ── 1. The news that a budget may have changed ───────────────────────────────

export const FEATURE_BUDGET_EVENT = 'compose:feature-budget';
export const BUDGET_POLL_MS = 60_000;

/** Changes with the step of the build (money is spent in between) and with the rule for reaching a limit. */
export const budgetMark = (build, settings) => [
  build?.featureCode, build?.flowId, build?.startedAt, build?.status, build?.currentStepId, build?.stepNum, settings?.budget?.at_ceiling,
].join(' ');

/** Calls `read` when a limit was changed, and every minute while the page is visible. Returns the stop. */
export function onBudgetNews(read, everyMs = BUDGET_POLL_MS) {
  const heard = (event) => read(event.detail?.featureCode ?? null);
  const timer = setInterval(() => { if (document.visibilityState !== 'hidden') read(null); }, everyMs);
  window.addEventListener(FEATURE_BUDGET_EVENT, heard);
  return () => { clearInterval(timer); window.removeEventListener(FEATURE_BUDGET_EVENT, heard); };
}

// ── 2. Requests ──────────────────────────────────────────────────────────────

const UNREADABLE = 'The budget of this feature could not be read.';
const NOT_SAVED = 'This was not saved. What was set before still applies.';
const OTHER_PROJECT = 'Another project was opened. Nothing was saved, check the open project and try again.';

async function answerOf(response, fallback) {
  const body = await response.json().catch(() => null);
  if (response.ok && body?.money) return body;
  throw Object.assign(new Error(body?.error || fallback), { budget: body?.budget ?? null });
}

const readBudget = async (featureCode) =>
  answerOf(await wsFetch('/api/lifecycle/budget?featureCode=' + encodeURIComponent(featureCode)), UNREADABLE);

/** A new limit in dollars, or null to take it away. `revision` is the version the person saw. */
async function writeCeiling({ featureCode, usd, revision, expectedAttempt }) {
  const removes = usd === null;
  return answerOf(await wsFetch('/api/lifecycle/budget/ceiling', {
    method: removes ? 'DELETE' : 'PUT',
    headers: withComposeToken({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ featureCode, revision, expectedAttempt, ...(removes ? {} : { usd }) }),
  }), NOT_SAVED);
}

// ── 3. The hook ──────────────────────────────────────────────────────────────

const NOTHING = { budget: null, error: null };

/** `{budget, error, save}`. `save({usd, revision})` answers null when it is stored, else the sentence that says why not. */
export default function useFeatureBudget(featureCode) {
  const workspace = useVisionStore((s) => s.snapshotWorkspace);
  const mark = useVisionStore(s => budgetMark(s.activeBuild?.featureCode === featureCode
    ? s.activeBuild : s.otherBuilds?.find(build => build.featureCode === featureCode), s.settings));
  const place = JSON.stringify([workspace, featureCode]);
  const [state, setState] = useState({ place: null, ...NOTHING });
  const latest = useRef({ place, turn: 0 });
  latest.current.place = place;

  const settle = useCallback((next) => { if (latest.current.place === place) setState({ place, ...next }); }, [place]);
  const read = useCallback(async () => {
    const turn = ++latest.current.turn;
    const next = await readBudget(featureCode).then((budget) => ({ budget, error: null }), (e) => ({ budget: null, error: e.message || UNREADABLE }));
    if (turn === latest.current.turn) settle(next);
  }, [featureCode, settle]);

  useEffect(() => { read(); }, [read, mark]);
  useEffect(() => onBudgetNews((code) => { if (!code || code === featureCode) read(); }), [read, featureCode]);
  useEffect(() => { const box = latest.current; return () => { box.place = null; }; }, []);

  const save = useCallback(async ({ usd, revision, expectedAttempt }) => {
    if ((getWorkspaceId() ?? null) !== (workspace ?? null)) return OTHER_PROJECT;
    try {
      const budget = await writeCeiling({ featureCode, usd, revision, expectedAttempt });
      latest.current.turn += 1; // a read that was under way is older than this
      settle({ budget, error: null });
      return null;
    } catch (e) {
      if (e.budget?.money) { latest.current.turn += 1; settle({ budget: e.budget, error: null }); }
      return e.message || NOT_SAVED;
    }
  }, [workspace, featureCode, settle]);

  return { ...(state.place === place ? { budget: state.budget, error: state.error } : NOTHING), save, refresh: read };
}
