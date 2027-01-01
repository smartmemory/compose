/**
 * overview-initiatives.test.jsx (COMP-INITIATIVE-PATHS): the Initiatives mode of Dependencies in the real host, over the
 * reading the real loader makes from the invented world. wsFetch and the workspace context are mocked: no network.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const net = vi.hoisted(() => ({ by: {}, hold: {}, calls: [], ws: { workspace: { id: 'a', root: '/work/alpha' } } }));
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
vi.mock('../../src/lib/wsFetch.js', () => ({
  wsFetch: async (url) => {
    const at = net.ws.workspace.id;
    net.calls.push(url + ' ' + at);
    if (url.startsWith('/api/efforts')) return reply(net.efforts);
    if (url === '/api/fleet' && net.fleet) return reply(net.fleet);
    if (url !== '/api/initiative-paths') return reply({}, 503);
    const answer = net.by[at];
    await net.hold[at];
    return answer instanceof Error ? reply({ error: answer.message }, 500) : reply(answer);
  },
  setWorkspaceId() {}, getWorkspaceId: () => null, setAuthMode() {}, getAuthMode: () => 'local',
}));
// No reader names slots yet, so `net.slots` stands in for one that does.
vi.mock('../../src/overview/model.js', async (original) => {
  const real = await original();
  return { ...real, model: (...args) => ({ ...real.model(...args), ...(net.slots === undefined ? {} : { slots: net.slots }) }) };
});
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => net.ws, WorkspaceProvider: ({ children }) => children }));

import { loadInitiativePaths } from '../../lib/initiative-paths.js';
import FirstScreen from '../../src/components/first/FirstScreen.jsx';
import { resetSourceReads } from '../../src/components/first/shared/useSourceReads.js';
import { InitiativeLinks } from '../../src/components/roadmap/InitiativeLinks.jsx';
import { resetFleetPoller } from '../../src/lib/fleetPoller.js';
import { graphOf, placesOf } from '../../src/overview/InitiativeViews.jsx';
import { layout, localStamps } from '../../src/overview/model.js';
import { resetInitiativePaths } from '../../src/overview/useInitiativePaths.js';
import { buildWorld, incompleteWorld } from '../fixtures/initiative-paths/build-world.js';

// ---- 1. Readings and the host -----------------------------------------------------------------------------------------
let ready;
let incomplete;
async function readingOf(world) {
  const home = mkdtempSync(join(tmpdir(), 'initiative-ui-'));
  try {
    const { env, paths } = buildWorld(home, world);
    return JSON.parse(JSON.stringify(await loadInitiativePaths({ paths: paths(), env, log: () => {} })));
  } finally { rmSync(home, { recursive: true, force: true }); }
}
beforeAll(async () => { ready = await readingOf(); incomplete = await readingOf(incompleteWorld()); }, 60_000);

const none = (state, config) => ({ ...ready, state, config: { ...ready.config, ...config }, trees: [], entries: {} });
const copy = (over = {}) => ({ ...structuredClone(ready), observedAt: new Date().toISOString(), ...over });
const piece = (id, name, state) => ({ id, name, state, line: { text: name, cites: [] }, story: null, today: { unit: id } });

beforeEach(() => {
  resetSourceReads(); resetFleetPoller(); resetInitiativePaths();
  Object.assign(net, { by: { a: copy() }, hold: {}, calls: [], fleet: null, slots: undefined, ws: { workspace: { id: 'a', root: '/work/alpha' } } });
  net.efforts = {
    asOf: '2030-01-01T05:00:00Z', since: null, sources: {}, opening: { text: '', cites: [] }, waiting: [], edges: [], done: [], doneNote: '',
    parked: [], seats: { line: '', bars: [] },
    efforts: [{ id: 'wave:W1', kind: 'wave', name: 'Release one', state: 'held', line: { text: '', cites: [] }, vis: null, beats: [], next: null,
      updatedAt: null, pieces: [piece('UNIT-NEXT', 'Docs flip', 'next')] }],
  };
});
afterEach(cleanup);

const PLAN = '/?view=first&tab=plan';
function openAt(url) {
  window.history.replaceState(null, '', url);
  return render(<FirstScreen search={window.location.search} since={null} pollMs={600000} />);
}
const back = async () => { await act(async () => { window.history.back(); await new Promise((r) => setTimeout(r, 30)); }); };
const forward = async () => { await act(async () => { window.history.forward(); await new Promise((r) => setTimeout(r, 30)); }); };
const button = (name, root = screen) => root.getByRole('button', { name });
const select = (label, text) => {
  const el = screen.getByLabelText(label);
  fireEvent.change(el, { target: { value: [...el.options].find((o) => o.text === text).value } });
};

// ---- 2. The mode and the URL ------------------------------------------------------------------------------------------
describe('Initiatives: mode, links and history', () => {
  it('a plain Dependencies link still opens the effort view, and the mode is one press away', async () => {
    openAt(PLAN);
    expect(await screen.findByTestId('plan-scope-picker')).toBeTruthy();
    expect(screen.queryByTestId('initiatives')).toBeNull();
    fireEvent.click(button('Initiatives'));
    expect(await screen.findByTestId('initiative-targets')).toBeTruthy();
    expect(window.location.search).toBe('?view=first&tab=plan&initiative=all');
  });

  it('changing the mode keeps the effort scope and its draft', async () => {
    openAt(PLAN);
    fireEvent.change(await screen.findByTestId('plan-scope-picker'), { target: { value: 'wave:W1' } });
    const stepDrawer = async () => {
      fireEvent.click(screen.getByTestId('overview-nav-work'));
      fireEvent.click((await screen.findAllByTitle(/Release one/))[0]);
      const drawer = within(await screen.findByTestId('overview-drawer'));
      fireEvent.click(drawer.getAllByText('Docs flip')[0]);
      return drawer;
    };
    const drawer = await stepDrawer();
    fireEvent.click(await drawer.findByText('Add to draft plan'));
    fireEvent.click(drawer.getByLabelText('Close'));
    fireEvent.click(screen.getByTestId('overview-nav-plan'));
    fireEvent.click(button('Initiatives'));
    await screen.findByTestId('initiatives');
    fireEvent.click(button('Effort'));
    expect((await screen.findByTestId('plan-scope-picker')).value).toBe('wave:W1');
    expect(await (await stepDrawer()).findByText('Remove from draft')).toBeTruthy();
  });

  it('initiative and target ride the URL; Back and Forward restore them, and a reload opens the same target', async () => {
    const view = openAt(PLAN + '&initiative=HARBOUR-1');
    expect(within(await screen.findByTestId('initiative-target')).getByRole('heading', { level: 2 }).textContent).toBe('Port open');
    select('Target', 'Customs open');
    expect(window.location.search).toContain('initiative=HARBOUR-1&target=CUSTOMS-1');
    expect(screen.getByTestId('initiative-longest').textContent).toMatch(/^4 steps2 tied chains/);
    await back();
    expect(screen.getByTestId('initiative-longest').textContent).toMatch(/^3 steps/);
    await forward();
    expect(screen.getByTestId('initiative-longest').textContent).toMatch(/^4 steps/);
    view.unmount();
    openAt('/' + window.location.search);
    expect(within(await screen.findByTestId('initiative-target')).getByRole('heading', { level: 2 }).textContent).toBe('Customs open');
  });

  it('leaving for another page drops the pick from the URL, and Back returns to it', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1');
    await screen.findByTestId('initiative-target');
    fireEvent.click(screen.getByTestId('overview-nav-work'));
    expect(window.location.search).toBe('?view=first&tab=work');
    await back();
    expect(await screen.findByTestId('initiative-target')).toBeTruthy();
  });

  it('a link to a target that is not there says so, shows no other target, and offers the way back', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1&target=SUNK-1');
    const notice = await screen.findByTestId('initiative-link-mismatch');
    expect(notice.textContent).toContain('No target "SUNK-1" in Harbour.');
    expect(screen.queryByTestId('initiative-target')).toBeNull();
    fireEvent.click(within(notice).getByRole('button'));
    expect(await screen.findByTestId('initiative-target')).toBeTruthy();
    expect(window.location.search).not.toContain('SUNK-1');
  });
});

// ---- 3. Answers on the page -------------------------------------------------------------------------------------------
describe('Initiatives: the answers', () => {
  it('every tied chain can be read in order, with the step they share and what blocks most', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1');
    const panel = within(await screen.findByTestId('initiative-target'));
    const chains = panel.getByTestId('initiative-every-chain').querySelectorAll('.chains > li');
    expect([...chains].map((li) => [...li.querySelectorAll('button')].map((b) => b.textContent))).toEqual(ready.trees[0].targets[0].chains);
    expect(panel.getByTestId('initiative-common').textContent).toBe('On every longest chain: FERRY-1');
    expect(panel.getByTestId('initiative-blocks-most').textContent).toContain('CRANE-12 open steps wait on it');
    expect(panel.getByText('Longest remaining chain (steps)')).toBeTruthy();
  });

  it('no seat or slot reading: none confirmed, capacity says unconfirmed, and possible groups stay a separate answer', async () => {
    openAt(PLAN + '&initiative=all');
    const lead = await screen.findByTestId('initiative-lead');
    expect(lead.textContent).toContain('None confirmed to start together now');
    expect(screen.getByTestId('initiative-capacity').textContent).toContain('Unconfirmed');
    expect(screen.getByTestId('initiative-groups').textContent).toContain(ready.together.sets[0].join(', '));
    expect(screen.getByTestId('initiative-groups').textContent).toContain('DOCK-1 and QUAY-1 share');
  });

  const NONE = '0 of these steps can start now. All 2 slots are in use. No seat has quota left';
  it.each([
    ['no slot list', undefined, NONE], ['an empty slot list', [], NONE],
    // Two free slots in the list against a full count: the reading contradicts itself, so there is no number.
    ['slots with no seat', [{ id: 'k1', free: true }, { id: 'k2', seat: '', free: true }], 'Capacity unconfirmed. No seat has quota left. All 2 slots are in use'],
  ])('spent seats and full slots are two facts, and the page and home say that none can start: %s', async (_, slots, says) => {
    net.slots = slots;
    const now = new Date().toISOString();
    const spentSeat = (id) => ({ id, name: id, status: 'active', fiveH: { left: 0 }, sevenD: { left: 40 } });
    Object.assign(net.efforts, { asOf: now, seats: { line: '', bars: [spentSeat('s1'), spentSeat('s2')] } });
    net.fleet = { generated: now, sources: { stratum: { value: { count: 2, max: 2, jobs: [{ session: 'x' }, { session: 'y' }] }, error: null, ts: Date.now() } } };
    openAt(PLAN + '&initiative=all');
    const facts = says === NONE ? 'Capacity: All 2 slots are in use. No seat has quota left.' : 'Unconfirmed. The reading does not say which seat each free slot is on. No seat has quota left. All 2 slots are in use.';
    await waitFor(() => expect(screen.getByTestId('initiative-capacity').textContent).toContain(facts));
    expect(screen.getByTestId('initiative-lead').textContent).toContain(says + '.');
    cleanup(); resetInitiativePaths();
    // Home speaks for its usual target, so that target holds the possible group here.
    const tree = net.by.a.trees[0];
    tree.targets.find((t) => t.key === tree.defaultTarget).scope.push(...ready.together.sets[0]);
    openAt('/?view=first');
    await waitFor(() => expect(screen.getByTestId('home-initiative').textContent).toContain(says));
  });

  it('free slots give the ready steps an upper bound with no seat named, the same on the page and on home (A04-N4)', async () => {
    const now = new Date().toISOString();
    Object.assign(net.efforts, { asOf: now, seats: { line: '', bars: [{ id: 's1', name: 's1', status: 'active', fiveH: { left: 50 }, sevenD: { left: 40 } }] } });
    net.fleet = { generated: now, sources: { stratum: { value: { count: 3, max: 4, jobs: [{ session: 'x' }, { session: 'y' }, { session: 'z' }] }, error: null, ts: Date.now() } } };
    openAt(PLAN + '&initiative=all');
    const words = /At most 1 of these steps can start now, maybe fewer\. 1 of 4 slots free/;
    await waitFor(() => expect(screen.getByTestId('initiative-lead').textContent).toMatch(words));
    expect(screen.getByTestId('initiative-lead').textContent).toContain('None confirmed to start together now');
    cleanup(); resetInitiativePaths();
    const tree = net.by.a.trees[0];
    tree.targets.find((t) => t.key === tree.defaultTarget).scope.push(...ready.together.sets[0]);
    openAt('/?view=first');
    await waitFor(() => expect(screen.getByTestId('home-initiative').textContent).toMatch(words));
  });

  it('lanes, list and the graph give the same steps with the same four answers', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1');
    await screen.findByTestId('initiative-lanes');
    const rows = (id) => [...screen.getByTestId(id).querySelectorAll('[data-testid^="initiative-step-"]')].map((b) => b.getAttribute('aria-label'));
    const lanes = rows('initiative-lanes');
    expect(lanes.length).toBeGreaterThan(4);
    expect(lanes.every((l) => /Dependencies: .*Files: .*People: /.test(l))).toBe(true);
    fireEvent.click(button('List'));
    expect(rows('initiative-list')).toEqual(lanes);
    fireEvent.click(button('Graph'));
    expect(rows('initiative-graph')).toEqual(lanes);
  });

  it('a cycle, a finished target and a target with no record each say so', async () => {
    openAt(PLAN + '&initiative=loops');
    expect((await screen.findByTestId('initiative-cycle')).textContent).toContain('Cycle detected.');
    expect(screen.queryByTestId('initiative-longest')).toBeNull();
    select('Target', 'Already done');
    expect(screen.getByTestId('initiative-target').textContent).toContain('Complete. No steps remain.');
    select('Target', 'Never filed');
    expect(screen.getByTestId('initiative-target').textContent).toContain('NOWHERE-1 has no record');
  });

  it('records to check name the local edit, the stale record and the disputed link', async () => {
    openAt(PLAN + '&initiative=all');
    const text = (await screen.findByTestId('initiative-reconcile')).textContent;
    for (const line of [...ready.localEdits, ...ready.stale]) expect(text).toContain(localStamps(line));
    expect(text).not.toMatch(/\d{4}-\d\d-\d\dT\d\d:\d\d/);
    expect(text).toContain('Record and plan disagree');
  });
});

describe('Initiatives: what is recorded between two of them', () => {
  it('all initiatives compares each two: named links with their source, coverage, and four answers kept apart', async () => {
    openAt(PLAN + '&initiative=all');
    const none = await screen.findByTestId('initiative-between-HARBOUR-1-MILL-1');
    expect(none.querySelector('p').textContent).toBe('No recorded link · Files known for 11 of 23 open steps');
    expect(none.textContent).toContain('A missing link is not proof that they are independent.');
    expect([...none.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Dependencies', 'Files', 'People', 'Capacity']);
    expect(none.textContent).toContain('BOLLARD-1 and SACK-1No recorded link. They share no initiative');
    const linked = screen.getByTestId('initiative-between-HARBOUR-1-loops');
    expect(linked.textContent).toContain('5 recorded links');
    expect(linked.textContent).toContain('DOCK-1 before FERRY-1Source: record alpha:docs/features/FERRY-1/feature.json depends_on');
    expect(linked.textContent).toContain('compose/src/dock/quay.js (QUAY-1 and DOCK-1)');
    fireEvent.click(within(linked).getAllByRole('button', { name: 'FERRY-1' })[0]);
    expect((await screen.findByTestId('initiative-step')).textContent).toContain('FERRY-1');
  });

  it('one target shows no comparison, and the possible groups say they cover all work', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1');
    const groups = await screen.findByTestId('initiative-groups');
    expect(groups.textContent).toContain('Possible groups across all work');
    expect(groups.textContent).toContain('not only Port open');
    expect(screen.queryByTestId('initiative-between')).toBeNull();
  });

  it('a clear step says why it is or is not clear of each other clear step', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1');
    fireEvent.click(await screen.findByTestId('initiative-step-QUAY-1'));
    const text = (await screen.findByTestId('initiative-step-against')).textContent;
    expect(text).toContain('DOCK-1Independent by recorded links. Neither waits on the other in this graph.Files: Both cover compose/src/dock/quay.js');
    expect(text).toContain('SACK-1No recorded link. They share no initiative');
  });
});

describe('Initiatives: the graph', () => {
  /** Points at most 1px apart on an "M/L/C" path. */
  function walk(d) {
    const points = [];
    let at;
    for (const [, kind, rest] of d.matchAll(/([MLC])([^MLC]+)/g)) {
      const n = rest.trim().split(/[ ,]+/).map(Number);
      const end = n.slice(-2);
      const [p0, p1, p2] = kind === 'C' ? [at, n.slice(0, 2), n.slice(2, 4)] : [at ?? end, at ?? end, end];
      const steps = 1 + Math.ceil(2 * (Math.abs(end[0] - p0[0]) + Math.abs(end[1] - p0[1])));
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps, u = 1 - t;
        points.push([0, 1].map((k) => (kind === 'C' ? u ** 3 * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t ** 3 * end[k] : u * p0[k] + t * end[k])));
      }
      at = end;
    }
    return points;
  }

  function crossings(graph, places) {
    const cards = graph.levels.flat();
    return cards.flatMap((n) => n.parents.map((id) => [id, n])).filter(([id, n]) => walk(places.path(id, n)).some(([x, y]) =>
      cards.some((c) => c.id !== id && c !== n && Math.abs(x - places.x(c)) < 73 && Math.abs(y - places.y(c)) < places.card / 2 - 6)));
  }

  it('no connector passes through a card it does not belong to, even past full columns', () => {
    const ids = Array.from({ length: 30 }, (_, i) => i);
    const pieces = ids.map((i) => ({ id: 'S' + i, name: 'S' + i }));
    // Five columns of six. Every step waits on one in the column before it, and many on one two to four columns back.
    const edges = ids.flatMap((i) => [6, 12, 17, 25].filter((back, k) => i >= back && (k === 0 || (i * 7 + k) % 3 !== 0)).map((back) => ({ from: 'S' + (i - back), to: 'S' + i })));
    const graph = layout({ pieces }, edges);
    const places = placesOf(graph);
    expect(graph.levels.length).toBeGreaterThan(4);
    expect(edges.length).toBeGreaterThan(40);
    expect(crossings(graph, places)).toEqual([]);
    const straight = { ...places, path: (id, n) => 'M' + (places.x(graph.nodes.get(id)) + 79) + ' ' + places.y(graph.nodes.get(id)) + ' L' + (places.x(n) - 79) + ' ' + places.y(n) };
    expect(crossings(graph, straight).length).toBeGreaterThan(5); // the check itself can fail
    for (const n of graph.levels.flat()) {
      const ports = n.parents.map((id) => walk(places.path(id, n)).at(-1)[1]);
      expect(new Set(ports).size).toBe(ports.length);
      expect(ports.every((y) => Math.abs(y - places.y(n)) < places.card / 2)).toBe(true);
    }
  });

  it('a card has a short title over its whole ID, and inspecting a step keeps the chain of the target lit', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1');
    fireEvent.click(await screen.findByRole('button', { name: 'Graph' }));
    const graph = screen.getByTestId('initiative-graph');
    const card = (code) => graph.querySelector('.canvas [data-focus="node:' + code + '"]');
    expect(card('CRANE-1').querySelector('strong').textContent).toBe('Crane');
    expect(card('CRANE-1').querySelector('small').textContent).toBe('CRANE-1');
    const lit = () => [...graph.querySelectorAll('[data-link]')].filter((p) => p.getAttribute('stroke') === 'var(--accent)').map((p) => p.dataset.link);
    const chain = lit();
    expect(chain.length).toBeGreaterThan(1);
    const aside = [...graph.querySelectorAll('.canvas .node.dim')][0];
    act(() => aside.focus());
    expect(lit()).toEqual(expect.arrayContaining(chain));
    expect(card('CRANE-1').className).not.toContain('dim');
    expect(aside.className).not.toContain('dim');
  });
});

