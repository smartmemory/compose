/** V2.0 compatibility floor. Source-only. Runtime registry additions are allowed. */
import assert from 'node:assert/strict';
import { VIEW_KEYS, overviewPageFromSearch, resolveStoredView, resolveDefaultView } from '../../../lib/view-keys.js';
import { parseUrl, buildUrl } from '../../../lib/url-state.js';

const baseline = ['dashboard', 'graph', 'tree', 'ideabox', 'ops', 'stratum', 'cadence', 'wiki', 'usage',
  'settings', 'pipeline', 'pipeline-editor', 'sessions', 'build-history', 'validate', 'qa-scope', 'decisions',
  'gates', 'journal', 'design', 'process', 'day', 'roadmap-map', 'first'];
const panes = { sessions: ['sessions', 'fleet'], wiki: ['search', 'graph', 'area', 'feature', 'decisions', 'sources', 'ledger', 'full'] };
for (const view of baseline) {
  assert.ok(VIEW_KEYS.includes(view), view);
  const original = '?view=' + view + '&unit=ONE%2F7&project=DEMO';
  const state = parseUrl(original);
  assert.equal(state.view, view);
  assert.equal(state.unit, 'ONE/7');
  const rebuilt = buildUrl(state, original);
  assert.deepEqual(parseUrl(rebuilt), state);
  assert.equal(new URLSearchParams(rebuilt).get('project'), 'DEMO');
  assert.equal(resolveStoredView(view).view, view);
  assert.equal(resolveDefaultView(view, VIEW_KEYS).view, view);
}
for (const [view, names] of Object.entries(panes)) for (const pane of names) {
  assert.equal(parseUrl(buildUrl({ view, pane })).pane, pane);
}
for (const view of ['roadmap-map', 'tree', 'graph']) {
  const source = '?view=' + view + '&node=feature:DEMO:7&open=block:PLAN&open=feature:DEMO:7';
  const state = parseUrl(source);
  assert.deepEqual(state.node, { level: 'feature', id: 'DEMO:7' });
  assert.equal(state.open.length, 2);
  assert.deepEqual(parseUrl(buildUrl(state)), state);
}
const aliases = { briefing: 'home', map: 'plan', storylines: 'work' };
for (const [old, current] of Object.entries(aliases)) assert.equal(overviewPageFromSearch('?tab=' + old), current);
assert.equal(parseUrl('?view=docs').view, 'wiki');
assert.equal(parseUrl('?view=missing').view, null);
console.log('24 view keys, 10 panes, 3 map round-trips, 4 aliases and one unknown destination passed.');
