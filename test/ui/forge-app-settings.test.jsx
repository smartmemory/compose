import React from 'react';
import { requestRoomFocus } from '../../src/components/cockpit/roomFocus.js';
import { RoomFrame } from '../../src/overview/RoomFrame.jsx';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { setAuthMode } from '../../src/lib/wsFetch.js';
import { useStratumUiAvailability } from '../../src/components/cockpit/useStratumUiAvailable.js';
import { useCadenceUiAvailability } from '../../src/components/cockpit/useCadenceUiAvailable.js';
import { useWikiTabState } from '../../src/components/cockpit/useWikiTab.js';
import ForgeAppSettings from '../../src/components/vision/ForgeAppSettings.jsx';

const connections = {
  host: { auth: { mode: 'cockpit', credentials: 'data-client' } },
  wikiTab: { reason: 'workspace_refused' },
  availability: { stratum: 'yes', cadence: 'unknown', wiki: 'no' },
};

afterEach(() => { cleanup(); setAuthMode('cockpit'); vi.restoreAllMocks(); });

it('keeps scopes distinct, retries only the selected app and saves only a pane key', async () => {
  const retry = vi.fn();
  const save = vi.fn(async () => ({ error: 'unavailable' }));
  render(<ForgeAppSettings connections={{ ...connections, retry }} preferences={{ wiki: 'sources' }} save={save} />);
  expect(screen.getByText(/Only wiki-eng/)).toBeTruthy();
  expect(screen.getByText(/Read-only fleet/)).toBeTruthy();
  expect(screen.getByText(/Checking connection/)).toBeTruthy();
  expect(screen.getByText('Local handler available')).toBeTruthy();
  fireEvent.click(screen.getByText('Recheck Cadence'));
  expect(retry.mock.calls).toEqual([['cadence']]);
  const field = screen.getByLabelText('Wiki opening pane');
  expect(field.value).toBe('sources');
  fireEvent.change(field, { target: { value: 'ledger' } });
  expect(save.mock.calls).toEqual([[{ ui: { appPanes: { wiki: 'ledger' } } }]]);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(field.value).toBe('sources');
});

it('paired mode never probes a local handler or uses a cached Wiki grant', () => {
  setAuthMode('mobile-paired');
  const fetches = vi.spyOn(globalThis, 'fetch');
  function Paired() {
    const stratum = useStratumUiAvailability();
    const cadence = useCadenceUiAvailability();
    const wikiTab = useWikiTabState();
    expect([stratum, cadence, wikiTab.availability]).toEqual(['no', 'no', 'no']);
    return <ForgeAppSettings connections={{
      host: { auth: { mode: 'mobile-paired', credentials: 'data-client' } },
      availability: { wiki: 'yes', stratum, cadence }, wikiTab: { workspace: 'wiki-eng' },
    }} />;
  }
  render(<Paired />);
  expect(screen.getAllByText('Available only in local Compose.')).toHaveLength(3);
  expect(screen.queryByText(/Recheck/)).toBeNull();
  expect(fetches).not.toHaveBeenCalled();
});

it.each(['Wiki', 'Cadence', 'Stratum'])('routes %s shell settings to the matching application card', label => {
  const app = label.toLowerCase();
  const open = vi.fn(target => requestRoomFocus('settings', { kind: 'app', app: target }));
  const room = render(<RoomFrame activeView={app} onAppSettings={open} />);
  fireEvent.click(screen.getByTestId('app-settings'));
  expect(open).toHaveBeenCalledWith(app);
  room.unmount();
  render(<ForgeAppSettings connections={connections} />);
  expect(document.activeElement).toBe(screen.getByRole('region', { name: label }));
});