// ---- 4. The step drawer -----------------------------------------------------------------------------------------------
describe('Initiatives: the step drawer', () => {
  it('shows why, what it unlocks and its source; a linked step opens over it, Back and Escape return focus to the row', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1');
    const row = await screen.findByTestId('initiative-step-CRANE-1');
    row.focus();
    fireEvent.click(row);
    const drawer = within(await screen.findByTestId('overview-drawer'));
    expect(drawer.getByTestId('initiative-step-why').textContent).toContain('Blocked');
    expect(drawer.getByTestId('initiative-step').textContent).toContain('record alpha:docs/features/FERRY-1/feature.json depends_on');
    fireEvent.click(drawer.getByRole('button', { name: /^FERRY-1/ }));
    expect(drawer.getAllByRole('heading', { level: 2 }).at(-1).textContent).toBe('FERRY-1');
    fireEvent.click(drawer.getByRole('button', { name: 'Back' }));
    expect(drawer.getAllByRole('heading', { level: 2 }).at(-1).textContent).toBe('Crane');
    fireEvent(screen.getByTestId('overview-drawer'), new Event('cancel', { cancelable: true }));
    expect(screen.queryByTestId('overview-drawer')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('initiative-step-CRANE-1')));
    expect(window.location.search).not.toContain('step=');
  });

  it('a first step inside a slice, a later slice and a hold on the start read as three different things', async () => {
    const drawerOf = async (code) => {
      openAt(PLAN + '&initiative=HARBOUR-1');
      fireEvent.click(await screen.findByTestId('initiative-step-' + code));
      return screen.findByTestId('initiative-step');
    };
    const rope = await drawerOf('ROPE-1');
    expect(within(rope).getByTestId('initiative-timing-first_step').textContent).toMatch(/^the first knotFirst step inside slice 1, does not hold the start/);
    expect(within(rope).getByTestId('initiative-timing-later_slice').textContent).toMatch(/^the rope is testedApplies to slice 2 only, does not hold the start/);
    expect(rope.textContent).not.toContain('Applies to a later slice');
    cleanup();
    expect(within(await drawerOf('ANCHOR-1')).getByTestId('initiative-timing-start').textContent).toMatch(/^a chain is boughtHolds the start/);
  });

  it('a local edit is named beside the committed status that is used', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1&step=LAMP-1');
    fireEvent.click(await screen.findByTestId('initiative-step-LAMP-1'));
    expect((await screen.findByTestId('initiative-step-record')).textContent).toContain('Committed COMPLETE');
    expect(screen.getByTestId('initiative-step-local').textContent).toContain('status PLANNED');
  });

  it('a step whose change is not committed says so on its row and in the reason of the lead', async () => {
    const reading = copy();
    for (const e of Object.values(reading.entries)) if (e.kind !== 'conflict') e.waits = ['LAMP-1'];
    net.by.a = reading;
    openAt(PLAN + '&initiative=HARBOUR-1');
    const said = 'The folder says planned, but that is not committed. The committed status, complete, counts until you commit the change';
    expect((await screen.findByTestId('initiative-step-LAMP-1')).textContent).toContain(said);
    expect(screen.getByTestId('initiative-lead').textContent).toContain(said);
  });

  it('a link to a step that no target waits on opens its initiative with that step in focus', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1&step=QUAY-1');
    const row = await screen.findByTestId('initiative-step-QUAY-1');
    await waitFor(() => expect(document.activeElement).toBe(row));
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(screen.getByTestId('initiative-targets')).toBeTruthy();
  });
});

