/**
 * COMP-ROOM-ROADMAP, boxes ROADMAP-15 and PROJECT-3: two saved plans are drawn at the same scope and the same places with what
 * differs marked, limited to a feature, a group or dates. Without two readable plans the rows stay and the page says why.
 * The network is a stub: no server, no live store.
 */
import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { Changes } from '../../src/components/roadmap/reader/Changes.jsx';

const plan = (id, title, more = {}) => ({ id, title, status: 'PLANNED', priority: 'P1', phase: 'Now', depends_on: [], ...more });
const at = (d, h = 12) => new Date(2026, 9, d, h, 30).toISOString();
const sha = (c) => c.repeat(40);
const EARLIER = [plan('F-1', 'Export'), plan('F-2', 'Import', { depends_on: ['F-1'] }), plan('F-3', 'Fax'), plan('F-9', 'Quiet')];
const LATER = [plan('F-1', 'Export'), plan('F-2', 'Import', { status: 'IN_PROGRESS', priority: 'P0' }),
  plan('F-4', 'Share', { depends_on: ['F-1', 'X-7'] }), plan('F-9', 'Quiet')];
const strip = ({ id, ...row }) => row;
const change = (id, from, to) => {
  const [before, after] = [from, to].map((rows) => rows.find((r) => r.id === id));
  return { id, before: before ? strip(before) : null, after: after ? strip(after) : null };
};
const ANSWER = { readable: true, kind: 'records', earlier: EARLIER, later: LATER, omitted: [],
  changes: ['F-2', 'F-3', 'F-4'].map((id) => change(id, EARLIER, LATER)) };
const revision = (c, ts, more = {}) => ({ sha: sha(c), ts, actor: 'Ann', reason: 'Plan ' + c, changes: [], base: null, omitted: [], kind: 'records', ...more });
const REVISIONS = [
  revision('c', at(29), { base: sha('b'), actor: null, reason: null, changes: ANSWER.changes }),
  revision('b', at(28, 23), { base: sha('a') }),
  revision('a', at(20), { changes: null }),
];
const history = (revisions, events = []) => ({ events, invalid: 0, hasLog: true, revisions, next: null });
const DATA = { cut: 'cut-1', project: 'Demo', portfolio: true, blocks: [{ id: 'g-now', title: 'Now' }, { id: 'g-later', title: 'Later' }] };
const now = (id, parent = 'g-now') => [id, { id, parent }];

