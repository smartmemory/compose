// COMP-DAY-PROJECTS-LIST-1: the Projects list of the Live work view (frozen notes: smart-memory-ops
// units/COMP-DAY-PROJECTS-LIST-1/real-use-notes.md). Source rule first (lookData.projectOf / projectsFrom / projectRows),
// then the view: list, focus, count = list, Unassigned, niceties, nothing else changed.
import React from 'react';
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import {
  buildLookData, itemsFor, quietFor, projectOf, projectsFrom, projectRows, projectView, inProject, UNASSIGNED,
} from '../../src/components/cockpit/ops/lookData.js';
import { LiveWork, fragmentView, initialViewFrom, withProjectParam } from '../../src/components/cockpit/ops/LiveWorkView.jsx';

const OFF = 480; // SGT
const NOW = Date.parse('2026-12-01T17:20:00+08:00');
const T = (hhmm, day = '2026-12-01') => `${day}T${hhmm}:00+08:00`;
const INDEX = {
  asOf: '2026-12-01T09:20:00Z',
  units: [
    { id: 'SM-LANDED-1', lane: 'main', title: 'Landed today', state: 'landed', landedAt: T('10:05') },
    { id: 'SM-RUN-1', lane: 'main', title: 'Running', state: 'author', dispatchedAt: T('09:00') },
    { id: 'SM-OPS-1', lane: 'ops', title: 'Ops review', state: 'review', readyAt: T('11:00') },
    { id: 'SM-QUIET-1', lane: 'ops', title: 'Filed only', state: 'filed' },
    { id: 'COMP-FORGE-1', lane: 'forge', title: 'Compose or stratum', state: 'review', dispatchedAt: T('12:00') },
    { id: 'CAD-1', lane: 'cadence', title: 'Cadence work', state: 'author', dispatchedAt: T('13:00') },
    { id: 'CAD-2', lane: 'cadence', title: 'Cadence yesterday', state: 'landed', landedAt: T('15:00', '2026-11-30') },
    // a COMP- id on a lane no project claims: Unassigned, never "Compose" by its prefix
    { id: 'COMP-LEAD-1', lane: 'lead-features', title: 'Lead feature', state: 'author', dispatchedAt: T('14:00') },
    { id: 'HUB-1', lane: 'hub', title: 'Hub row', state: 'author', dispatchedAt: T('08:00') },
  ],
};
const MODEL = {
  configured: true,
  projects: [{ name: 'smartmemory', label: 'SmartMemory' }, { name: 'forge', label: 'Forge' }, { name: 'trader', label: 'Trader' }],
  laneIndex: {
    main: { project: 'smartmemory', label: 'SmartMemory', laneIds: ['main'], modules: [] },
    ops: { project: 'smartmemory', label: 'SmartMemory', laneIds: ['ops'], modules: [] },
    forge: { project: 'forge', label: 'Forge', laneIds: ['compose', 'stratum'], modules: ['compose', 'stratum'] },
    cadence: { project: 'forge', label: 'Forge', laneIds: ['cadence'], modules: ['cadence'] },
    trader: { project: 'trader', label: 'Trader', laneIds: ['trader'], modules: [] },
  },
};
const PROJECTS = projectsFrom({ model: MODEL, error: null });
const data = (projects = PROJECTS) => buildLookData(INDEX, { projects, now: NOW, offsetMin: OFF });
const TODAY = '2026-12-01';

