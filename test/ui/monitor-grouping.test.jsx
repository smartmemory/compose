// Shared links can contain a product ID or the display name an older Monitor wrote.
import React from 'react';
import { expect, test } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { ProductMonitor } from '../../src/overview/monitor/ProductMonitor.jsx';
import { inspectIndex } from '../../src/overview/monitor/profile.js';
import { useSuiteSearch } from '../../src/overview/destinations.js';
import { monitorLocation, withMonitor } from '../../lib/monitor-location.js';

const asOf = '2026-12-31T05:00:00Z';
const read = inspectIndex({ asOf, projectLanes: ['build'], units: [
  { id: 'MAP-1', lane: 'build', roadmapId: 'F', state: 'review', dispatchedAt: asOf, title: 'Check routes' },
  { id: 'APP-1', lane: 'build', product: 'mirror', state: 'review', dispatchedAt: asOf, title: 'Confirm time' },
] });
const features = [{ code: 'F', product: 'atlas', project: 'map' }];
const atlas = { id: 'atlas', name: 'Atlas' };
const reading = (products, rest) => ({ features, status: 'ready', portfolio: { products }, ...rest });
const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function Page({ roadmap }) {
  const selection = monitorLocation(useSuiteSearch(), 'sample');
  return <ProductMonitor workspaceId="sample" {...{ selection, read, roadmap }} />;
}

function linked(product, roadmap) {
  history.replaceState(null, '', withMonitor('', 'sample', { product, layout: 'command', status: 'review' }));
  return render(<Page roadmap={roadmap} />);
}

test('an old unambiguous product label resolves to the canonical ID on the next change', () => {
  try {
    linked('ATLAS', reading([atlas]));
    expect(screen.getByText('Check routes')).toBeTruthy();
    expect(screen.getByLabelText('Product').value).toBe('atlas');
    fireEvent.click(screen.getByText('Landscape'));
    expect(monitorLocation(location.search, 'sample')).toEqual({ product: 'atlas', layout: 'landscape', status: 'review' });
  } finally { history.replaceState(null, '', '/'); }
});

test('the picker disambiguates a shared label and offers matches even without recent work', () => {
  try {
    linked('Atlas', reading([atlas, { id: 'mirror', name: 'Atlas' }, { id: 'empty', name: 'ATLAS' }]));
    expect(screen.getByRole('alert').textContent).toMatch(/more than one product/i);
    expect(screen.queryByText(/0 records|No matching records/)).toBeNull();
    const picker = within(screen.getByLabelText('Product'));
    for (const name of ['Atlas (atlas)', 'Atlas (mirror)', 'ATLAS (empty)']) expect(picker.getByText(name)).toBeTruthy();
    expect(picker.queryByText('Atlas')).toBeNull();
    change('Product', 'atlas');
    expect(screen.getByText('Check routes')).toBeTruthy();
    expect(screen.queryByText('Confirm time')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    change('Product', 'empty');
    expect(screen.getByText(/^0 records/)).toBeTruthy();
  } finally { history.replaceState(null, '', '/'); }
});

test('time of the last successful links stays visible as queue observations advance and retries fail', () => {
  let requested = 0;
  const roadmap = reading([atlas], { linksReadAt: Date.parse(asOf) - 90_000, refresh: () => requested++ });
  const view = <Page roadmap={roadmap} />;
  const { rerender } = render(view);
  function time() { return screen.getByText(/Roadmap links read/i).querySelector('time')?.dateTime; }
  expect(time()).toBe('2026-12-31T04:58:30.000Z');
  expect(screen.getByText(/queue is newer/i)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Refresh links' }));
  expect(requested).toBe(1);
  rerender(<Page roadmap={{ ...roadmap, error: 'HTTP 500' }} />);
  expect(time()).toBe('2026-12-31T04:58:30.000Z');
  expect(screen.getByText(/last known roadmap/i)).toBeTruthy();
  expect(screen.getByText('Check routes')).toBeTruthy();
  rerender(<Page roadmap={{ ...roadmap, linksReadAt: Date.parse(asOf) }} />);
  expect(time()).toBe(asOf.replace('Z', '.000Z'));
  expect(screen.queryByText(/queue is newer/i)).toBeNull();
});

test('the first read error without a chosen product keeps access to queue-only work', () => {
  render(<Page roadmap={{ status: 'unread', error: 'HTTP 500' }} />);
  expect(screen.getByRole('alert').textContent).toMatch(/groups may be incomplete/i);
  expect(screen.getByText('Confirm time')).toBeTruthy();
});