let asked, answer, route;
beforeEach(() => {
  asked = [];
  answer = ANSWER;
  globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    asked.push(String(url));
    return { ok: true, status: 200, headers: new Headers(), json: async () => answer };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function Host({ start = {}, revisions = REVISIONS, more = null, data = DATA, items, parts, onRoadmapSwitch }) {
  const [state, setRoute] = useState({ tab: 'history', ...start });
  route = state;
  const go = (next) => setRoute((r) => ({ ...r, ...next }));
  return <section className="rr"><Changes workspace="ws-1" data={data} route={state} go={go}
    onRoadmapSwitch={onRoadmapSwitch}
    index={{ byId: new Map(items ?? [now('F-1'), now('F-2'), now('F-4', 'g-later'), now('F-9')]) }}
    report={{ data: { ...history(revisions), ...parts }, more }} /></section>;
}
const openPlans = () => fireEvent.click(screen.getByRole('button', { name: 'Compare plans' }));
const maps = async () => Promise.all(['Earlier plan', 'Later plan'].map((name) => screen.findByRole('group', { name })));
const box = (map, id) => map.querySelector('[data-rm="net-' + id + '"]');
const named = (map, id) => box(map, id).getAttribute('aria-label');
const place = (map, id) => { const { left, top } = box(map, id).style; return left + ' ' + top; };

describe('two saved plans beside each other', () => {
  it('draws a combined roadmap twice at the same places and marks what differs', async () => {
    render(<Host />);
    openPlans();
    const [earlier, later] = await maps();
    for (const id of ['F-1', 'F-2', 'F-3', 'F-4']) expect(place(later, id)).toBe(place(earlier, id));
    expect(box(earlier, 'F-9')).toBeNull(); // nothing differs there, counted below
    expect(screen.getByText('1 item without a difference not drawn')).toBeTruthy();
    expect(named(earlier, 'F-4')).toContain('Not in this plan yet');
    expect(named(later, 'F-4')).toContain('Added');
    expect(named(earlier, 'F-3')).toContain('Removed later');
    expect(named(later, 'F-3')).toContain('No longer in this plan');
    expect(box(later, 'F-2').dataset.mark).toBe('changed');
    // No room at all here, as on a phone: the boxes still open with their words.
    expect(box(later, 'F-2').textContent).toContain('Changed');
    expect(earlier.querySelectorAll('[data-link=lost]')).toHaveLength(1);
    expect(earlier.querySelectorAll('[data-link=gained]')).toHaveLength(0);
    expect(later.querySelectorAll('[data-link=gained]')).toHaveLength(1);
    expect(screen.getByText('1 prerequisite named that neither plan holds')).toBeTruthy();
    const links = screen.getByRole('list', { name: 'Links that differ' }).textContent;
    expect(links).toContain('New link · F-4 needs F-1');
    expect(links).toContain('Link that ended · F-2 needed F-1');
    expect(screen.getByRole('region', { name: 'F-2' }).textContent).toContain('Status: In progress');
  });

  it('keeps the comparison on compact cards and shows only the state of the side being inspected', async () => {
    render(<Host start={{ compare: 'yes' }} />);
    const [earlier, later] = await maps();
    const changed = box(later, 'F-2');
    expect(changed.querySelector('.net-status').textContent).toBe('Changed · In progress');
    expect(box(earlier, 'F-2').textContent).toContain('Changed later');
    expect(box(earlier, 'F-3').textContent).toContain('Removed later');
    expect(box(later, 'F-4').textContent).toContain('Added');
    fireEvent.pointerMove(changed);
    expect(screen.getByRole('tooltip').textContent).toContain('F-2 · Changed · In progress');
    fireEvent.pointerLeave(changed);
    const absent = box(earlier, 'F-4');
    fireEvent.pointerMove(absent);
    expect(screen.getByRole('tooltip').textContent).toContain('F-4 · Not in this plan yet');
    expect(screen.getByRole('tooltip').textContent).not.toContain('Planned');
  });

  it('keeps a legible change on both plans when the title and status no longer fit', async () => {
    render(<Host start={{ compare: 'yes' }} />);
    const [earlier, later] = await maps();
    const zoomOut = screen.getAllByRole('button', { name: 'Zoom out' })[0];
    fireEvent.click(zoomOut);
    expect(box(earlier, 'F-2').querySelector('.net-status').textContent).toBe('Changed');
    expect(box(earlier, 'F-3').querySelector('.net-status').textContent).toBe('Removed');
    expect(box(later, 'F-4').querySelector('.net-status').textContent).toBe('Added');
    expect(box(later, 'F-3').querySelector('.net-status').textContent).toBe('Absent');
    expect(named(earlier, 'F-2')).toContain('Changed later');
    expect(named(later, 'F-3')).toContain('No longer in this plan');
    expect(box(later, 'F-2').querySelector('.net-status-mark')).toBeTruthy();

    fireEvent.click(zoomOut);
    const legend = document.querySelector('.plan-legend');
    const shapes = new Set();
    for (const [map, id, mark] of [[earlier, 'F-2', 'changed'], [earlier, 'F-3', 'removed'], [later, 'F-3', 'absent'], [later, 'F-4', 'added']]) {
      const symbol = box(map, id).querySelector('.net-change-mark');
      expect(symbol).toBeTruthy();
      expect(symbol.innerHTML).toBe(legend.querySelector('[data-mark="' + mark + '"] .net-change-mark').innerHTML);
      shapes.add(symbol.innerHTML);
    }
    expect(shapes.size).toBe(4);
    expect(box(later, 'F-2').querySelector('.net-status-mark')).toBeTruthy();
    expect(box(later, 'F-3').querySelector('.net-status-mark')).toBeNull();
    fireEvent.click(zoomOut);
    expect(box(earlier, 'F-3').querySelector('.net-change-mark')).toBeTruthy();
    fireEvent.pointerMove(box(earlier, 'F-3'));
    expect(screen.getByRole('tooltip').textContent).toContain('Removed later');
  });

  it('names the source of each side and never makes up an author or a reason', async () => {
    render(<Host start={{ compare: 'yes' }} />);
    await maps();
    const sources = document.querySelector('.plan-sources').textContent;
    expect(sources).toContain('Ann · Plan a');
    expect(sources).toContain('Author unknown · Reason not recorded');
    expect(sources).toContain('Git ' + 'c'.repeat(9));
  });

  it('a day counts to its end, and the filters stay when the view changes', async () => {
    render(<Host start={{ compare: 'yes' }} />);
    fireEvent.change(screen.getByLabelText('Through'), { target: { value: '2026-10-28' } });
    await maps();
    expect(asked.at(-1)).toContain('old=' + sha('a') + '&recent=' + sha('b'));
    fireEvent.change(screen.getByLabelText('Feature'), { target: { value: 'F-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Timeline' }));
    expect(screen.getByLabelText('Through').value).toBe('2026-10-28');
    expect(screen.getByLabelText('Feature').value).toBe('F-2');
    openPlans();
    expect(route).toMatchObject({ until: '2026-10-28', feature: 'F-2' });
  });

  it('From compares with the plan as it stood before that day', async () => {
    render(<Host start={{ compare: 'yes', since: '2026-10-29' }} />);
    await maps();
    expect(asked.at(-1)).toContain('old=' + sha('b') + '&recent=' + sha('c'));
  });

  it('one feature shows its change and the work next to it, a group keeps work that has left', async () => {
    render(<Host start={{ compare: 'yes', feature: 'F-2' }} />);
    let [earlier] = await maps();
    expect(box(earlier, 'F-1')).toBeTruthy();
    expect(box(earlier, 'F-3')).toBeNull();
    expect(screen.getByText('1 item differs')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.change(screen.getByLabelText('Current group'), { target: { value: 'g-now' } });
    [earlier] = await maps();
    expect(box(earlier, 'F-3')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'F-4' })).toBeNull();
  });

  it('choosing an item marks it in both plans and says what differs', async () => {
    render(<Host start={{ compare: 'yes' }} />);
    const [earlier, later] = await maps();
    fireEvent.click(box(earlier, 'F-2'));
    expect([earlier, later].map((m) => box(m, 'F-2').getAttribute('aria-pressed'))).toEqual(['true', 'true']);
    expect(screen.getByRole('region', { name: 'Chosen item' }).textContent).toContain('Status, Priority, Prerequisites changed');
  });
});

describe('no picture', () => {
  const reason = () => screen.findByText('No picture for this choice');
  it('fewer than two plans: says so, the timeline stays, no second filter bar', async () => {
    render(<Host start={{ compare: 'yes' }} revisions={REVISIONS.slice(0, 1)} />);
    await reason();
    expect(screen.getByText(/Only one was found for this roadmap/)).toBeTruthy();
    expect(document.querySelectorAll('.rr-event')).toHaveLength(3);
    expect(screen.getAllByLabelText('From')).toHaveLength(1);
    expect(asked).toEqual([]);
  });
  it('plans kept in different forms: the recorded rows stay', async () => {
    answer = { readable: false, reason: 'source' };
    render(<Host start={{ compare: 'yes' }} />);
    await reason();
    expect(screen.getByText(/one as text and one as separate records/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Earlier plan' })).toBeNull();
    expect(screen.getByRole('region', { name: 'F-2' })).toBeTruthy();
  });
  it('no plan before the first day: reads back, then offers the oldest by its date', async () => {
    const more = vi.fn();
    const start = { compare: 'yes', since: '2026-10-10' };
    const { rerender } = render(<Host start={start} more={more} />);
    expect(more).toHaveBeenCalledTimes(1);
    rerender(<Host start={start} />);
    await reason();
    fireEvent.click(screen.getByRole('button', { name: /Compare with the oldest plan found/ }));
    await maps();
    expect(asked.at(-1)).toContain('old=' + sha('a'));
  });
  it('dates the wrong way round are not turned round', async () => {
    render(<Host start={{ compare: 'yes', since: '2026-10-29', until: '2026-10-21' }} />);
    await reason();
    expect(screen.getByText(/The later plan must follow the earlier one/)).toBeTruthy();
    expect(asked).toEqual([]);
  });
});

// F-16: an enrolled roadmap has the blocks of its old text and the initiatives of its records.
describe('the group filter of a roadmap with initiatives', () => {
  const items = [
    ['MAIL', { id: 'MAIL', title: 'Mail', parent: 'g-now', itemLevel: 'initiative' }],
    ['F-1', { id: 'F-1', parent: 'g-now', itemParent: 'MAIL' }],
    ['F-2', { id: 'F-2', parent: 'g-now', itemParent: 'F-1' }],
    ['F-4', { id: 'F-4', parent: 'g-now' }],
  ];
  const gone = [change('F-3', [plan('F-3', 'Fax', { parent: 'MAIL', phase: undefined })], [])];
  const revisions = [revision('c', at(29), { base: sha('b'), changes: [...ANSWER.changes.filter((c) => c.id !== 'F-3'), ...gone] }), REVISIONS[2]];
  const heads = () => [...document.querySelectorAll('.rr-event')].map((e) => /F-\d/.exec(e.textContent)?.[0]).filter(Boolean).sort();
  it('offers the initiatives and keeps their work, also work that was removed', async () => {
    render(<Host items={items} revisions={revisions} />);
    expect(within(screen.getByLabelText('Current group')).getByRole('option', { name: 'Mail' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Current group'), { target: { value: 'MAIL' } });
    expect(heads()).toEqual(['F-2', 'F-3']);
  });
  it('limits the comparison of two plans in the same way', async () => {
    render(<Host items={items} revisions={revisions} start={{ compare: 'yes', group: 'MAIL' }} />);
    answer = { ...ANSWER, changes: revisions[0].changes };
    await screen.findByRole('region', { name: 'F-2' });
    expect(screen.queryByRole('region', { name: 'F-4' })).toBeNull();
  });
});

// F-17: a parent shows the changes of its members and can be limited to one of them.
describe('the history of a parent roadmap', () => {
  const member = { ...history(REVISIONS.map((r) => ({ ...r, sha: r.sha.replace(/./g, (c) => ({ a: 'd', b: 'e', c: 'f' })[c]), base: r.base && 'e'.repeat(40) }))),
    workspace: 'help-desk', blocks: [{ id: 'g-now', title: 'Now' }],
    items: [{ id: 'MAIL', title: 'Mail', itemLevel: 'initiative' }, { id: 'F-2', title: 'Import', parent: 'g-now', itemParent: 'MAIL' }] };
  const parts = { members: [member], unopened: [{ workspace: 'far-away', reason: 'closed' }] };
  const show = (props) => render(<Host revisions={[REVISIONS[2]]} parts={parts} {...props} />);
  const texts = () => [...document.querySelectorAll('.rr-event')].map((e) => e.textContent);
  const choose = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it('names the project of each change, and the project that is not open here', () => {
    show();
    expect(texts().filter((x) => x.includes('help-desk') && x.includes('F-2'))).toHaveLength(1);
    expect(screen.getByRole('note').textContent).toContain('far-away');
  });
  it('limits by project, initiative and feature, and Clear brings all back', () => {
    show();
    const all = texts().length;
    choose('Project', 'help-desk');
    expect(texts().every((x) => x.includes('help-desk'))).toBe(true);
    choose('Current group', 'help-desk/MAIL');
    expect(texts()).toHaveLength(1);
    choose('Feature', 'help-desk/F-2');
    expect(texts()[0]).toContain('F-2');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(texts()).toHaveLength(all);
    expect(route.member).toBe('');
  });
  it('compares two plans of the chosen member', async () => {
    show({ start: { member: 'help-desk', compare: 'yes', feature: 'help-desk/F-2' } });
    await maps();
    expect(asked.at(-1)).toContain('&project=help-desk');
    expect(screen.getByRole('region', { name: 'F-2' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'F-4' })).toBeNull();
  });
  it('opens a changed item in its own project', () => {
    const open = vi.fn();
    show({ onRoadmapSwitch: open });
    fireEvent.click([...document.querySelectorAll('.rr-event')].find((e) => e.textContent.includes('F-2')));
    fireEvent.click(screen.getByRole('button', { name: /Open F-2 in help-desk/ }));
    expect(open).toHaveBeenCalledWith('help-desk', { tab: 'list', item: 'F-2' });
  });
  it('a project of an old address that is not there leaves a way back', () => {
    show({ start: { member: 'nobody' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show all projects' }));
    expect(texts().length).toBeGreaterThan(0);
  });
});

it('each side of a comparison names its own kind of source', async () => {
  answer = { readable: false, reason: 'source' };
  render(<Host start={{ compare: 'yes' }} revisions={[REVISIONS[0], { ...REVISIONS[2], kind: 'text' }]} />);
  await screen.findByText('No picture for this choice');
  const [old, recent] = [...document.querySelector('.plan-sources').children].map((e) => e.textContent);
  expect(old).not.toBe(recent);
  expect(old).not.toContain('feature records');
  expect(recent).toContain('feature records');
});
