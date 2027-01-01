// Presentation is separate from the public view keys and their saved aliases.
import { useSyncExternalStore } from 'react';
import {
  Activity, BookOpen, Boxes, CalendarDays, ChartColumn, ClipboardCheck, ClipboardList,
  FolderOpen, Gauge, GitBranch, GitFork, History, Inbox, Layers, Library, Lightbulb, ListChecks,
  Map, MessageSquare, Package, RotateCcw, Settings, Workflow,
} from 'lucide-react';
import { buildUrl } from '../../lib/url-state.js';
import { GEAR_VIEW, OVERVIEW_PAGE_LABELS, ROOMS, roomEntryView } from '../../lib/view-keys.js';
import { pushReaderVisit } from '../components/roadmap/reader/useReader.js';
import { historyUrl } from '../components/roadmap/reader/historyLinks.js';

const groups = [
  { group: 'Operations', items: [
    { aliases: ['Overview', 'Briefing'], page: 'home', icon: Activity },
    { aliases: ['Work', 'Overview: Work', 'Storylines'], page: 'work', icon: Layers },
    { label: 'Review', room: 'review', icon: ClipboardCheck },
    { aliases: ['Capacity', 'Overview: Capacity'], page: 'capacity', icon: Gauge },
    { label: 'Learning', aliases: ['Process'], view: 'process', icon: ChartColumn },
  ] },
  { group: 'Lifecycle', items: [
    { aliases: ['Project home', 'Dashboard'], room: 'home', icon: FolderOpen },
    { aliases: ['Ideabox'], room: 'ideas', icon: Lightbulb },
    { label: 'Product planning', view: 'roadmap-map', tab: 'grooming', icon: ClipboardList },
    { label: 'Roadmap', room: 'roadmap', icon: Map },
    { label: 'Dependencies', page: 'plan', icon: GitFork },
    { label: 'History', view: 'roadmap-map', tab: 'history', icon: History },
    { aliases: ['Build'], room: 'build', icon: Package },
    { label: 'Learning loop', view: 'process', tab: 'lessons', icon: RotateCcw },
  ] },
  { group: 'Applications', items: [
    { label: 'Stratum', view: 'stratum', icon: Workflow },
    { label: 'Cadence', view: 'cadence', icon: ChartColumn },
    { label: 'Wiki', view: 'wiki', icon: BookOpen },
    { label: 'Agent workspace', aliases: ['Sessions'], view: 'sessions', tab: 'sessions', icon: MessageSquare },
  ] },
  { group: 'Tools', items: [
    { label: 'Day', room: 'day', icon: CalendarDays },
    { label: 'Decisions', page: 'review', icon: Inbox },
    { label: 'Queue', page: 'queue', icon: ListChecks },
    { label: 'Fleet tools', room: 'fleet', icon: GitBranch },
    { label: 'Library', room: 'library', icon: Library },
    { label: 'Settings', room: 'settings', icon: Settings },
    { label: 'All rooms', action: 'rooms', icon: Boxes },
  ] },
];

export const pageTitles = OVERVIEW_PAGE_LABELS;
export const destinations = groups.map(({ group, items }) => ({
  group,
  items: items.map(item => ({
    ...item,
    label: pageTitles[item.page] ?? ROOMS.find(room => room.key === item.room)?.label ?? item.label,
  })),
}));

const choices = destinations.flatMap(group => group.items);

export function destinationTitle(view, search) {
  const params = new URLSearchParams(search);
  if (view === 'sessions' && params.get('pane') === 'fleet') return ROOMS.find(room => room.key === 'fleet').label;
  return choices.find(item => atDestination(item, view, params))?.label;
}

// Use the same entry behavior from the palette and the navigation rail.
// The dedicated application and learning destinations have their own entries.
export function enterDestination(item, shell, navigate, activeView) {
  const { room } = item;
  const workspace = shell?.workspaceId;
  if (!room) return openDestination(item, workspace, navigate);
  if (room === GEAR_VIEW) return navigate(room);
  if (room === 'roadmap' && activeView === 'roadmap-map' && new URLSearchParams(window.location.search).has('rm_tab') && workspace) {
    return openDestination({ view: activeView, tab: 'overview' }, workspace, navigate);
  }
  const last = shell?.lastByRoom?.[room];
  if (room === 'fleet' && !['ops', 'usage'].includes(last)) {
    return openDestination({ view: 'sessions', tab: 'fleet' }, workspace, navigate);
  }
  return navigate(roomEntryView(room, shell?.availability, last));
}

// Readers can move within a mounted room without changing the active view.
function subscribe(update) {
  window.addEventListener('popstate', update);
  window.addEventListener('compose:reader-place', update);
  return () => {
    window.removeEventListener('popstate', update);
    window.removeEventListener('compose:reader-place', update);
  };
}
export function useSuiteSearch() {
  return useSyncExternalStore(subscribe, () => window.location.search, () => '');
}

export function atDestination(item, activeView, params) {
  if (!item.view || activeView !== item.view) return false;
  if (item.view === 'roadmap-map') {
    if (params.has('node') || params.has('open') || params.get('rmTools') === 'map') return false;
    return params.get('rm_tab') === item.tab;
  }
  if (item.view === 'process') return (params.get('learnSection') || undefined) === item.tab;
  if (item.view === 'sessions') return (params.get('pane') ?? 'sessions') === item.tab;
  return true;
}

// A specific destination can be in the already-mounted room. Push one complete address, as for a search result.
export function openDestination({ view, tab }, workspace, navigate) {
  if (!tab && view !== 'process') return navigate(view);
  const search = window.location.search;
  const url = view === 'roadmap-map' ? historyUrl(search, { workspace }) :
    buildUrl({ view, pane: view === 'sessions' ? tab : null, unit: null, ribbonHash: '' }, search);
  const params = new URLSearchParams(url);
  if (view === 'roadmap-map') {
    const source = new URLSearchParams(search);
    if (source.get('rm') === workspace) {
      for (const key of ['rm_item', 'rm_project', 'rm_target']) {
        if (source.has(key)) params.set(key, source.get(key));
      }
    }
    if (tab === 'overview') params.delete('rm_tab');
    else params.set('rm_tab', tab);
  }
  if (view === 'process') {
    for (const key of ['learnSection', 'lessonsLane', 'lessonsTrend', 'modelComparisons']) params.delete(key);
    if (tab) params.set('learnSection', tab);
  }
  const target = '?' + params;
  if (target === search) return;
  pushReaderVisit(target, workspace);
  window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  // Standalone embedding hosts may use a controlled view instead of the URL.
  if (view === 'sessions' && tab === 'fleet') navigate?.(view);
}
