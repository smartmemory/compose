/**
 * start-window-closes.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1. The answer to a start comes when the build has ended. The window it was
 * sent from can be closed before that, and goes by itself once the build is shown, so it never stands before Stop.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/components/cockpit/NotificationBar.jsx', () => ({ notify: vi.fn() }));
const { notify } = await import('../../src/components/cockpit/NotificationBar.jsx');
const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
const { default: StartBuildPopover } = await import('../../src/components/vision/StartBuildPopover.jsx');
const { default: LaunchPopover } = await import('../../src/components/cockpit/LaunchPopover.jsx');
const { setSensitiveToken } = await import('../../src/lib/compose-api.js');

let answer; let asked; let n = 0; let CODE; // a code of its own each time: a start without an answer holds the next one of the same code
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const shown = (build) => act(async () => { useVisionStore.setState({ activeBuild: build }); });
beforeEach(() => {
  CODE = `FOO-${++n}`;
  setSensitiveToken('t');
  notify.mockClear();
  asked = false;
  useVisionStore.setState({ activeBuild: { featureCode: CODE, status: 'complete', startedAt: '2026-12-01T10:00:00Z' } });
  globalThis.fetch = vi.fn((url) => (String(url).includes('/api/build/start')
    ? new Promise((done) => { asked = true; answer = (body, status) => done(json(body, status)); })
    : Promise.resolve(json(String(url).includes('/feature-check') ? { state: 'ready', title: null, plan: null } : {}))));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const windows = [
  ['the start of an item', 'start-build', (onClose) => {
    render(<StartBuildPopover item={{ id: 'i', title: 'Item', featureCode: CODE }} onClose={onClose} />);
  }],
  ['the launch of a fix', 'launch', (onClose) => {
    render(<LaunchPopover activeBuild={null} onClose={onClose} unitsApi={{ fetchLaunchables: async () => ({ entries: [], sources: {} }) }} />);
    fireEvent.change(screen.getByTestId('launch-bugcode-input'), { target: { value: CODE } });
  }],
];
describe.each(windows)('%s', (_name, id, open) => {
  const send = async (onClose) => {
    open(onClose);
    await act(async () => {});
    await act(async () => { fireEvent.click(screen.getByTestId(id + '-submit')); });
    fireEvent.click(await screen.findByRole('button', { name: 'Confirm start' }));
    await waitFor(() => expect(asked).toBe(true));
  };

  it('can be closed while the build runs', async () => {
    const onClose = vi.fn();
    await send(onClose);
    const button = screen.getByTestId(id + '-cancel');
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('Close');
    fireEvent.click(button);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes by itself when its build is shown, not for the build before it', async () => {
    const onClose = vi.fn();
    await send(onClose);
    await shown({ featureCode: CODE, status: 'complete', startedAt: '2026-12-01T10:00:00Z' });
    expect(onClose).not.toHaveBeenCalled();
    await shown({ featureCode: CODE, status: 'running', startedAt: '2026-12-01T11:00:00Z' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a late answer is told, and closes no window opened since', async () => {
    const onClose = vi.fn();
    await send(onClose);
    cleanup();
    await act(async () => { answer({ error: 'Another build is running' }, 409); });
    await waitFor(() => expect(notify).toHaveBeenCalledWith(expect.stringContaining('Another build is running'), 'error'));
    expect(onClose).not.toHaveBeenCalled();
  });
});

it.each([['interrupted', false], ['aborted', true], ['failed', true], ['killed', true], ['complete', true], ['running', true]])(
  'C5-A09-7: Resume for a fix that is %s: off is %s', async (status, off) => {
    render(<LaunchPopover activeBuild={{ featureCode: 'BUG-9', mode: 'bug', flowId: 'flow-1', status }} onClose={() => {}}
      unitsApi={{ fetchLaunchables: async () => ({ entries: [], sources: {} }) }} />);
    await act(async () => {});
    expect(screen.getByTestId('launch-mode-resume').disabled).toBe(off);
  });
