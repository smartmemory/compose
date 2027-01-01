/**
 * view-keys.js — the one list of cockpit view keys (COMP-AUDIT-17).
 *
 * Shared by `server/settings-store.js` (which validates `ui.defaultView`), the
 * cockpit shell (`src/App.jsx`), the Settings picker and the tests. It lives in
 * `lib/` because the published package ships `lib/**` and not `src/**`.
 * Pure: no React, no Node-only APIs.
 *
 * Availability is three-valued: `unknown` (the check is still in flight),
 * `yes` or `no`. A decision made on load keeps every valid key and falls back
 * to Home only on `no`.
 */

/** The leaf view keys; every `case` in the CockpitView switch is in this list. */
export const VIEW_KEYS = [
  'dashboard', 'graph', 'tree', 'ideabox', 'ops', 'stratum', 'cadence', 'wiki', 'usage',
  'settings', 'pipeline', 'pipeline-editor', 'sessions', 'build-history', 'validate',
  'qa-scope', 'decisions', 'gates', 'journal', 'design', 'design-review',
  'process',
  'day',
  // COMP-ROADMAP-SCREEN-TWO-WAYS-1: the roadmap records map (owner picked it, COMP-ROADMAP-SCREEN-MAP-FINISH-1).
  'roadmap-map',
  // COMP-EFFORTS-UNFOLD-1, now COMP-OVERVIEW-1: the Overview, Compose's one home, reached with `?view=first`.
  'first',
];

/**
 * The landing view: Day (COMP-COCKPIT-RIBBON-TOP-1 supersedes RULE-DEFAULT-1's "else Home" fallback; Home is now
 * "Project home" behind the project chip and still opens through `?view=dashboard`).
 */
// COMP-OVERVIEW-1: the Overview (efforts, decisions, dependencies, capacity) is the one home. A stored room view, a chosen
// start screen (settings `defaultView`) and a `?view=` deep link still win (`resolveStoredView`, `resolveDefaultView`).
export const DEFAULT_VIEW = 'first';

/**
 * COMP-OVERVIEW-1: the Overview's pages, in nav order, and their labels (the Cmd-K rows use them too). `home` is the
 * Overview itself. The page rides the URL as `?view=first&tab=<page>` (no `tab` = home). The page is never remembered:
 * opening Compose with no destination shows the Overview home.
 */
export const OVERVIEW_PAGES = ['home', 'work', 'plan', 'review', 'capacity', 'queue'];
export const OVERVIEW_PAGE_LABELS = {
  home: 'Monitor', work: 'Flow', plan: 'Dependencies', review: 'Decisions', capacity: 'Fleet', queue: 'Queue',
};
/**
 * COMP-OVERVIEW-1 (plan section 2): the retired three-tab landing's saved links and the page that replaced each. A
 * `?view=first&tab=briefing` link opens the home (Attention and work in focus), `tab=map` Dependencies and
 * `tab=storylines` Work; the host rewrites the URL in place (FirstScreen.jsx), so Back leaves in one step.
 */
export const OVERVIEW_PAGE_ALIASES = { briefing: 'home', map: 'plan', storylines: 'work' };
/** The query param that names the Overview page (the old tab param, kept so legacy links resolve). */
export const OVERVIEW_PAGE_PARAM = 'tab';
/** COMP-TABS-ROOMS-1's remembered-tab key; retired by COMP-OVERVIEW-1 and removed on load (`LEGACY_NAV_STORAGE_KEYS`). */
export const FIRST_TAB_STORAGE = 'compose:firstTab';
/** Window event: the Overview (when mounted) switches to the page `detail.tab`. */
export const FIRST_TAB_EVENT = 'compose:first-tab';

/** The Overview page a location search names (a retired page's alias resolved), else `home`. */
export function overviewPageFromSearch(search) {
  const p = new URLSearchParams(typeof search === 'string' ? search : '').get(OVERVIEW_PAGE_PARAM);
  if (typeof p === 'string' && Object.hasOwn(OVERVIEW_PAGE_ALIASES, p)) return OVERVIEW_PAGE_ALIASES[p];
  return OVERVIEW_PAGES.includes(p) ? p : 'home';
}

