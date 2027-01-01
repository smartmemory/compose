// Navigation belongs to the existing roadmap address. Back also restores the triggering control.
import React, { useEffect, useLayoutEffect, useState } from 'react';
import { mapPosition, restoreMapPosition, visitPlace, watchMapVisit } from './mapPosition.js';
import { pushHistoryUrl } from './historyLinks.js';
import { wsFetch } from '../../../lib/wsFetch.js';

const keys = [
  'tab',
  'draft',
  'proposal',
  'proposalRevision',
  'against',
  'forecast',
  'branch',
  'topology',
  'maps',
  'peers',
  'fromInitiative',
  'batch',
  'reviewShortlist',
  'record',
  'kept',
  'member',
  'match',
  'part',
  'check',
  'bucket',
  'query',
  'items',
  'offset',
  'critical',
  'measure',
  'panel',
  'left',
  'right',
  'family',
  'decision',
  'assumed',
  'settled',
  'effortGaps',
  'stage',
  'mode',
  'selection',
  'picks',
  'cohort',
  'width',
  'simulation',
  'machineSlots',
  'waveBase',
  'wave',
  'project',
  'watch',
  'cluster',
  'center',
  'lens',
  'source',
  'dest',
  'scale',
  'drawing',
  'find',
  'group',
  'recordGroup',
  'recordType',
  'q',
  'status',
  'item',
  'target',
  'rows',
  'page',
  'event',
  'since',
  'until',
  'compare',
  'plan',
  'old',
  'recent',
  'feature',
  'planOwner',
  'planVersion',
];
export function readState(workspace) {
  const p = new URLSearchParams(location.search);
  if (p.get('rm') !== workspace) return {};
  return Object.fromEntries(keys.map((k) => [k, p.get('rm_' + k) || '']));
}

/** Put back the scroll, the open dialog's scroll and the focus that `leavePlace` noted. */
export function restorePlace(root, place) {
  if (!root || !place) return;
  restoreMapPosition(root, place.map);
  if (place.scroll != null) root.scrollTop = place.scroll;
  const dialog = root.querySelector('dialog[open]');
  if (dialog && place.dialogScroll != null) dialog.scrollTop = place.dialogScroll;
  const dependents = (dialog ?? root).querySelector('.rc-impact-list');
  if (dependents && place.impactScroll != null) dependents.scrollTop = place.impactScroll;
  const results = root.querySelector('.lp-list');
  if (results && place.pathScroll != null) results.scrollTop = place.pathScroll;
  if (place.key)
    [...(dialog ?? root).querySelectorAll('[data-rm]')]
      .find((el) => el.dataset.rm === place.key)
      ?.focus({ preventScroll: true });
}

/** Note where the reader is on the entry about to be left, for this room or another one. */
const readerFocus = new WeakMap();
export function leavePlace(root, workspace) {
  writePlace({
    workspace,
    tab: new URLSearchParams(location.search).get('rm_tab') ?? '',
    scroll: root.scrollTop,
    pathScroll: root.querySelector('.lp-list')?.scrollTop,
    map: mapPosition(root),
    dialogScroll: root.querySelector('dialog[open]')?.scrollTop,
    impactScroll: root.querySelector('.rc-impact-list')?.scrollTop,
    key: root.contains(document.activeElement) ? document.activeElement?.dataset.rm : readerFocus.get(root),
  });
}

// Tool buttons and search push their own URLs before React unmounts the reader.
export function pushReaderVisit(search, workspace) {
  const root = globalThis.document?.querySelector('.room-content .rr');
  if (root) leavePlace(root, workspace);
  pushHistoryUrl(search);
}

function writePlace(reader) {
  try {
    history.replaceState({ ...history.state, reader }, '');
  } catch (error) {
    // A denied history write must not break unmounting or block the trip.
    console.warn('Could not save the roadmap reading position.', error);
  }
}

