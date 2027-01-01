/**
 * The open alert tray outlives a moment in which the count is unknown. In a project without operations the header says "Alerts"
 * then, and it used to draw that with other elements: the chip was mounted anew, its tray closed and Escape had no button to go to.
 */
import React from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

let reading;
vi.mock('../../src/components/cockpit/notify/useNotifySources.js', () => ({ useNotifySources: () => reading }));
vi.mock('../../src/components/cockpit/notify/InboxDrawer.jsx', () => ({ default: () => null }));
const { default: NotifyChip, openAlertsTray } = await import('../../src/components/cockpit/notify/NotifyChip.jsx');
const { Header } = await import('../../src/overview/Overview.jsx');
const { useMenuManners } = await import('../../src/overview/RoomFrame.jsx');

const at = (state) => { reading = { loading: false, refreshing: false, collected: { rows: [], cleared: [], unknown: state === 'unknown' ? ['gates'] : [] }, chip: { state, count: 0, critical: 0 }, notify: {} }; };
const shell = { alerts: <NotifyChip />, alertsQuiet: <NotifyChip name="Alerts" />, alertsTray: <NotifyChip chipless /> };
function Page({ page = 'work', own = true }) {
  useMenuManners();
  return <>
    <Header page={page} alerts={reading.chip} data={{ asOf: '2027-01-01T00:00:00Z', ...(own && { projectWork: { items: [], skipped: 0 } }) }} show={() => {}} shell={shell} />
    <button onClick={() => openAlertsTray()}>Count</button>
  </>;
}
afterEach(() => { cleanup(); vi.useRealTimers(); });

test('the tray stays open and the button stays the same one while the count is unknown', () => {
  vi.useFakeTimers();
  at('all-clear');
  const { rerender } = render(<Page />);
  const chip = screen.getByTestId('notify-chip');
  fireEvent.click(chip);
  at('unknown');
  rerender(<Page />);
  expect(screen.getByTestId('notify-tray')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Alerts' })).toBe(chip);
  at('all-clear');
  rerender(<Page />);
  expect(screen.getByTestId('notify-tray')).toBeTruthy();
  expect(screen.getByTestId('notify-chip')).toBe(chip);
  expect(document.activeElement).toBe(document.body);
  fireEvent.keyDown(document.body, { key: 'Escape' });
  act(() => { vi.runAllTimers(); });
  expect(screen.queryByTestId('notify-tray')).toBeNull();
  expect(document.activeElement).toBe(chip);
});

test('on Monitor, Escape gives the focus back to the count that opened the tray', () => {
  at('all-clear');
  render(<Page page="home" own={false} />);
  const count = screen.getByRole('button', { name: 'Count' });
  count.focus();
  fireEvent.click(count);
  expect(screen.getByTestId('notify-tray')).toBeTruthy();
  count.blur(); // the answered row took the focus with it
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByTestId('notify-tray')).toBeNull();
  expect(document.activeElement).toBe(count);
});