// ---- 5. What could not be read ----------------------------------------------------------------------------------------
describe('Initiatives: readings that are missing, old or partial', () => {
  it('no config, an invalid config and an empty one are three different answers', async () => {
    for (const [doc, id, text] of [
      [none('unconfigured', { setup: 'Add a file.' }), 'initiatives-unconfigured', 'Add a file.'],
      [none('invalid', { error: 'trees is not a list' }), 'initiatives-invalid', 'trees is not a list'],
      [none('empty', {}), 'initiatives-empty', 'lists no initiatives'],
    ]) {
      resetInitiativePaths(); net.by.a = doc;
      openAt(PLAN + '&initiative=all');
      expect((await screen.findByTestId(id)).textContent).toContain(text);
      cleanup();
    }
  });

  it('a failed refresh keeps the last reading with its time, makes no start claim, and Retry recovers', async () => {
    openAt(PLAN + '&initiative=HARBOUR-1');
    await screen.findByTestId('initiative-target');
    net.by.a = new Error('boom');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    const notice = await screen.findByTestId('initiatives-stale');
    expect(notice.textContent).toMatch(/^The last refresh failed\. Showing the reading from /);
    expect(warn.mock.calls.flat().join()).toContain('WARNING the initiative reading failed');
    warn.mockRestore();
    expect(screen.getByTestId('initiative-lead').textContent).toContain('Reading out of date');
    expect(screen.getByTestId('initiative-step-DOCK-1').getAttribute('aria-label')).toContain('Not confirmed');
    net.by.a = copy();
    fireEvent.click(within(notice).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByTestId('initiatives-stale')).toBeNull());
  });

  it('a first read that fails is an error with Retry, and an incomplete one names what is missing', async () => {
    net.by.a = new Error('down');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    openAt(PLAN + '&initiative=all');
    expect((await screen.findByTestId('initiatives-unavailable')).textContent).toMatch(/^The initiatives could not be read\. (?!.*down)/);
    warn.mockRestore();
    net.by.a = { ...structuredClone(incomplete), observedAt: new Date().toISOString() };
    fireEvent.click(within(screen.getByTestId('initiatives-unavailable')).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('initiatives-incomplete')).toBeTruthy();
    expect(screen.getByTestId('initiative-warnings').textContent).toContain('origin/never-pushed');
  });

  it('A, then B, then A: a late answer for a workspace that was left is never shown', async () => {
    let release;
    net.hold.a = new Promise((r) => { release = r; });
    net.by.b = none('unconfigured', { setup: 'B has none.' });
    const view = openAt(PLAN + '&initiative=all');
    const to = (id) => {
      net.ws = { workspace: { id, root: '/work/' + id } };
      view.rerender(<FirstScreen search={window.location.search} since={null} pollMs={600000} />);
    };
    to('b');
    expect((await screen.findByTestId('initiatives-unconfigured')).textContent).toContain('B has none.');
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByTestId('initiatives-unconfigured')).toBeTruthy();
    expect(screen.queryByTestId('initiative-lead')).toBeNull();
    to('a');
    expect(await screen.findByTestId('initiative-lead')).toBeTruthy();
    expect(screen.queryByTestId('initiatives-unconfigured')).toBeNull();
  });
});