export function useRoute(workspace, root, entry) {
  const loadRoute = () => {
    const route = readState(workspace);
    if (entry === 'tree' && !route.tab) route.tab = 'list';
    if (entry === 'graph' && !route.scale) route.scale = 'features';
    return route;
  };
  const [route, setRoute] = useState(loadRoute);
  const initial = React.useRef(entry);
  useEffect(() => {
    if (initial.current === entry) return;
    initial.current = entry;
    // A history traversal already has the destination URL, including its exact subview.
    if (new URLSearchParams(location.search).get('view') === entry) {
      setRoute(loadRoute());
      return;
    }
    setRoute((previous) => ({
      ...previous,
      tab: entry === 'tree' ? 'list' : 'network',
      group: previous.tab === 'history' ? previous.recordGroup : previous.group,
      recordGroup: '',
      item: ['work', 'activity'].includes(previous.tab)
        ? previous.watch || previous.item
        : previous.item || (previous.tab === 'history' ? previous.feature : ''),
      find: '',
      scale: entry === 'graph' ? 'features' : 'overview',
      center: '',
      lens: '',
      cluster: entry === 'graph' ? previous.cluster : '',
    }));
  }, [entry]);
  useEffect(() => {
    // A navigation button takes focus before its click. Keep the last control
    // inside this reader, scoped to this mounted workspace, for the return trip.
    const remember = ({ target }) => {
      if (root.current?.contains(target)) readerFocus.set(root.current, target.closest('[data-rm]')?.dataset.rm);
    };
    const onPop = () => setRoute(loadRoute());
    document.addEventListener('focusin', remember);
    window.addEventListener('popstate', onPop);
    return () => {
      document.removeEventListener('focusin', remember);
      window.removeEventListener('popstate', onPop);
    };
  }, [workspace, root, entry]);

  // Apply only after the destination rendered. An animation frame requested
  // inside popstate can run while the short page we just left is still visible.
  useLayoutEffect(() => {
    const place = visitPlace(history.state?.reader);
    const el = root.current;
    const sameWorkspace = !place?.workspace || place.workspace === workspace;
    const sameTab = place?.tab == null || place.tab === (route.tab ?? '');
    const here = sameWorkspace && sameTab ? place : null;
    restorePlace(el, here);
    return watchMapVisit(el, visit => writePlace({ ...here, visit }), () => leavePlace(el, workspace));
  }, [route, workspace, root, entry]);

  function go(changes, replace = false) {
    const url = new URL(location.href);
    url.searchParams.set('rm', workspace);
    const updated = { ...route, ...changes };
    // Closing the record or changing comparison sources ends a record-specific map.
    if (changes.record === '' && ['direct', 'needs', 'impact'].includes(updated.topology))
      updated.topology = 'all';
    for (const key of keys) {
      if (updated[key]) url.searchParams.set('rm_' + key, updated[key]);
      else url.searchParams.delete('rm_' + key);
    }
    const { reader, ...rest } = history.state ?? {};
    if (!replace) leavePlace(root.current, workspace);
    history[replace ? 'replaceState' : 'pushState'](rest, '', url);
    setRoute(updated);
    if (changes.tab) window.dispatchEvent(new Event('compose:reader-place'));
    if (changes.tab || ('offset' in changes && !replace) || 'page' in changes || changes.target) root.current.scrollTop = 0;
  }
  return [route, go];
}

// Never display a previous response while a new workspace, document or revision is loading.
export function useRead(workspace, path) {
  return useWorkspaceRead(workspace, path == null ? null : '/api/roadmap/reader' + path);
}

export function useWorkspaceRead(workspace, path, attempt = 0) {
  const [result, set] = useState({});
  const key = JSON.stringify([workspace, path, attempt]);
  useEffect(() => {
    if (!workspace || path == null) { set({}); return; }
    const controller = new AbortController();
    async function load() {
      const res = await wsFetch(path, {
        headers: { 'X-Compose-Workspace-Id': workspace },
        signal: controller.signal,
      });
      if (!res.ok && path.startsWith('/api/research/proposals')) {
        if (res.status === 404) throw Error('This proposal or revision is unavailable in this workspace.');
        if (res.status === 409) throw Error('This proposal could not be verified. Check the saved record before editing.');
        throw Error('The proposal store could not be read. Check the connection or the project records and retry.');
      }
      if (res.status === 503 && (await res.json().catch(() => null))?.code === 'PORTFOLIO_SOURCE_CONFIG')
        throw new Error('Check COMPOSE_ROADMAP_SOURCES and restart the local server. Your local roadmap is still available.');
      if (res.status === 409 && path.startsWith('/api/roadmap/reader?')) {
        const issue = await res.json().catch(() => null);
        if (issue?.code === 'FILING_INTERRUPTED') {
          if (!controller.signal.aborted) set({ key, error: issue.error, recovery: issue.recovery });
          return;
        }
      }
      if (res.status === 404) {
        const none = await res.json().catch(() => null);
        if (none?.code === 'NO_ROADMAP') { if (!controller.signal.aborted) set({ key, none: none.error }); return; }
      }
      if (!res.ok)
        throw new Error(
          res.status === 410
            ? 'This held reading has expired or is unavailable in this workspace. Hold a new reading in Dependencies.'
            : res.status === 409
              ? (path.startsWith('/api/ideabox/') ? 'Source changed. Refresh Ideas.' : 'Source changed. Reload the roadmap.')
              : 'Source unavailable in this workspace.',
        );
      const data = await res.json();
      if (!controller.signal.aborted) set({ key, data });
    }
    load().catch((e) => {
      if (!controller.signal.aborted) {
        const offline = path.startsWith('/api/research/proposals') && e instanceof TypeError;
        set({ key, error: offline ? 'Could not reach the proposal store. Check the connection and try again.' : e.message });
      }
    });
    return () => controller.abort();
  }, [workspace, path, key]);
  return result.key === key ? result : {};
}
