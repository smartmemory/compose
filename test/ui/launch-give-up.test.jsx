/** launch-give-up.test.jsx (A07-X11): the page asks first, sends only the start's name, and shows a refusal without closing the way. */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NotRunning } from '../../src/components/StartedJobs.jsx';
import StartedJobs from '../../src/components/StartedJobs.jsx';
import { LaunchRecovery } from '../../src/components/LaunchRecovery.jsx';
import { Receipt } from '../../src/components/roadmap/reader/LaunchControl.jsx';

afterEach(cleanup);
const button = () => screen.queryByRole('button', { name: 'U-1 does not run…' });

it('asks before it says so, and a refusal stays on the page', async () => {
  const say = vi.fn(async () => ({ error: 'The last start still runs.' }));
  const done = vi.fn();
  render(<NotRunning request="r-1" unit="U-1" say={say} onSaid={done} />);
  fireEvent.click(button());
  expect(say).not.toHaveBeenCalled();
  expect(screen.getByRole('group').textContent).toMatch(/Fleet/);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'It does not run' })); });
  expect(say).toHaveBeenCalledWith('r-1');
  expect(screen.getByRole('alert').textContent).toBe('The last start still runs.');
  expect(done).not.toHaveBeenCalled();
  say.mockResolvedValue({ message: 'U-1 can be tried again.' });
  fireEvent.click(button());
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'It does not run' })); });
  expect(screen.getByRole('status').textContent).toBe('U-1 can be tried again.');
  expect(done).toHaveBeenCalledTimes(1);
});

it('is offered at every place that shows such a start, and only when the server says it may be given up', async () => {
  const at = new Date().toISOString();
  const row = { request: 'r-1', unit: 'U-1', feature: 'app:RD-1', state: 'pending', at };
  const recovery = { rows: [row], check() {}, clear() {} };
  const places = (canGiveUp) => [
    <LaunchRecovery recovery={recovery} outcomes={{ 'r-1': { state: 'unproven', canGiveUp } }} />,
    <Receipt receipt={row} unsure={canGiveUp} />,
    <StartedJobs load={async () => [{ ...row, state: 'unproven', job: null, canGiveUp }]} />,
  ];
  for (const [offered, list] of [[true, places(true)], [false, places(false)]]) for (const place of list) {
    render(place);
    await act(async () => {});
    expect(Boolean(button())).toBe(offered);
    cleanup();
  }
});