/**
 * COMP-INITIATIVE-PATHS: the Initiatives mode of the Dependencies page rides the URL as
 * `?view=first&tab=plan&initiative=<tree key | all>&target=<end entry>&step=<entry>`. The presence of `initiative` is the
 * mode: without it Dependencies is the effort view, as before. A key is the tree's configured id (else its first root), never
 * a position in a list. `all` compares every configured initiative.
 */
export const INITIATIVE_PARAM = 'initiative';
export const TARGET_PARAM = 'target';
export const STEP_PARAM = 'step';
const SCOPE = 'ipScope';
const READING = 'ipRevision';
const LAYOUT = 'ipView';
const layouts = ['lanes', 'graph', 'list'];
export const INITIATIVE_PARAMS = [INITIATIVE_PARAM, TARGET_PARAM, STEP_PARAM, READING, LAYOUT, SCOPE];
export const ALL_INITIATIVES = 'all';

/** -> {initiative, target, step} when the search names the Initiatives mode of Dependencies, else null. */
export function initiativeFromSearch(search) {
  if (overviewPageFromSearch(search) !== 'plan') return null;
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  if (!params.has(INITIATIVE_PARAM)) return null;
  return {
    initiative: params.get(INITIATIVE_PARAM) || ALL_INITIATIVES,
    target: params.get(TARGET_PARAM) || null,
    step: params.get(STEP_PARAM) || null,
    // An invalid or empty revision must never silently turn a held link into live work.
    ...(params.get(SCOPE) === 'target' && { scoped: true }),
    ...((params.has(READING) || params.get(SCOPE) === 'target') && layouts.includes(params.get(LAYOUT)) && { layout: params.get(LAYOUT) }),
    ...(params.has(READING) && {
      revision: params.getAll(READING).length === 1 ? params.get(READING) : '',
    }),
  };
}

/** `search` naming this initiative pick on the Dependencies page; null leaves the mode. Every other param is kept. */
export function searchWithInitiative(search, pick) {
  const params = new URLSearchParams(typeof search === 'string' ? search : '');
  for (const name of INITIATIVE_PARAMS) params.delete(name);
  if (pick) {
    params.set(OVERVIEW_PAGE_PARAM, 'plan');
    params.set(INITIATIVE_PARAM, pick.initiative || ALL_INITIATIVES);
    if (pick.target) params.set(TARGET_PARAM, pick.target);
    if (pick.step) params.set(STEP_PARAM, pick.step);
    if (pick.revision != null) params.set(READING, pick.revision);
    if (pick.scoped) params.set(SCOPE, 'target');
    if ((pick.revision != null || pick.scoped) && layouts.includes(pick.layout)) params.set(LAYOUT, pick.layout);
  }
  const q = params.toString().replace(/%3A/gi, ':');
  return q ? '?' + q : '';
}

/** Views that exist only when a package or served page set is present. */
export const PACKAGE_GATED_VIEWS = ['ops', 'stratum', 'cadence', 'wiki'];

export const VIEW_LABELS = {
  day: 'Day',
  first: OVERVIEW_PAGE_LABELS.home,
  dashboard: 'Projects',
  graph: 'Graph',
  tree: 'Items',
  'roadmap-map': 'Roadmap map',
  ideabox: 'Research & ideas',
  ops: 'Ops',
  stratum: 'Stratum',
  cadence: 'Cadence',
  wiki: 'Wiki',
  usage: 'Usage',
  process: 'Learning',
  settings: 'Settings',
  pipeline: 'Pipeline',
  'pipeline-editor': 'Pipeline Editor',
  sessions: 'Agent workspace',
  'build-history': 'Builds',
  validate: 'Validate',
  'qa-scope': 'QA Scope',
  decisions: 'Decisions',
  gates: 'Approvals',
  journal: 'Journal',
  design: 'Design',
  'design-review': 'Mockups',
};

/**
 * The view named by a location search string (`?view=<key>`), or null when absent or not a view key
 * (COMP-COCKPIT-13: the deep link the Process tab's pointer page carries). Pure; no storage read.
 */
export function viewFromQuery(search) {
  if (typeof search !== 'string' || search === '') return null;
  const v = canonicalView(new URLSearchParams(search).get('view'));
  return isViewKey(v) ? v : null;
}

/**
 * Retired view keys and the view that replaced them (COMPOSE-DOCS-RETIRE-1: the
 * Docs view is gone, the Library room is the wiki). A retired key is not a
 * view key; every entry point that accepts a key from outside the shell (a
 * `?view=` link, stored navigation, the settings default)
 * maps it through `canonicalView` first.
 */