// ---- 6. The ways in ---------------------------------------------------------------------------------------------------
describe('Initiatives: the home line and the Roadmap link', () => {
  it('home has one line that opens the usual target, and Back returns focus to it', async () => {
    openAt('/?view=first');
    const line = await screen.findByTestId('home-initiative');
    expect(line.textContent).toMatch(/^Port open · 3 steps · /);
    line.focus();
    fireEvent.click(line);
    expect(window.location.search).toBe('?view=first&tab=plan&initiative=HARBOUR-1&target=PORT-1');
    await screen.findByTestId('initiative-target');
    await back();
    const lineAgain = await screen.findByTestId('home-initiative');
    await waitFor(() => expect(document.activeElement).toBe(lineAgain));
    expect(window.history.state?.ovPlace).toBeUndefined();
  });

  it('home says nothing when no initiative is set up, and a short line when the setup is broken', async () => {
    net.by.a = none('unconfigured', { setup: 'Add a file.' });
    openAt('/?view=first');
    await waitFor(() => expect(net.calls.some((c) => c.startsWith('/api/initiative-paths'))).toBe(true));
    await screen.findByTestId('overview-nav-plan');
    expect(screen.queryByTestId('home-initiative')).toBeNull();
    cleanup(); resetInitiativePaths();
    net.by.a = none('invalid', { error: 'bad' });
    openAt('/?view=first');
    expect((await screen.findByTestId('home-initiative')).textContent).toContain('Initiative setup needs attention');
  });

  it('a Roadmap feature opens in each initiative that holds it, in one history step', async () => {
    window.history.pushState(null, '', '/?view=roadmap-map&node=feature:DOCK-1&open=block:1');
    const before = window.history.length;
    render(<InitiativeLinks id="DOCK-1" />);
    const links = within(await screen.findByTestId('feature-initiatives')).getAllByRole('button');
    expect(links.map((b) => b.textContent)).toEqual(['Show in Dependencies: Harbour', 'Show in Dependencies: Loops']);
    links[0].focus();
    fireEvent.click(links[0]);
    expect(window.location.search).toBe('?view=first&tab=plan&initiative=HARBOUR-1&target=PORT-1&step=DOCK-1');
    expect(window.history.length).toBe(before + 1);
    cleanup();
    await back();
    render(<InitiativeLinks id="DOCK-1" />);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Show in Dependencies: Harbour'));
  });

  it.each([['OLD-1', 'parked', 'alpha:docs/features/OLD-1/feature.json'], ['TOOL-1', 'done', 'alpha:docs/features/TOOL-1/feature.json']])(
    'a Roadmap link to %s (%s) lands on a read-only entry with its state and source, through Back, Forward and a reload', async (code, state, source) => {
      window.history.pushState(null, '', '/?view=roadmap-map&node=feature:' + code + '&open=block:1');
      render(<InitiativeLinks id={code} />);
      fireEvent.click(within(await screen.findByTestId('feature-initiatives')).getAllByRole('button')[0]);
      cleanup();
      const url = window.location.search;
      expect(url).toContain('&step=' + code);
      const lands = async () => {
        const entry = await screen.findByTestId('initiative-selected');
        const row = within(entry).getByRole('button');
        await waitFor(() => expect(document.activeElement).toBe(row)); // the focus is set after the entry is drawn
        expect(row.textContent).toContain(state);
        expect(row.textContent).toContain(source);
        expect(screen.queryByTestId('initiative-step-' + code)).toBeNull();
        return row;
      };
      openAt('/' + url);
      fireEvent.click(await lands());
      expect((await screen.findByTestId('initiative-step')).textContent).toContain('Not open: ' + state);
      fireEvent.click(within(screen.getByTestId('overview-drawer')).getByLabelText('Close'));
      fireEvent.click(screen.getByTestId('overview-nav-work'));
      await back();
      expect(window.location.search).toBe(url);
      await lands();
      await forward();
      expect(screen.queryByTestId('initiative-selected')).toBeNull();
      cleanup();
      openAt('/' + url);
      await lands();
    });

  it('a feature in no initiative has no link, and a failed reading is a line', async () => {
    const view = render(<InitiativeLinks id="NOT-IN-ONE-1" />);
    await waitFor(() => expect(net.calls.length).toBe(1));
    expect(view.container.textContent).toBe('');
    cleanup(); resetInitiativePaths();
    net.by.a = new Error('down');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<InitiativeLinks id="DOCK-1" />);
    expect(await screen.findByTestId('feature-initiatives-failed')).toBeTruthy();
    warn.mockRestore();
  });
});