describe('project source (one declared source: the project model)', () => {
  it('a block takes its stamp lane\'s project; one module only when the lane names exactly one', () => {
    expect(projectOf({ lane: 'main' }, PROJECTS)).toEqual({ project: 'SmartMemory', projectName: 'smartmemory', module: null, projectState: 'assigned' });
    expect(projectOf({ lane: 'cadence' }, PROJECTS).module).toBe('cadence');
    expect(projectOf({ lane: 'forge' }, PROJECTS)).toMatchObject({ project: 'Forge', module: null });
  });

  it('a lane no project claims is Unassigned, whatever the id looks like (no prefix guess)', () => {
    expect(projectOf({ id: 'COMP-LEAD-1', lane: 'lead-features' }, PROJECTS)).toMatchObject({ project: UNASSIGNED, projectState: 'unassigned' });
  });

  it('an unread, loading or unconfigured model gives no block a project', () => {
    for (const snap of [{ model: null, error: 'boom' }, { model: null, error: null }, { model: { configured: false, projects: [] }, error: null }]) {
      const p = projectsFrom(snap);
      expect(p.status).not.toBe('ok');
      expect(projectOf({ lane: 'main' }, p)).toMatchObject({ project: null, projectState: 'unknown' });
    }
    expect(projectsFrom({ model: null, error: 'boom' })).toMatchObject({ status: 'error', error: 'boom' });
    expect(projectsFrom({ model: null, error: null }).status).toBe('loading');
    expect(projectsFrom({ model: { configured: false, projects: [] }, error: null }).error).toBe('No projects are set up in Compose.');
  });

  it('the join stamps every item with its project and keeps the model order', () => {
    const d = data();
    expect(d.projectsStatus).toBe('ok');
    expect(d.projectOrder).toEqual(['SmartMemory', 'Forge', 'Trader']);
    const today = [...itemsFor(d, TODAY), ...quietFor(d, TODAY)];
    expect(Object.fromEntries(today.map((i) => [i.id, i.module ? `${i.project}/${i.module}` : i.project]))).toEqual({
      'SM-LANDED-1': 'SmartMemory', 'SM-RUN-1': 'SmartMemory', 'SM-OPS-1': 'SmartMemory', 'SM-QUIET-1': 'SmartMemory',
      'COMP-FORGE-1': 'Forge', 'CAD-1': 'Forge/cadence', 'COMP-LEAD-1': UNASSIGNED, 'HUB-1': UNASSIGNED,
    });
  });
});

describe('projectRows (note 1 LIST, note 3 COUNT = LIST, note 4 UNASSIGNED)', () => {
  it('rows sorted by count, model order breaks ties, an empty project still listed, rows plus Unassigned sum to All', () => {
    const d = data();
    const list = projectRows(itemsFor(d, TODAY), quietFor(d, TODAY), d.projectOrder);
    expect(list.all).toBe(8);
    expect(list.rows.map((r) => [r.label, r.count])).toEqual([['SmartMemory', 4], ['Forge', 2], ['Trader', 0]]);
    expect(list.rows[1].modules.map((m) => [m.key, m.count])).toEqual([['Forge/cadence', 1]]);
    expect(list.unassigned.count).toBe(2);
    expect(list.rows.reduce((n, r) => n + r.count, 0) + list.unassigned.count).toBe(list.all);
    expect(list.unknown).toBe(0);
  });

  it('open and landed per row (the tip), the quiet group counted', () => {
    const d = data();
    const sm = projectRows(itemsFor(d, TODAY), quietFor(d, TODAY), d.projectOrder).rows[0];
    expect(sm).toMatchObject({ count: 4, open: 3, landed: 1 });
  });

  it('every row count equals the blocks left after focusing it, on a day and on the week', () => {
    const d = data();
    for (const day of [TODAY, '2026-11-30', 'week']) {
      const list = projectRows(itemsFor(d, day), quietFor(d, day), d.projectOrder);
      for (const r of [...list.rows, ...list.rows.flatMap((x) => x.modules), list.unassigned]) {
        const v = projectView(d, r.key);
        expect(itemsFor(v, day).length + quietFor(v, day).length, `${day} ${r.key}`).toBe(r.count);
      }
    }
  });

  it('a picked module with no blocks in range keeps its row at 0', () => {
    const d = data();
    const list = projectRows(itemsFor(d, TODAY), quietFor(d, TODAY), d.projectOrder, 'Forge/stratum');
    expect(list.rows.find((r) => r.key === 'Forge').modules.map((m) => [m.key, m.count])).toEqual([['Forge/cadence', 1], ['Forge/stratum', 0]]);
  });

  it('inProject: a project row holds its modules; a module row only its own', () => {
    const cad = { project: 'Forge', module: 'cadence' };
    expect(inProject(cad, 'Forge')).toBe(true);
    expect(inProject(cad, 'Forge/cadence')).toBe(true);
    expect(inProject(cad, 'Forge/stratum')).toBe(false);
    expect(inProject({ project: null }, UNASSIGNED)).toBe(false);
  });
});

