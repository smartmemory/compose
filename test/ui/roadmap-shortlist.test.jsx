import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { Combination } from '../../src/components/roadmap/reader/CombinedRoadmap.jsx';

const root = 'test-portfolio';
const storage = 'compose.portfolio.shortlist.v1.' + root;
afterEach(() => { cleanup(); sessionStorage.removeItem(storage); });
const record = (id, title, depends_on = []) => ({ id, title, depends_on, status: 'PLANNED' });
const rollup = { total: 1, done: 0, blocked: 0, uncertain: 0, unavailable: 0 };
const workspace = (id, rows, children = [], links = []) => ({ id, rows, children, links, rollup });
const family = {
  root, issues: [], revision: 'a'.repeat(64),
  workspaces: [
    workspace(root, [record('GO', 'Release', ['ABC'])], ['left','right'], [{ workspace:'left', code:'ABC', status:'PLANNED' }]),
    workspace('left', [record('ABC','Private source title')]), workspace('right', [record('ABC','Independent')]),
  ],
};
function View({ data = family }) {
  const [route, set] = React.useState({});
  return <Combination family={data} route={route} go={changes => set({ ...route, ...changes })} />;
}
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const search = value => fireEvent.change(screen.getByRole('searchbox'), { target: { value } });
const panel = () => within(screen.getByRole('region', { name:'Shortlist preview' }));

it('keeps the workspace selection local, changes parallel width, follows the right owner and restores after remount', () => {
  const url = location.href;
  const node = render(<View />);
  click('Add to shortlist · test-portfolio / GO');
  search('ABC');
  click('Add to shortlist · right / ABC');
  click('Review shortlist · 2');
  expect(panel().getAllByRole('button', {name:/Critical path ·|Critical path$/})).toHaveLength(2);
  click('Critical paths only');
  expect(document.querySelectorAll('.lp-card')).toHaveLength(2);
  click('Rows');
  expect(panel().getByText('Depends on left / ABC')).toBeTruthy();
  click('Waves');
  fireEvent.change(screen.getByRole('combobox'),{ target:{ value:'1' } });
  expect(panel().getByText('3 waves')).toBeTruthy();
  fireEvent.click(document.querySelector('.rc-waves [data-rm="wave-left / ABC"]'));
  expect(screen.getByRole('region', {name:'ABC'}).textContent).toContain('Private source title');
  expect(sessionStorage.getItem(storage)).not.toContain('Private source title');
  expect(location.href).toBe(url);
  node.unmount();
  render(<View />);
  click('Review shortlist · 2');
  expect(panel().getByText('3 waves')).toBeTruthy();
  click('Remove right / ABC');
  expect(panel().getByText('2 waves')).toBeTruthy();
  click('Remove test-portfolio / GO');
  expect(sessionStorage.getItem(storage)).toBeNull();
});

it('requires review on source change, excludes missing owners and never makes an unclassified row selectable', () => {
  const node = render(<View />);
  click('Add to shortlist · test-portfolio / GO');
  search('ABC');
  click('Add to shortlist · right / ABC');
  click('Review shortlist · 2');
  const [parent,left] = family.workspaces;
  node.rerender(<View data={{...family, revision:'b'.repeat(64), workspaces:[{...parent,unclassified:[record('XYZ','Unowned')]},left]}} />);
  expect(screen.getByRole('button',{ name:'Use current readings' }).disabled).toBe(true);
  expect(panel().getByText('Owner or record unavailable')).toBeTruthy();
  expect(document.querySelector('.lp-card')).toBeNull();
  search('XYZ');
  expect(screen.queryByRole('button',{ name:/Add to shortlist.*XYZ/ })).toBeNull();
  click('Remove right / ABC');
  click('Use current readings');
  expect(panel().getByText('1 additional prerequisite')).toBeTruthy();
  expect(screen.queryByRole('button',{name:/Launch|Approve|Edit/})).toBeNull();
});

it('leaves external dependencies in Portfolio and offers only the requested owner IDs for review', () => {
  const next = {...family, workspaces:family.workspaces.map(w => ({...w, revision:'owner-' + w.id}))};
  const changes = [];
  render(<Combination family={next} route={{}} go={() => {}} onRoadmapSwitch={(...args) => changes.push(args)} />);
  click('Add to shortlist · test-portfolio / GO');
  click('Review shortlist · 1');
  expect(screen.getByText(/GO stays in Portfolio/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:/Review in test-portfolio/})).toBeNull();
  cleanup();
  sessionStorage.setItem(storage, JSON.stringify({ revision:next.revision,width:2,picks:['right / ABC'] }));
  render(<Combination family={next} route={{reviewShortlist:'1'}} go={() => {}} onRoadmapSwitch={(...args) => changes.push(args)} />);
  click('Switch to right and review · 1');
  expect(changes.length).toBe(1);
  const [owner, place] = changes[0];
  expect(owner).toBe('right');
  expect(place.selection).toBe('shortlist');
  expect(JSON.stringify(place)).not.toContain('ABC');
  const key = 'compose.portfolio.review.v1.' + place.batch;
  try {
    expect(JSON.parse(sessionStorage.getItem(key))).toEqual({
      owner:'right',revision:'owner-right',ids:['ABC'],source:root,peers:'',
    });
  } finally { sessionStorage.removeItem(key); }
});

it('allows planning without offering an owner switch for a read-only source', () => {
  const workspaces = family.workspaces.map(w => ({ ...w, portfolioOnly:w.id === 'right', revision:'owner-' + w.id }));
  render(<Combination family={{...family,workspaces}} route={{match:'ABC'}} go={() => {}} onRoadmapSwitch={() => {}} />);
  click('Add to shortlist · right / ABC');
  click('Review shortlist · 1');
  expect(screen.getByText(/right · 1 for planning only/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:/Switch to right/})).toBeNull();
});

it('keeps independent prerequisites visible when a release hold prevents the selected goal', () => {
  const parent = workspace(root, [record('GO', 'Release', ['WAIT', 'FREE'])], ['left'], [
    { workspace: 'left', code: 'WAIT', status: 'PLANNED' },
    { workspace: 'left', code: 'FREE', status: 'PLANNED' },
  ]);
  const left = workspace('left', [
    { ...record('WAIT', 'Held input'), planningFactors: { version: 1, release: 'hold' } },
    record('FREE', 'Independent input'),
  ]);
  render(<View data={{ ...family, workspaces: [parent, left] }} />);
  click('Add to shortlist · test-portfolio / GO');
  click('Review shortlist · 1');
  expect(panel().getByText(/Waits for left \/ WAIT, which is on release hold/)).toBeTruthy();
  expect(panel().getByText('2 on or behind a release hold')).toBeTruthy();
  expect(panel().getByText('2 additional prerequisites')).toBeTruthy();
  expect(document.querySelectorAll('.lp-card')).toHaveLength(3);
  expect(panel().getByRole('button', { name: /left \/ WAIT · Held input.*On release hold/ })).toBeTruthy();
  click('Rows');
  expect(panel().getByText('On release hold')).toBeTruthy();
  click('Waves');
  expect([...document.querySelectorAll('.rc-waves button')].map(button => button.dataset.rm)).toEqual(['wave-left / FREE']);
  expect(screen.queryByRole('region', { name: 'Owner readiness' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Launch|Approve/ })).toBeNull();
});