it('draws a prerequisite with no record only while an open step waits on it, never for a finished one', () => {
  const entry = (code, kind, state) => ({ code, kind, state, title: null, start: { answer: 'waiting', reasons: [] } });
  const entries = { OPEN: entry('OPEN', 'open', 'waiting'), DONE: entry('DONE', 'out', 'done'), 'LOST-1': entry('LOST-1', 'out', 'no record'), 'LOST-2': entry('LOST-2', 'out', 'no record') };
  const edges = [{ from: 'LOST-1', to: 'OPEN', origin: 'x' }, { from: 'LOST-2', to: 'DONE', origin: 'x' }];
  const graph = graphOf({ entries, blockers: [] }, { trees: [{ members: Object.keys(entries), edges }] });
  expect(graph.pieces.map((p) => p.id)).toEqual(['OPEN', 'LOST-1']);
});

it('a held graph keeps its selection, suppresses live capacity and can show only the target and its prerequisites', async () => {
  const { Initiatives, withCurrent } = await import('../../src/overview/Initiatives.jsx');
  const data = copy();
  const revision = 'd'.repeat(32);
  function Page() {
    const [pick, choose] = React.useState({
      initiative: 'HARBOUR-1', target: 'CUSTOMS-1', step: null, revision, layout: 'graph',
    });
    const initiatives = withCurrent({ held: true, id: revision, data });
    return <Initiatives workspaceId="test" initiatives={initiatives} initiative={pick} setInitiative={choose} setInitiativeView={() => {}} />;
  }
  render(<Page />);
  const url = new URL(screen.getByRole('link', { name: 'Review in Portfolio' }).href);
  expect(url.searchParams.get('rm')).toBe('test');
  expect(url.searchParams.get('rm_tab')).toBe('portfolio');
  const origin = new URLSearchParams(url.searchParams.get('rm_fromInitiative'));
  expect(origin.get('ipRevision')).toBe(revision);
  expect(origin.get('ipView')).toBe('graph');
  expect(origin.get('target')).toBe('CUSTOMS-1');
  expect(screen.queryByTestId('initiative-capacity')).toBeNull();
  expect(screen.getByTestId('initiative-lead').textContent).toContain('Live capacity and start decisions are excluded');
  const nodes = () => [...screen.getByTestId('initiative-graph').querySelectorAll('.canvas .node')].map((el) => el.dataset.focus.slice(5));
  const original = nodes();
  fireEvent.click(button('Target and prerequisites only'));
  const target = data.trees[0].targets.find((t) => t.key === 'CUSTOMS-1');
  expect(nodes().length).toBeLessThan(original.length);
  expect(nodes()).toContain(target.end);
  expect(nodes().every((id) => target.scope.includes(id))).toBe(true);
  fireEvent.click(button('List'));
  expect(screen.getByTestId('initiative-list')).toBeTruthy();
  fireEvent.click(button('Graph'));
  expect(button('Target and prerequisites only').getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(button('Target and prerequisites only'));
  expect(nodes()).toEqual(original);
});

it('keeps the live layout switch usable after widening a target graph', async () => {
  openAt(PLAN + '&initiative=HARBOUR-1&target=CUSTOMS-1');
  fireEvent.click(await screen.findByRole('button', { name: 'Graph' }));
  const scope = () => button('Target and prerequisites only');
  fireEvent.click(scope());
  expect(window.location.search).toContain('ipScope=target');
  fireEvent.click(scope());
  expect(window.location.search).not.toContain('ipView');
  expect(scope().getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(button('List'));
  expect(screen.queryByTestId('initiative-list')).toBeTruthy();
  fireEvent.click(button('Lanes'));
  expect(screen.queryByTestId('initiative-lanes')).toBeTruthy();
  expect(window.location.search).toContain('target=CUSTOMS-1');
});
