// COMP-ROOM-ROADMAP, flow 118: the ways between Overview, roadmap History and Learning. Both ends name a period of local days.
//
// 1. A period: readPeriod, within, periodLabel
// 2. The addresses: historyUrl, learningUrl
// 3. Going there: openHistory, openLearning
import { buildUrl } from '../../../../lib/url-state.js';

// ---- 1. A period ------------------------------------------------------------------------------------------------------------
const FROM = 'learnFrom';
const TO = 'learnTo';
const date = (text) => {
  const [y, m, d] = /^\d{4}-\d{2}-\d{2}$/.test(text ?? '') ? text.split('-').map(Number) : [];
  const at = new Date(y, m - 1, d);
  return at.getMonth() === m - 1 && at.getDate() === d ? at : null;
};

/** The period an address asks Learning for, null when it names none. One open end stays open. */
export function readPeriod(search) {
  const params = new URLSearchParams(search ?? '');
  const [from, to] = [FROM, TO].map((key) => (date(params.get(key)) ? params.get(key) : ''));
  return (from || to) && !(from && to && from > to) ? { from, to } : null;
}
export const within = (period, day) => !period || ((!period.from || day >= period.from) && (!period.to || day <= period.to));

const said = (text) => date(text).toLocaleDateString(undefined, { dateStyle: 'medium' });
export function periodLabel({ from, to }) {
  if (from && to) return from === to ? said(from) : said(from) + ' to ' + said(to);
  return from ? 'From ' + said(from) : 'Up to ' + said(to);
}

// ---- 2. The addresses -------------------------------------------------------------------------------------------------------
/** The Learning address for a period; null takes the period out and keeps the rest. */
export function learningUrl(search, period) {
  const params = new URLSearchParams(buildUrl({ view: 'process', pane: null, ribbonHash: '' }, search));
  params.delete(FROM);
  params.delete(TO);
  if (period?.from) params.set(FROM, period.from);
  if (period?.to) params.set(TO, period.to);
  return '?' + params;
}

// A new task starts from a clean reader address. Preserve the surrounding app state.
function readerParams(search, workspace, tab) {
  const old = new URLSearchParams(search);
  for (const key of [...old.keys()]) if (/^rm(_|Tools$|$)/.test(key)) old.delete(key);
  const params = new URLSearchParams(buildUrl({ view: 'roadmap-map', pane: null, ribbonHash: '', node: null, open: [], unit: null }, old.toString()));
  params.set('rm', workspace);
  params.set('rm_tab', tab);
  return params;
}

/** Inspect the exact target and its prerequisites, without prior filters. */
export function pathUrl(search, workspace, target) {
  const params = readerParams(search, workspace, 'lanes');
  params.set('rm_target', target);
  params.set('rm_item', target);
  return '?' + params;
}

/** Roadmap History for a feature or period, optionally with a change opened. An older roadmap place in the address is not carried in. */
export function historyUrl(search, { workspace, period, event, feature }) {
  const params = readerParams(search, workspace, 'history');
  if (feature) params.set('rm_feature', feature);
  if (period?.from) params.set('rm_since', period.from);
  if (period?.to) params.set('rm_until', period.to);
  if (event) params.set('rm_event', event);
  return '?' + params;
}

// ---- 3. Going there ---------------------------------------------------------------------------------------------------------
// The whole address is written before the room changes, so the shell finds it in place and adds no second Back step.
const LEFT = 'learningPlace';
export function pushHistoryUrl(url) {
  const { reader, roomReturn, wikiReader, ovPlace, [LEFT]: left, ...state } = window.history.state ?? {};
  window.history.pushState(state, '', window.location.pathname + url);
}
export function openHistory(target, openView, write = pushHistoryUrl) {
  write(historyUrl(window.location.search, target));
  openView('roadmap-map');
}
export function openLearning(period, openView) {
  pushHistoryUrl(learningUrl(window.location.search, period));
  openView('process');
}

/** Learning notes its period, scroll and focus on the entry it leaves, so Back shows the same page again. */
export function leaveLearning(period, scroll, focus) {
  window.history.replaceState({ ...window.history.state, [LEFT]: { scroll, focus } }, '',
    window.location.pathname + learningUrl(window.location.search, period));
}
/** Taken once: a reload later starts at the top as usual. */
export function takeLearningPlace() {
  const { [LEFT]: place, ...state } = window.history.state ?? {};
  if (place) window.history.replaceState(state, '');
  return place ?? null;
}