export const RETIRED_VIEW_ALIASES = {
  docs: 'wiki',
};

/** The live key for `key`: a retired key's replacement, else `key` unchanged. */
export function canonicalView(key) {
  return typeof key === 'string' && Object.hasOwn(RETIRED_VIEW_ALIASES, key) ? RETIRED_VIEW_ALIASES[key] : key;
}

export function isViewKey(key) {
  return typeof key === 'string' && VIEW_KEYS.includes(key);
}

function availabilityOf(availability, key) {
  if (!PACKAGE_GATED_VIEWS.includes(key)) return 'yes';
  const v = availability?.[key];
  return v === 'yes' || v === 'no' ? v : 'unknown';
}

/**
 * The view keys reachable by clicks in `tabs` (the visible tab list), minus
 * package-gated keys whose availability is `no`. `unknown` is kept: it may
 * still settle to `yes`.
 */
export function reachableViews(tabs, availability) {
  if (!Array.isArray(tabs)) return [];
  return tabs.filter((k) => isViewKey(k) && availabilityOf(availability, k) !== 'no');
}

/**
 * Decide the view for a stored key. Keeps any valid key, a package-gated one included: COMP-OVERVIEW-2, a tool that is
 * absent says so in its own room (RoomFrame.jsx ToolGate), it never turns into another room. `fellBackFrom` names the
 * rejected key (the caller logs one WARNING) and is null when nothing was
 * rejected (fresh storage).
 * @returns {{view: string, fellBackFrom: string|null}}
 */
export function resolveStoredView(storedRaw) {
  const stored = canonicalView(storedRaw);
  if (stored == null || stored === '') return { view: DEFAULT_VIEW, fellBackFrom: null };
  if (!isViewKey(stored)) return { view: DEFAULT_VIEW, fellBackFrom: String(stored) };
  return { view: stored, fellBackFrom: null };
}

/**
 * Decide the first-connect `defaultView`: it must be a valid key reachable by
 * clicks in `tabs` (an absent tool opens its own room, which says so); else Home.
 * @returns {{view: string, fellBackFrom: string|null}}
 */
export function resolveDefaultView(defaultViewRaw, tabs) {
  const defaultView = canonicalView(defaultViewRaw);
  if (defaultView == null || defaultView === '') return { view: DEFAULT_VIEW, fellBackFrom: null };
  if (reachableViews(tabs, {}).includes(defaultView)) return { view: defaultView, fellBackFrom: null };
  return { view: DEFAULT_VIEW, fellBackFrom: String(defaultView) };
}

// ---------------------------------------------------------------------------
// Rooms (COMP-AUDIT-17 shape A, design §2.1). `activeView` stays the flat leaf
// key; rooms are derived from it by `locateView`, so every site that reads or
// sets a view key keeps working.
// ---------------------------------------------------------------------------

/**
 * The rooms, in order. COMP-COCKPIT-RIBBON-TOP-1 supersedes ROOM-ORDER-1's top-row order: Day is first, the five
 * `PROJECT_ROOMS` sit one step down behind the project chip, Fleet and Library stay top-level. A room with more than one
 * view shows a sub-row.
 */
export const ROOMS = [
  { key: 'day', label: 'Day', views: ['day'] },
  { key: 'home', label: 'Projects', views: ['dashboard'] },
  { key: 'ideas', label: 'Research & ideas', views: ['ideabox'] },
  // COMP-USABILITY-S2-ONE-ROADMAP-ONE-ADDRESS: the Map (the owner's roadmap screen) is first, so the Roadmap tab opens it; Graph and List stay as sub-tabs.
  { key: 'roadmap', label: 'Roadmap', views: ['roadmap-map', 'graph', 'tree'] },
  { key: 'build', label: 'Delivery', views: ['design', 'pipeline', 'pipeline-editor', 'build-history'] },
  // Approvals lists the decided ones; a waiting approval is decided in the alert drawer (COMP-UI-GATES-IN-DRAWER-1).
  { key: 'review', label: 'Review', views: ['validate', 'qa-scope', 'decisions', 'gates', 'design-review'] },
  { key: 'fleet', label: 'Fleet tools', views: ['process', 'cadence', 'ops', 'stratum', 'sessions', 'usage'] },
  { key: 'library', label: 'Library', views: ['wiki', 'journal'] },
];