describe('the URL keeps the pick', () => {
  it('?proj= is read (a sketch-style #proj= too) and written with every other parameter kept', () => {
    expect(fragmentView('#look=board&proj=Forge%2Fcadence')).toEqual({ look: 'board', proj: 'Forge/cadence' });
    expect(initialViewFrom('?view=day&proj=Forge', '#look=sky')).toEqual({ look: 'sky', proj: 'Forge' });
    expect(withProjectParam('?view=day', 'Forge/cadence')).toBe('?view=day&proj=Forge%2Fcadence');
    expect(withProjectParam('?view=day&proj=Forge', null)).toBe('?view=day');
    expect(withProjectParam('?proj=Forge', null)).toBe('');
  });
});

describe('the view', () => {
  const ok = { status: 'ok', data: INDEX, error: null };
  const mount = (props = {}) => render(<LiveWork source={ok} projects={PROJECTS} now={NOW} reducedMotion settings={null} {...props} />);
  const rows = () => within(screen.getByTestId('look-projects-list')).getAllByRole('option');
  const row = (k) => screen.getByTestId(`look-project-${k}`);
  // drawn blocks: the look's blocks plus the folded group's, opened
  const drawn = () => {
    const stage = within(screen.getByTestId('look-stage')).queryAllByTestId('look-block').length;
    const t = screen.queryByTestId('look-quiet-toggle');
    if (t && t.getAttribute('aria-expanded') === 'false') fireEvent.click(t);
    return stage + (screen.queryByTestId('look-quiet-blocks') ? within(screen.getByTestId('look-quiet-blocks')).getAllByTestId('look-block').length : 0);
  };
  beforeEach(() => { window.history.replaceState(null, '', '/'); });
  afterEach(cleanup);

  it('note 1 LIST: All N, projects by count, module under its project, Unassigned last', () => {
    mount();
    expect(rows().map((r) => `${r.textContent}`)).toEqual(['All8', 'SmartMemory4', 'Forge2', 'cadence1', 'Trader0', 'Unassigned2']);
    expect(row('all').getAttribute('aria-selected')).toBe('true');
  });

  it('note 2 + note 3: a click focuses Flow on the project, the drawn blocks equal its count; again clears', () => {
    mount();
    expect(drawn()).toBe(8);
    fireEvent.click(row('SmartMemory'));
    expect(row('SmartMemory').getAttribute('aria-selected')).toBe('true');
    expect(row('all').getAttribute('aria-selected')).toBe('false');
    expect(drawn()).toBe(Number(row('SmartMemory').dataset.count));
    expect(window.location.search).toBe('?proj=SmartMemory');
    fireEvent.click(row('SmartMemory'));
    expect(row('all').getAttribute('aria-selected')).toBe('true');
    expect(window.location.search).toBe('');
  });

  it('note 2: the pick survives a look toggle and a day/week switch; All clears it', () => {
    mount();
    fireEvent.click(row('Forge'));
    for (const look of ['sky', 'board', 'flow']) {
      fireEvent.click(screen.getByTestId(`look-btn-${look}`));
      expect(row('Forge').getAttribute('aria-selected')).toBe('true');
      expect(screen.getByTestId('look-head').textContent).toMatch(/^2 items/);
    }
    fireEvent.click(screen.getByTestId('look-day-week'));
    expect(row('Forge').getAttribute('aria-selected')).toBe('true');
    expect(row('Forge').dataset.count).toBe('3'); // + CAD-2 landed yesterday
    expect(drawn()).toBe(3);
    fireEvent.click(row('all'));
    expect(row('all').getAttribute('aria-selected')).toBe('true');
  });

  it('note 2: a reload keeps the pick (?proj= in the URL)', () => {
    mount({ initialView: { proj: 'Forge/cadence' } });
    expect(row('Forge/cadence').getAttribute('aria-selected')).toBe('true');
    expect(drawn()).toBe(1);
  });

  it('note 3: lane chips and project rows each count with the other filter applied', () => {
    mount();
    fireEvent.click(row('SmartMemory'));
    expect(screen.getByTestId('look-lane-all').textContent).toContain('4');
    fireEvent.click(screen.getByTestId('look-lane-ops'));
    expect(row('SmartMemory').dataset.count).toBe('2');
    expect(drawn()).toBe(2);
  });

  it('note 4: Unassigned holds the unclaimed lanes, stated and focusable', () => {
    mount();
    fireEvent.click(row(UNASSIGNED));
    expect(drawn()).toBe(2);
    const labels = within(screen.getByTestId('look-stage')).getAllByTestId('look-block').map((b) => b.getAttribute('aria-label')).join(' ');
    expect(labels).toContain('Lead feature');
    expect(labels).toContain('Hub row');
  });

  it('note 5: arrows move, Enter picks, Esc clears', () => {
    mount();
    rows()[0].focus();
    fireEvent.keyDown(rows()[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(row('SmartMemory'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });
    expect(row('Forge').getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(row('SmartMemory'));
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(row('all').getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(row('all'));
  });

  it('note 5: one row is in the tab order (roving tabindex)', () => {
    mount();
    expect(rows().filter((r) => r.tabIndex === 0)).toHaveLength(1);
  });

  it('note 5: hover or focus shows open and landed counts', () => {
    mount();
    fireEvent.mouseEnter(row('SmartMemory'));
    expect(screen.getByTestId('look-project-tip').textContent).toBe('SmartMemory on Today: open 3, landed 1');
    expect(row('SmartMemory').getAttribute('aria-describedby')).toBe('look-project-tip');
    fireEvent.mouseLeave(row('SmartMemory'));
    expect(screen.queryByTestId('look-project-tip')).toBeNull();
    fireEvent.focus(row('Forge/cadence'));
    expect(screen.getByTestId('look-project-tip').textContent).toBe('Forge / cadence on Today: open 1, landed 0');
  });

  it('note 5: a picked project with no blocks in range says so', () => {
    mount();
    fireEvent.click(row('Trader'));
    expect(screen.getByTestId('look-empty-flow').textContent).toBe('No blocks for Trader on today. Pick All or another project to see the rest.');
  });

  it('note 5: a narrow panel collapses the list to a select with the same rows; a wide one shows no select', () => {
    mount({ narrow: false });
    expect(screen.queryByTestId('look-projects-select')).toBeNull();
    cleanup();
    mount({ narrow: true });
    expect(screen.queryByTestId('look-projects-list')).toBeNull();
    const sel = screen.getByTestId('look-projects-select');
    expect([...sel.options].map((o) => o.textContent)).toEqual(['All (8)', 'SmartMemory (4)', 'Forge (2)', '  - cadence (1)', 'Trader (0)', 'Unassigned (2)']);
    fireEvent.change(sel, { target: { value: 'Forge' } });
    expect(screen.getByTestId('look-projects-select').value).toBe('Forge');
    expect(drawn()).toBe(2);
    expect(window.location.search).toBe('?proj=Forge');
  });

  it('an unread project model lists All only and says why; a pick from the URL waits, it never filters to nothing', () => {
    mount({ projects: projectsFrom({ model: null, error: 'GET /api/projects 500' }), initialView: { proj: 'Forge' } });
    expect(rows().map((r) => r.textContent)).toEqual(['All8']);
    expect(screen.getByTestId('look-projects-error').textContent.trim()).toBe('Projects could not be read. No block is given a project.');
    expect(drawn()).toBe(8);
  });

  it('the panel names the project (and module) of a block', () => {
    mount();
    fireEvent.click(row('Forge/cadence'));
    fireEvent.click(within(screen.getByTestId('look-stage')).getAllByTestId('look-block')[0]);
    expect(screen.getByTestId('look-panel-project').textContent).toBe('project: Forge / cadence');
  });

  it('note 6: a block keeps its look (colour, label) when its project is focused', () => {
    mount();
    const before = within(screen.getByTestId('look-stage')).getAllByTestId('look-block').find((b) => b.getAttribute('aria-label').includes('Cadence work'));
    const style = before.getAttribute('style');
    const label = before.getAttribute('aria-label');
    fireEvent.click(row('Forge'));
    const after = within(screen.getByTestId('look-stage')).getAllByTestId('look-block').find((b) => b.getAttribute('aria-label').includes('Cadence work'));
    expect(after.getAttribute('style')).toBe(style);
    expect(after.getAttribute('aria-label')).toBe(label);
  });
});
