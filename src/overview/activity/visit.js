import { readFlow, writeFlow } from '../../../lib/flow-location.js';
import { buildUrl } from '../../../lib/url-state.js';
import { pushUrl } from '../place.js';

// The interval is shareable. A copied link always opens paused.
const day = 86_400_000;
export function recent(duration = day) {
  const until = Date.now() + 1;
  return { from: until - duration, until, recent: true };
}

export function visitFlow(workspace, range, { live = false, origin } = {}) {
  const next = writeFlow(buildUrl({ view: 'first', unit: null, ribbonHash: '' }, location.search), { ...range, workspace });
  // Refining a Monitor replay stays on its entry. Both Back and the explicit
  // return button then lead to the chart, even after widening an empty interval.
  const current = readFlow(location.search);
  const refine = !origin && current?.workspace === workspace && !current.inspect &&
    history.state?.flowView?.origin === 'Monitor';
  if (!refine) pushUrl(next);
  const { replayReturn, ...state } = history.state || {};
  const flowView = { startLive: live, origin: refine ? 'Monitor' : origin,
    recent: !!range.recent, interval: [range.from, range.until] };
  history.replaceState({ ...state, flowView }, '', next);
  window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
}

export function updateFlow(change) {
  history.replaceState({ ...history.state, flowView: { ...history.state?.flowView, ...change } }, '');
}

export function inspectAttempt(visit, event) {
  pushUrl(writeFlow(location.search, { ...visit, event, inspect: true }));
  updateFlow({ attemptBack: true });
  window.dispatchEvent(new Event('compose:reader-place'));
}

export function returnToMap(visit) {
  if (history.state?.flowView?.attemptBack) return history.back();
  history.replaceState(history.state, '', writeFlow(location.search, { ...visit, inspect: false }));
  window.dispatchEvent(new Event('compose:reader-place'));
}