/** The Compose project rooms: reached through the Projects tab's sub-row, not the top row. One home; `src/lib/fleetProjects.js` re-exports it. */
export const PROJECT_ROOMS = ['home', 'ideas', 'roadmap', 'build', 'review'];

/** COMP-COCKPIT-PROJECTS-TAB-1: the top-row tab that holds the five project rooms (it is not a room itself). */
export const PROJECTS_KEY = 'projects';

/** The top row, in order: Day, Projects, Fleet, Library (then the gear). Day, Fleet and Library are `ROOMS` keys. */
export const TOP_TABS = ['day', PROJECTS_KEY, 'fleet', 'library'];

/**
 * True when `hash` is a `#ribbon.` window hash the ribbon would accept (it names Day on load; it never moves the view later).
 * The caller passes `parseHash` from `src/components/ribbon/rangeLogic.js`: this file ships in the package (`lib/**`) and the
 * server imports it, so it cannot import from `src/**`.
 */
export function hasRibbonHash(hash, parse) {
  return typeof parse === 'function' && parse(hash) != null;
}

/**
 * COMP-TABS-ROOMS-1: Esc from a room's top level goes back to the first screen (Overview): the room's first view (or its
 * only view), Day included, and Settings. A sub-tab past the first and the Overview itself return null (Esc keeps its
 * other meanings there).
 */
export function escapeTarget(key) {
  if (key === 'first') return null;
  if (key === GEAR_VIEW) return 'first';
  const loc = locateView(key);
  if (!loc) return null;
  const room = ROOMS.find((r) => r.key === (loc.room ?? loc.top));
  return room && room.views[0] === key ? 'first' : null;
}

/** COMP-TABS-ROOMS-1: one line for every room, shown in the "All rooms" sheet (words beside every door). */
export const ROOM_BLURBS = {
  day: 'Today as a chart: what ran, when, and what it cost',
  home: 'The project at a glance: counts, health, what is next',
  ideas: 'Raw ideas waiting to be shaped or promoted',
  roadmap: 'Every feature and its status, as a map, a graph or a list',
  build: 'Design a feature, run its pipeline, read past builds',
  review: 'Validate, scope the QA, and read what was decided',
  fleet: 'Sessions, seats, cadence and the agents at work',
  library: 'The wiki and the developer journal',
  settings: 'Preferences: the first screen, display, models, projects',
};

/** The gear at the end of the top row opens Settings; it is not a room. */
export const GEAR_VIEW = 'settings';
export const GEAR_KEY = 'settings';

/** Sub-tab labels (a room's second row). */
export const SUB_LABELS = {
  graph: 'Graph',
  tree: 'List',
  'roadmap-map': 'Map',
  validate: 'Validate',
  'qa-scope': 'QA scope',
  decisions: 'Decisions',
  gates: 'Approvals',
  design: 'Design',
  'design-review': 'Mockups',
  pipeline: 'Live build',
  'build-history': 'Builds',
  'pipeline-editor': 'Flow editor',
  cadence: 'Cadence',
  stratum: 'Stratum',
  ops: 'Ops',
  sessions: 'Agent workspace',
  usage: 'Usage',
  process: 'Learning',
  wiki: 'Wiki',
  journal: 'Journal',
};

/** localStorage keys of the retired flat-tab navigation; removed on load. */
export const LEGACY_NAV_STORAGE_KEYS = ['compose:mainTabs', 'compose:activeTab'];

/**
 * The tabs to highlight for a view key: `{top, sub}`. `top` is a room key or
 * `settings` (the gear); `sub` is the key itself when the room shows a sub-row,
 * else null. Null for anything that is not a view key.
 * A project room's view sits under the Projects tab: `{top: 'projects', room, sub}` (COMP-COCKPIT-PROJECTS-TAB-1).
 */
export function locateView(key) {
  if (!isViewKey(key)) return null;
  if (key === GEAR_VIEW) return { top: GEAR_KEY, sub: null };
  // COMP-EFFORTS-UNFOLD-1: Overview has no room yet (COMP-TABS-ROOMS-1 places it); reached by `?view=first`, it highlights Day.
  if (key === 'first') return { top: 'day', sub: null };
  const room = ROOMS.find((r) => r.views.includes(key));
  if (!room) return null;
  const sub = room.views.length > 1 ? key : null;
  return PROJECT_ROOMS.includes(room.key) ? { top: PROJECTS_KEY, room: room.key, sub } : { top: room.key, sub };
}

