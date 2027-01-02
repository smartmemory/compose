import React from 'react';
import { Dashboard } from '../../src/overview/monitor/ActivityProfile.jsx';
import { expect, test } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ProductMonitor } from '../../src/overview/monitor/ProductMonitor.jsx';
import { inspectIndex } from '../../src/overview/monitor/profile.js';
import { useSuiteSearch } from '../../src/overview/destinations.js';
import { monitorLocation } from '../../lib/monitor-location.js';

const asOf = '2026-12-31T05:00:00Z';
const read = inspectIndex({ projectLanes: ['build'], asOf, units: [
  { id: 'ONE', lane: 'build', product: 'Atlas', project: 'Map', state: 'review', dispatchedAt: asOf, title: 'Check routes' },
  { id: 'TWO', lane: 'build', product: 'Atlas', project: 'Map', state: 'ready', readyAt: asOf, title: 'Update signs' },
  { id: 'THREE', lane: 'build', product: 'River', project: 'App', state: 'review', dispatchedAt: asOf, title: 'Review changes' },
] });

function Home() {
  return <ProductMonitor workspaceId="sample" read={read} selection={monitorLocation(useSuiteSearch(), 'sample')} />;
}

test('first open, switching views with filters and reopening a scoped URL', () => {
  const { unmount } = render(<Home />);
  expect(screen.getByText('Portfolio').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText('sample', { selector: 'bdi' })).toBeTruthy();
  expect(screen.getByText('Update signs')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Product'), { target: { value: 'Atlas' } });
  fireEvent.change(screen.getByLabelText('Queue state'), { target: { value: 'review' } });
  for (const label of ['Landscape', 'Command center']) {
    fireEvent.click(screen.getByText(label));
    expect(screen.getByText('Check routes')).toBeTruthy();
    expect(screen.queryByText('Update signs')).toBeNull();
    expect(screen.queryByText('Review changes')).toBeNull();
  }
  unmount();
  render(<Home />);
  expect(screen.getByText('Command center').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByLabelText('Product').value).toBe('Atlas');
  expect(screen.getByLabelText('Queue state').value).toBe('review');
  history.replaceState(null, '', '/');
});

test('an existing activity selection still opens directly', () => {
  history.replaceState(null, '', '/?monitorWorkspace=sample&monitorLane=build');
  render(<Home />);
  expect(screen.getByText('Activity').getAttribute('aria-pressed')).toBe('true');
  expect(screen.queryByText('Check routes')).toBeNull();
  history.replaceState(null, '', '/');
});

test('activity controls and product controls keep each other’s selections', () => {
  function Monitor() {
    return <Dashboard workspaceId="sample" read={read} source={{}} data={{ efforts: [] }}
      selection={monitorLocation(useSuiteSearch(), 'sample')} />;
  }
  const change = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
  const selected = label => expect(screen.getByText(label).getAttribute('aria-pressed')).toBe('true');
  render(<Monitor />);
  change('Monitor period', '7');
  selected('Portfolio');
  fireEvent.click(screen.getByText('Command center'));
  change('Product', 'Atlas');
  change('Queue state', 'review');
  expect(screen.getByLabelText('Monitor period').value).toBe('7');
  change('Monitor period', '1');
  change('Find work records', 'routes');
  selected('Command center');
  fireEvent.click(screen.getByText('Landscape'));
  expect(screen.getByLabelText('Find work records').value).toBe('routes');
  expect(screen.getByLabelText('Monitor period').value).toBe('1');
  fireEvent.click(screen.getByText('Reset'));
  selected('Landscape');
  expect(screen.getByLabelText('Monitor period').value).toBe('14');
  expect(screen.getByLabelText('Product').value).toBe('Atlas');
  expect(screen.getByLabelText('Queue state').value).toBe('review');
  history.replaceState(null, '', '/');
});

test('a shared filter waits for grouping and a failed refresh retains marked, workspace-scoped links', () => {
  const linked = inspectIndex({ projectLanes: ['build'], asOf, units: [
    { id: 'WORK', lane: 'build', roadmapId: 'F', state: 'review', dispatchedAt: asOf, title: 'Check routes' },
  ] });
  const features = [{ code: 'F', product: 'atlas', project: 'map' }];
  const portfolio = { products: [{ id: 'atlas', name: 'Atlas' }], projects: [{ id: 'map', product: 'atlas', name: 'Map' }] };
  const view = roadmap => <ProductMonitor workspaceId="sample" read={linked} roadmap={roadmap}
    selection={{ layout: 'command', product: 'atlas' }} />;
  const { rerender } = render(view({ status: 'reading' }));
  expect(screen.queryByText(/No matching records/)).toBeNull();
  rerender(view({ status: 'ready', features, portfolio }));
  expect(screen.getByText('Check routes')).toBeTruthy();
  rerender(view({ status: 'ready', features, portfolio, error: 'offline' }));
  expect(screen.getByText('Check routes')).toBeTruthy();
  expect(screen.getByText(/last known roadmap/i)).toBeTruthy();
  rerender(view({ status: 'unread', error: 'offline' }));
  expect(screen.queryByText('Check routes')).toBeNull();
});

test.each(['portfolio', 'landscape', 'command'])('numbers per product wait for the first roadmap links in %s', layout => {
  const linked = inspectIndex({ projectLanes: ['build'], asOf, units: [
    { id: 'WORK', lane: 'build', roadmapId: 'F', state: 'review', dispatchedAt: asOf, title: 'Check routes' },
  ] });
  const features = [{ code: 'F', product: 'atlas', project: 'map' }];
  const portfolio = { products: [{ id: 'atlas', name: 'Atlas' }], projects: [{ id: 'map', product: 'atlas', name: 'Map' }] };
  const view = roadmap => <ProductMonitor workspaceId="sample" read={linked} roadmap={roadmap} selection={{ layout }}>
    {({ records }) => <p>{records.length} in the details</p>}
  </ProductMonitor>;
  const { rerender } = render(view({ status: 'reading' }));
  expect(screen.getAllByText(/Reading roadmap links…/)).toHaveLength(1);
  expect(screen.getByText('Reading roadmap links…').closest('.pm-foot')).toBeNull();
  for (const part of ['.pm-summary', '.pm-grid', '.pm-table', '.pm-coverage']) expect(document.querySelector(part)).toBeNull();
  expect(screen.getByText('1 in the details')).toBeTruthy(); // workspace totals do not depend on the links
  rerender(view({ status: 'ready', features, portfolio }));
  expect(screen.queryByText(/Reading roadmap links/)).toBeNull();
  expect(document.querySelector('.pm-summary').textContent).toContain('1 record');
  rerender(view({ status: 'reading', features, portfolio })); // a refresh keeps the numbers
  expect(document.querySelector('.pm-summary').textContent).toContain('1 record');
  rerender(view(undefined)); // a project without a roadmap reading never waits
  expect(document.querySelector('.pm-summary').textContent).toContain('1 record');
});

test.each(['portfolio', 'landscape', 'command'])('a failed first read offers retry instead of a false zero in %s', layout => {
  const selection = { layout, product: 'atlas', status: 'review' };
  const view = roadmap => <ProductMonitor workspaceId="sample" read={read} roadmap={roadmap} selection={selection} />;
  const portfolio = { products: [{ id: 'atlas', name: 'Atlas' }], projects: [{ id: 'map', product: 'atlas', name: 'Map' }] };
  let retries = 0;
  const { rerender } = render(view({ status: 'unread', error: 'HTTP 500', refresh: () => { retries++; } }));
  expect(screen.queryAllByText(/No matching records|^0 records/)).toHaveLength(0);
  expect(screen.getByRole('alert').textContent).toMatch(/could not load/i);
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  expect(retries).toBe(1);
  rerender(view({ status: 'ready', features: [], portfolio }));
  expect(screen.getByText('Check routes')).toBeTruthy();
  expect(screen.queryByText('Update signs')).toBeNull();
  expect(screen.queryByText('Review changes')).toBeNull();
  expect(screen.getByLabelText('Product').value).toBe('atlas');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('a label-only match waits for a first reading, but a project with no roadmap can use its queue', () => {
  const view = roadmap => <ProductMonitor workspaceId="sample" read={read} roadmap={roadmap}
    selection={{ layout: 'portfolio', product: 'Atlas' }} />;
  const { rerender } = render(view({ status: 'reading' }));
  expect(screen.getByText(/Reading roadmap links for this product/)).toBeTruthy();
  expect(screen.queryByText(/2 records/)).toBeNull();
  rerender(view({ status: 'unread', error: 'HTTP 500' }));
  expect(screen.queryByText(/2 records/)).toBeNull();
  expect(screen.getByRole('alert')).toBeTruthy();
  rerender(view({ status: 'unread', error: 'HTTP 404' }));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('2 records')).toBeTruthy();
  expect(screen.getByText('Check routes')).toBeTruthy();
});

test('a listed product without a roadmap is named and never shown as an empty product', () => {
  const features = [{ code: 'F', product: 'atlas', project: 'map' }];
  const product = (id, name) => ({ id, name });
  const portfolio = { products: [product('atlas', 'Atlas'), product('forge', 'Forge'), product('river', 'River')],
    projects: [{ id: 'map', name: 'Map', product: 'atlas' }, { id: 'sea', name: 'Sea', product: 'atlas', absent: true },
      { id: 'forge', name: 'Forge', product: 'forge', absent: true }, { id: 'app', name: 'App', product: 'river' }] };
  const view = chosen => <ProductMonitor workspaceId="sample" read={read} roadmap={{ status: 'ready', features, portfolio }}
    selection={{ layout: 'portfolio', product: chosen }} />;
  const { rerender } = render(view(''));
  expect(screen.getByText(/Listed without a roadmap/).textContent).toBe('Listed without a roadmap: Atlas / Sea, Forge, River. Not counted as empty.');
  rerender(view('forge'));
  expect(screen.getByRole('status').textContent).toMatch(/^Forge is listed, but its roadmap folder does not exist\. .*unknown here, not zero/);
  expect(screen.queryByText(/Listed without a roadmap/)).toBeNull();
  rerender(view('river'));
  expect(screen.getByRole('status').textContent).toMatch(/^River is listed, but its roadmap has no records yet\./);
});
