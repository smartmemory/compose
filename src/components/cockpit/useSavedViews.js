/**
 * useSavedViews.js: takes and opens the shell's part of a saved view (COMP-ROOM-PROJECT, R01). lib/savedViews.js keeps the views.
 *
 * Opening one moves the whole shell: address, filters, focus and selection. A view of another project opens nothing. A selected
 * item or focused feature is looked up once this project's records are here; one that is gone is said and nothing is opened instead.
 */
import { useCallback, useEffect, useState } from 'react';
import { parseUrl } from '../../../lib/url-state.js';
import { destinationTitle, useSuiteSearch } from '../../overview/destinations.js';
import { isViewKey, OVERVIEW_PAGE_LABELS, overviewPageFromSearch, viewTrailLabel } from '../../../lib/view-keys.js';
import { closeProjectGraph, openProjectGraph } from '../../lib/fleetProjects.js';
import { restorePlace, takePlace } from '../../lib/savedViews.js';
import { getWorkspaceId } from '../../lib/wsFetch.js';
import { useIdeaboxStore } from '../vision/useIdeaboxStore.js';
import { featureCodeResolves, itemFeatureCode } from './focusedFeature.js';
import { panesNow, restorePanes } from './PaneSwitcher.jsx';

const nameOf = (item) => itemFeatureCode(item) || item.title;

/** The name offered for what is on screen: the page, and the item that is open. */
export function suggestedName(view, search, item) {
  const page = view === 'first' ? OVERVIEW_PAGE_LABELS[overviewPageFromSearch(search)] : destinationTitle(view, search) ?? viewTrailLabel(view);
  return [page ?? 'View', item && nameOf(item)].filter(Boolean).join(' · ');
}

/**
 * @param place  what the shell shows: {workspace, root, view, items, ready, item, focus, phase, track, tracks, groups, panel}
 * @param set    the shell's own setters: {phase, track, tracks, groups, focus(code | null), select(id | null, panel), remount}
 * -> {take, open, suggest, notice, dismiss}
 */
export default function useSavedViews(place, set) {
  const search = useSuiteSearch();
  const { workspace, root, view, items, ready, item } = place;
  const [pending, setPending] = useState(null);
  const [notice, setNotice] = useState(null);
  const dismiss = useCallback(() => setNotice(null), []);

  const take = () => ({
    ...takePlace({ workspace, root, view }),
    shell: {
      selection: item ? { id: item.id, name: nameOf(item) } : null,
      panel: place.panel,
      focus: place.focus ?? null,
      phase: place.phase ?? null,
      track: place.track ?? null,
      tracks: place.tracks ? [...place.tracks] : null,
      groups: [...place.groups],
      ideas: useIdeaboxStore.getState().filters,
      panes: panesNow(),
    },
  });

  // Records of this project only: before they are here a missing item is not known to be missing.
  const settle = ({ name, selection, focus, panel }) => {
    const gone = [];
    if (focus && featureCodeResolves(items, focus)) set.focus(focus);
    else if (focus) gone.push(focus);
    if (selection && items.some((i) => i.id === selection.id)) set.select(selection.id, panel);
    else if (selection && !gone.includes(selection.name)) gone.push(selection.name);
    if (!gone.length) return;
    console.warn('[compose] a saved view names records that are gone:', gone.length);
    setNotice(`"${name}": ${gone.join(' and ')} ${gone.length > 1 ? 'are' : 'is'} no longer in this project. Nothing else was opened in its place.`);
  };

  const open = (saved) => {
    setPending(null);
    setNotice(null);
    if (!workspace || saved.workspace !== workspace || getWorkspaceId() !== workspace) {
      setNotice(`"${saved.name}" belongs to another project. Nothing was opened.`);
      return;
    }
    const url = new URL(window.location.pathname + saved.address, window.location.origin);
    const to = parseUrl(url.search, '', null);
    if (!isViewKey(to.view)) {
      setNotice(`"${saved.name}" names a page that no longer exists. Nothing was opened.`);
      return;
    }
    const shell = saved.shell ?? {};
    // 1. what the rooms read when they mount
    restorePlace(saved, root);
    restorePanes(shell.panes ?? []);
    if (shell.ideas) useIdeaboxStore.getState().updateFilters(shell.ideas);
    // 2. the address, one Back step, and everyone who follows it
    window.history.pushState(saved.reader ? { wikiReader: saved.reader } : null, '', url);
    const project = url.searchParams.get('project');
    if (project) openProjectGraph(project, url.searchParams.get('lane'));
    else closeProjectGraph();
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    // 3. the shell
    set.phase(shell.phase ?? null);
    set.track(shell.track ?? null);
    set.tracks(shell.tracks ? new Set(shell.tracks) : null);
    set.groups(new Set(shell.groups ?? []));
    set.focus(null);
    set.select(null);
    set.remount();
    const wanted = { workspace, name: saved.name, selection: shell.selection ?? null, focus: shell.focus ?? null, panel: shell.panel === true };
    if (!wanted.selection && !wanted.focus) return;
    if (ready) settle(wanted);
    else setPending(wanted);
  };

  useEffect(() => { setPending(null); setNotice(null); }, [workspace]);
  useEffect(() => {
    if (!pending || !ready || pending.workspace !== workspace) return;
    setPending(null);
    settle(pending);
  }, [pending, ready, workspace]); // eslint-disable-line react-hooks/exhaustive-deps

  return { take, open, notice, dismiss, suggest: suggestedName(view, search, item) };
}