/**
 * The views a room shows. A package-gated view whose availability is `no` is
 * hidden; one still `unknown` is shown only while it is the active view (so a
 * stored view never vanishes under the user while its check is in flight).
 */
export function roomViews(roomKey, availability, activeView) {
  const room = ROOMS.find((r) => r.key === roomKey);
  if (!room) return [];
  return room.views.filter((k) => {
    const a = availabilityOf(availability, k);
    return a === 'yes' || (a === 'unknown' && k === activeView);
  });
}

/**
 * COMP-COCKPIT-RULE-DEFAULT-1: a room whose first view is not its useful one names the view it
 * opens on when nothing was used there yet (Fleet opens on Sessions, whose fleet pane is populated).
 */
export const ROOM_ENTRY = { fleet: 'sessions' };

/** The project rooms that show at least one view, in order: the Projects sub-row. */
export function projectRooms(availability, activeView) {
  return ROOMS.filter((r) => PROJECT_ROOMS.includes(r.key) && roomViews(r.key, availability, activeView).length > 0);
}

/**
 * The view a room opens on click: the last one used there if still shown, else its ROOM_ENTRY if shown, else the first shown.
 * `projects` re-opens the room `last` belongs to, else Project home.
 */
export function roomEntryView(roomKey, availability, last) {
  if (roomKey === PROJECTS_KEY) {
    const lastRoom = locateView(last);
    return lastRoom?.top === PROJECTS_KEY ? roomEntryView(lastRoom.room, availability, last) : roomEntryView('home', availability, null);
  }
  const shown = roomViews(roomKey, availability, last);
  if (last && shown.includes(last)) return last;
  const fresh = roomViews(roomKey, availability, null);
  const entry = ROOM_ENTRY[roomKey];
  if (entry && fresh.includes(entry)) return entry;
  return fresh[0] || DEFAULT_VIEW;
}

/** "Fleet tools › Ops": the room and sub-tab label of a view key, for the palette's "Back to" row. Null for a non-view. */
export function viewTrailLabel(key) {
  const loc = locateView(key);
  if (!loc) return null;
  if (key === 'first') return VIEW_LABELS.first;
  const room = ROOMS.find((r) => r.key === (loc.room || loc.top));
  const top = room ? room.label : (VIEW_LABELS[key] || key);
  return loc.sub ? `${top} › ${SUB_LABELS[loc.sub] || loc.sub}` : top;
}

/**
 * Every stored navigation value, folded into one decision (design §2.7).
 * Precedence: `compose:activeView`, then the retired active-tab key, then the
 * settings `defaultView`, then Home. A key is rejected when it is not a view
 * key or its package/page availability is `no`; `unknown` is kept (the
 * cockpit re-checks once the answer settles). The retired tab list is ignored.
 * `items` null means "not loaded yet": a stored focus code is kept until it can be judged.
 * @returns {{view: string, focus: string|null, fellBackFrom: string|null, focusDropped: string|null}}
 */
export function migrateNavState({ activeViewRaw, activeTabRaw, tabsRaw, defaultView, focusRaw, items, available } = {}) {
  void tabsRaw; // the room order is fixed; nobody could reorder the old tabs
  let view = DEFAULT_VIEW;
  let fellBackFrom = null;
  for (const stored of [activeViewRaw, activeTabRaw, defaultView]) {
    const raw = canonicalView(stored);
    if (raw == null || raw === '') continue;
    if (isViewKey(raw) && availabilityOf(available, raw) !== 'no') { view = raw; break; }
    if (fellBackFrom == null) fellBackFrom = String(raw);
  }
  const storedFocus = typeof focusRaw === 'string' && focusRaw.trim() !== '' ? focusRaw.trim() : null;
  let focus = storedFocus;
  let focusDropped = null;
  if (storedFocus && Array.isArray(items) && items.length > 0
      && !items.some((i) => (i?.featureCode || i?.feature_code || i?.lifecycle?.featureCode) === storedFocus)) {
    focus = null;
    focusDropped = storedFocus;
  }
  return { view, focus, fellBackFrom: view === DEFAULT_VIEW ? fellBackFrom : null, focusDropped };
}
