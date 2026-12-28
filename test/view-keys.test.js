/**
 * view-keys.test.js — COMP-AUDIT-17: the shared view list and the load-time
 * navigation decisions (three-valued availability: unknown | yes | no).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ROOMS, VIEW_KEYS, DEFAULT_VIEW, PACKAGE_GATED_VIEWS, VIEW_LABELS,
  initiativeFromSearch, searchWithInitiative, reachableViews, PROJECT_ROOMS, TOP_TABS, projectRooms, hasRibbonHash, escapeTarget, locateView, resolveStoredView, resolveDefaultView, viewFromQuery, roomEntryView, ROOM_ENTRY, viewTrailLabel,
} from '../lib/view-keys.js';

const here = path.dirname(fileURLToPath(import.meta.url));

describe('VIEW_KEYS', () => {
  test('is the CockpitView switch, key for key, and every key has a label', () => {
    const src = fs.readFileSync(path.join(here, '../src/App.jsx'), 'utf-8');
    const switchBody = src.slice(src.indexOf('function CockpitView('), src.indexOf('function AppInner('));
    const cases = [...switchBody.matchAll(/case '([^']+)'/g)].map(m => m[1]);
    assert.deepEqual([...cases].sort(), [...VIEW_KEYS].sort());
    assert.deepEqual(Object.keys(VIEW_LABELS).sort(), [...VIEW_KEYS].sort());
    assert.equal(new Set(VIEW_KEYS).size, VIEW_KEYS.length);
    assert.equal(DEFAULT_VIEW, 'first');
  });
});

describe('resolveStoredView (load: keep what is known on load)', () => {
  const rows = [
    { name: 'fresh storage', stored: null, avail: {}, view: 'first', from: null },
    { name: 'empty string', stored: '', avail: {}, view: 'first', from: null },
    { name: 'invalid key', stored: 'roadmap', avail: {}, view: 'first', from: 'roadmap' },
    { name: 'garbage', stored: '<x>', avail: {}, view: 'first', from: '<x>' },
    { name: 'plain key, no availability data', stored: 'graph', avail: {}, view: 'graph', from: null },
    { name: 'hidden key kept', stored: 'qa-scope', avail: {}, view: 'qa-scope', from: null },
    { name: 'gates is the history of decided approvals (COMP-V2-ACCEPTANCE-FIXES-1 A14 P1)', stored: 'gates', avail: {}, view: 'gates', from: null },
    { name: 'unknown package key kept: ops', stored: 'ops', avail: {}, view: 'ops', from: null },
    { name: 'ops explicitly unknown', stored: 'ops', avail: { ops: 'unknown' }, view: 'ops', from: null },
    { name: 'stratum unknown', stored: 'stratum', avail: { stratum: 'unknown' }, view: 'stratum', from: null },
    { name: 'unknown then yes', stored: 'cadence', avail: { cadence: 'yes' }, view: 'cadence', from: null },
    { name: 'unknown then no: ops keeps its room, which says so (COMP-OVERVIEW-2)', stored: 'ops', avail: { ops: 'no' }, view: 'ops', from: null },
    { name: 'unknown then no: wiki', stored: 'wiki', avail: { wiki: 'no' }, view: 'wiki', from: null },
    { name: 'usage has no predicate', stored: 'usage', avail: { ops: 'no', wiki: 'no' }, view: 'usage', from: null },
    { name: 'other package absent does not matter', stored: 'graph', avail: { ops: 'no' }, view: 'graph', from: null },
  ];
  test('one row table', () => {
    for (const r of rows) {
      assert.deepEqual(resolveStoredView(r.stored, r.avail), { view: r.view, fellBackFrom: r.from }, r.name);
    }
  });
});

describe('roomEntryView with ROOM_ENTRY (COMP-COCKPIT-RULE-DEFAULT-1)', () => {
  test('one row table', () => {
    const rows = [
      { name: 'fleet, no last: its entry (sessions)', room: 'fleet', avail: {}, last: undefined, want: 'sessions' },
      { name: 'fleet, last process: last wins', room: 'fleet', avail: {}, last: 'process', want: 'process' },
      { name: 'a room without an entry: first shown', room: 'roadmap', avail: {}, last: undefined, want: 'roadmap-map' },
      { name: 'last hidden (ops absent): the entry, not the first', room: 'fleet', avail: { ops: 'no' }, last: 'ops', want: 'sessions' },
    ];
    for (const r of rows) assert.equal(roomEntryView(r.room, r.avail, r.last), r.want, r.name);
    assert.deepEqual(ROOM_ENTRY, { fleet: 'sessions' });
    assert.equal(viewTrailLabel('ops'), 'Fleet › Ops');
    assert.equal(viewTrailLabel('dashboard'), 'Project home');
    assert.equal(viewTrailLabel('bogus'), null);
  });
});

describe('reachableViews + resolveDefaultView', () => {
  test('reachable = listed keys that are valid and not known-absent', () => {
    const rows = [
      { name: 'all unknown', tabs: VIEW_KEYS, avail: {}, expect: VIEW_KEYS },
      { name: 'ops and wiki absent', tabs: VIEW_KEYS, avail: { ops: 'no', wiki: 'no', stratum: 'yes' }, expect: VIEW_KEYS.filter(k => k !== 'ops' && k !== 'wiki') },
      { name: 'junk in the tab list is dropped', tabs: ['graph', 'bogus', null, 'docs'], avail: {}, expect: ['graph'] },
      { name: 'not an array', tabs: null, avail: {}, expect: [] },
    ];
    for (const r of rows) assert.deepEqual(reachableViews(r.tabs, r.avail), r.expect, r.name);
  });

  test('defaultView lands only if reachable by clicks, else the first screen', () => {
    const tabs = VIEW_KEYS; // slice 2: every key is reachable by clicks (rooms)
    const rows = [
      { name: 'none', dv: undefined, avail: {}, view: 'first', from: null },
      { name: 'graph (a pick that stays)', dv: 'graph', avail: {}, view: 'graph', from: null },
      { name: 'retired docs key lands on the wiki', dv: 'docs', avail: {}, view: 'wiki', from: null },
      { name: 'a view in a room (was hidden before rooms)', dv: 'pipeline', avail: {}, view: 'pipeline', from: null },
      { name: 'invalid', dv: 'roadmap', avail: {}, view: 'first', from: 'roadmap' },
      { name: 'package tab, still unknown', dv: 'stratum', avail: { stratum: 'unknown' }, view: 'stratum', from: null },
      { name: 'package tab, absent: its own room says so (COMP-OVERVIEW-2)', dv: 'ops', avail: { ops: 'no' }, view: 'ops', from: null },
    ];
    for (const r of rows) assert.deepEqual(resolveDefaultView(r.dv, tabs, r.avail), { view: r.view, fellBackFrom: r.from }, r.name);
  });

  test('gated keys are all in VIEW_KEYS', () => {
    for (const k of PACKAGE_GATED_VIEWS) assert.ok(VIEW_KEYS.includes(k), k);
  });
});

describe('process view key (COMP-COCKPIT-13)', () => {
  test('is a key and the first Fleet sub-tab; viewFromQuery reads ?view= (one row table)', () => {
    assert.ok(VIEW_KEYS.includes('process'));
    assert.equal(VIEW_LABELS.process, 'Process');
    const fleet = ROOMS.find((r) => r.key === 'fleet').views;
    assert.equal(fleet.indexOf('process'), 0);
    const rows = [
      ['?view=process', 'process'], ['?a=1&view=graph', 'graph'], ['?view=bogus', null], ['?view=', null],
      ['?popout=x', null], ['', null], [undefined, null], [null, null], ['?view=<x>', null],
    ];
    for (const [q, v] of rows) assert.equal(viewFromQuery(q), v, String(q));
  });
});

describe('first view key (COMP-EFFORTS-UNFOLD-1)', () => {
  test('Overview is a key with a label, reachable by ?view=first, highlights Day, and Day stays the default', () => {
    const rows = [
      { name: 'in the key list', got: VIEW_KEYS.includes('first'), want: true },
      { name: 'label', got: VIEW_LABELS.first, want: 'Overview' },
      { name: 'query', got: viewFromQuery('?view=first'), want: 'first' },
      { name: 'highlights Day, no room of its own yet', got: locateView('first'), want: { top: 'day', sub: null } },
      { name: 'trail label', got: viewTrailLabel('first'), want: 'Overview' },
      { name: 'default view is the first screen (COMP-TABS-ROOMS-1)', got: DEFAULT_VIEW, want: 'first' },
      { name: 'Day room unchanged', got: ROOMS[0], want: { key: 'day', label: 'Day', views: ['day'] } },
      { name: 'a stored first survives', got: resolveStoredView('first', {}).view, want: 'first' },
    ];
    for (const r of rows) assert.deepEqual(r.got, r.want, r.name);
  });
});

describe('popoutView', () => {
  test('keys the popout renders stay; everything else is the Graph (one row table)', async () => {
    const { popoutView } = await import('../src/components/vision/popoutViews.js');
    const rows = [['graph', 'graph'], ['tree', 'tree'], ['gates', 'graph'], ['settings', 'settings'],
      ['dashboard', 'graph'], ['usage', 'graph'], ['roadmap', 'graph'], ['', 'graph'], [undefined, 'graph'], ['<x>', 'graph']];
    for (const [k, v] of rows) assert.equal(popoutView(k), v, String(k));
  });
});

describe('Day front page (COMP-COCKPIT-RIBBON-TOP-1)', () => {
  test('one row table: day in the key list, default, first room, project rooms, ribbon hash, Esc target', async () => {
    const { parseHash } = await import('../src/components/ribbon/rangeLogic.js');
    const good = '#ribbon.from=2026-10-20T00:00+08:00&to=2026-10-21T00:00+08:00';
    const rows = [
      { name: 'day is a view key', got: VIEW_KEYS.includes('day'), want: true },
      { name: 'day has a label', got: VIEW_LABELS.day, want: 'Day' },
      { name: 'default view (the first screen, COMP-TABS-ROOMS-1)', got: DEFAULT_VIEW, want: 'first' },
      { name: 'first room', got: ROOMS[0], want: { key: 'day', label: 'Day', views: ['day'] } },
      { name: 'day is located in its own room', got: locateView('day'), want: { top: 'day', sub: null } },
      { name: 'project rooms', got: PROJECT_ROOMS, want: ['home', 'ideas', 'roadmap', 'build', 'review'] },
      { name: 'every project room is a room, Fleet and Library are not project rooms', got: [PROJECT_ROOMS.every((k) => ROOMS.some((r) => r.key === k)), PROJECT_ROOMS.includes('fleet'), PROJECT_ROOMS.includes('library')], want: [true, false, false] },
      { name: 'home keeps dashboard, labelled Project home', got: ROOMS.find((r) => r.key === 'home'), want: { key: 'home', label: 'Project home', views: ['dashboard'] } },
      { name: 'a valid ribbon hash', got: hasRibbonHash(good, parseHash), want: true },
      { name: 'a hash with a bad window', got: hasRibbonHash('#ribbon.from=nope&to=nope', parseHash), want: false },
      { name: 'an unrelated hash', got: hasRibbonHash('#section', parseHash), want: false },
      { name: 'no hash', got: hasRibbonHash('', parseHash), want: false },
      { name: 'no parser given', got: hasRibbonHash(good), want: false },
      { name: 'Esc from Project home', got: escapeTarget('dashboard'), want: 'first' },
      { name: 'Esc from Roadmap top level (the Map, COMP-USABILITY-S2)', got: escapeTarget('roadmap-map'), want: 'first' },
      { name: 'Esc from Roadmap Graph (now a sub-tab past the first)', got: escapeTarget('graph'), want: null },
      { name: 'Esc from a Roadmap sub-tab past the first', got: escapeTarget('tree'), want: null },
      { name: 'Esc from Fleet top level goes to the first screen (COMP-TABS-ROOMS-1)', got: escapeTarget('process'), want: 'first' },
      { name: 'Esc from Fleet sub-tab past the first stays', got: escapeTarget('cadence'), want: null },
      { name: 'Esc from Settings', got: escapeTarget('settings'), want: 'first' },
      { name: 'Esc from the first screen itself', got: escapeTarget('first'), want: null },
      { name: 'Esc from Day goes to the first screen (COMP-TABS-ROOMS-1)', got: escapeTarget('day'), want: 'first' },
      { name: 'top row order (PROJECTS-TAB-1)', got: TOP_TABS, want: ['day', 'projects', 'fleet', 'library'] },
      { name: 'a project leaf sits under Projects with its room', got: locateView('dashboard'), want: { top: 'projects', room: 'home', sub: null } },
      { name: 'a multi-view project room carries the sub key', got: locateView('validate'), want: { top: 'projects', room: 'review', sub: 'validate' } },
      { name: 'Fleet keeps its old shape', got: locateView('ops'), want: { top: 'fleet', sub: 'ops' } },
      { name: 'Library keeps its old shape', got: locateView('wiki'), want: { top: 'library', sub: 'wiki' } },
      { name: 'the trail label ignores the Projects level', got: [viewTrailLabel('graph'), viewTrailLabel('qa-scope')], want: ['Roadmap › Graph', 'Review › QA scope'] },
      { name: 'the five project rooms show in order', got: projectRooms({}, null).map((r) => r.key), want: ['home', 'ideas', 'roadmap', 'build', 'review'] },
      { name: 'Projects opens Project home with no last view', got: roomEntryView('projects', {}, undefined), want: 'dashboard' },
      { name: 'Projects re-opens the last project view', got: roomEntryView('projects', {}, 'validate'), want: 'validate' },
      { name: 'a non-project last view falls back to Project home', got: roomEntryView('projects', {}, 'ops'), want: 'dashboard' },
    ];
    for (const r of rows) assert.deepEqual(r.got, r.want, r.name);
  });
});

describe('the Initiatives pick on Dependencies (COMP-INITIATIVE-PATHS)', () => {
  const pick = { initiative: 'demo', target: 'T-1', step: 'S-1' };
  const plan = '?view=first&tab=plan';
  test('reads only on the Dependencies page; its absence is the effort view', () => {
    const rows = [
      [plan, null],
      [plan + '&initiative=demo', { initiative: 'demo', target: null, step: null }],
      [plan + '&initiative=', { initiative: 'all', target: null, step: null }],
      [plan + '&initiative=demo&target=T-1&step=S-1', pick],
      [plan + '&target=T-1', null],
      ['?view=first&tab=work&initiative=demo', null],
      ['?view=first&initiative=demo', null],
    ];
    for (const [search, want] of rows) assert.deepEqual(initiativeFromSearch(search), want, search);
  });
  test('round trip, and null clears every part', () => {
    const search = searchWithInitiative(plan, pick);
    assert.deepEqual(initiativeFromSearch(search), pick);
    assert.equal(searchWithInitiative(search, null), plan);
    assert.equal(searchWithInitiative(search, { ...pick, step: null }), plan + '&initiative=demo&target=T-1');
  });
});

test('a held initiative keeps its target, focus and layout until leaving the mode', () => {
  const pick = { initiative: 'tree', target: 'T-1', step: 'S-1', revision: '1'.repeat(32), layout: 'graph' };
  const query = searchWithInitiative('?view=first&other=a', pick);
  assert.deepEqual(initiativeFromSearch(query), pick);
  assert.equal(searchWithInitiative(query, null), '?view=first&other=a&tab=plan');
  assert.equal(initiativeFromSearch(query + '&ipRevision=bad').revision, '');
  assert.equal(initiativeFromSearch(query.replace(pick.revision, '')).revision, '');
});
