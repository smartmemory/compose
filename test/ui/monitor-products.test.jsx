import React from 'react';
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
