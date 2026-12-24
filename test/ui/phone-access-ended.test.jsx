/** The open page of a phone: what it does when its access was ended, and when the server is only busy. */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

let api; let ws; let reconnect; let sockets; let saved; let place;

const answer = (status, body) => ({ ok: status < 400, status, clone() { return this; }, json: async () => body });

/** The server: `refresh` answers the refresh call, every other call is refused with `code` until a new token came. */
function serve({ refresh, code = 'TokenInvalid' }) {
  const calls = { refresh: 0, other: 0 };
  globalThis.fetch = vi.fn(async (url, options = {}) => {
    if (url === '/api/auth/refresh') { calls.refresh++; return refresh; }
    calls.other++;
    return options.headers?.Authorization === 'Bearer new' ? answer(200, {}) : answer(401, { code });
  });
  return calls;
}

function stubPlace(search = '') {
  saved = window.location;
  place = { pathname: '/m/agents', search, host: 'phone.test', protocol: 'https:', origin: 'https://phone.test', went: null };
  Object.defineProperty(place, 'href', { get: () => 'https://phone.test/m/agents', set: value => { place.went = value; } });
  Object.defineProperty(window, 'location', { configurable: true, value: place });
}

beforeEach(async () => {
  vi.resetModules();
  sockets = [];
  vi.stubGlobal('WebSocket', class { constructor() { sockets.push(this); } close() {} });
  api = await import('../../src/lib/compose-api.js');
  ws = await import('../../src/lib/wsFetch.js');
  reconnect = await import('../../src/lib/wsReconnect.js');
  localStorage.setItem(api.ACCESS_KEY, 'old');
  localStorage.setItem(api.REFRESH_KEY, 'pairing');
  localStorage.setItem(api.EXPIRY_KEY, String(Date.now() + 600_000));
  ws.setAuthMode('mobile-paired');
  stubPlace();
});

afterEach(() => {
  ws.setAuthMode('cockpit');
  Object.defineProperty(window, 'location', { configurable: true, value: saved });
  vi.unstubAllGlobals();
  localStorage.clear();
});

const openAndLose = () => {
  const handle = reconnect.createReconnectingWS({ url: 'wss://phone.test/ws/vision', onMessage: () => {} });
  sockets[0].onclose?.({});
  return handle;
};

describe('a phone whose access was ended', () => {
  it('goes to pairing by itself when its connection is closed, and says why', async () => {
    serve({ refresh: answer(401, { code: 'DeviceRevoked' }) });
    const handle = openAndLose();
    await waitFor(() => expect(place.went).toBe('/m/pair?ended=1'));
    expect(localStorage.getItem(api.REFRESH_KEY)).toBeNull();
    handle?.close?.();
  });

  it('comes back by itself when only the signing secret changed', async () => {
    const calls = serve({ refresh: answer(200, { access_token: 'new', refresh_token: 'next', expires_in: 900 }) });
    expect((await ws.wsFetch('/api/status')).status).toBe(200);
    expect(calls.refresh).toBe(1);
    expect(place.went).toBeNull();
    expect(localStorage.getItem(api.REFRESH_KEY)).toBe('next');
  });

  for (const status of [429, 503]) {
    it(`keeps its pairing when the server answers ${status} to the refresh`, async () => {
      serve({ refresh: answer(status, {}), code: 'TokenExpired' });
      expect((await ws.wsFetch('/api/status')).status).toBe(401);
      expect(place.went).toBeNull();
      expect(localStorage.getItem(api.REFRESH_KEY)).toBe('pairing');
    });
  }

  it('asks nothing when a connection closes on the computer itself', async () => {
    ws.setAuthMode('cockpit');
    const calls = serve({ refresh: answer(401, {}) });
    openAndLose()?.close?.();
    await new Promise(done => setTimeout(done, 20));
    expect(calls).toEqual({ refresh: 0, other: 0 });
  });

  it('the pairing page says the access has ended, and says nothing of it otherwise', async () => {
    const { default: PairPage } = await import('../../src/mobile/pages/PairPage.jsx');
    place.search = '?ended=1';
    const page = render(<PairPage />);
    expect(screen.getByTestId('mobile-pair-ended').textContent).toMatch(/access of this device has ended/i);
    page.unmount();
    place.search = '';
    render(<PairPage />);
    expect(screen.queryByTestId('mobile-pair-ended')).toBeNull();
  });
});

describe('the pairing window on the computer', () => {
  async function open(revokeAll) {
    vi.stubGlobal('fetch', vi.fn(async url => {
      if (url === '/api/auth/pair/init') return answer(200, { code: 'C', pair_url: 'https://phone.test/m/pair?code=C', expires_at: null });
      if (url === '/api/auth/devices') return answer(200, { devices: [{ id: 'dev_1', name: 'Phone', revoked: false }] });
      if (url === '/api/auth/revoke-all') return revokeAll;
      return answer(404, {});
    }));
    ws.setAuthMode('cockpit');
    const { default: Modal } = await import('../../src/components/cockpit/PairDeviceModal.jsx');
    render(<Modal open onClose={() => {}} />);
    return screen.findByTestId('pair-device-revoke-all');
  }
  const asked = () => fetch.mock.calls.filter(([url]) => url === '/api/auth/revoke-all').length;

  it('offers "revoke all and make a new secret" next to the ordinary revoke', async () => {
    const button = await open(answer(200, { ok: true, ended: 1 }));
    expect(button.textContent).toBe('Revoke all and make a new secret');
    expect(screen.getByTestId('pair-device-revoke-0')).toBeTruthy();
    fireEvent.click(button);
    expect(asked()).toBe(0);
    fireEvent.click(button);
    await screen.findByText(/Every phone is ended/);
    expect(asked()).toBe(1);
  });

  it('shows the reason when it did not work', async () => {
    const button = await open(answer(503, { code: 'PairingDamaged', error: 'The file cannot be read.' }));
    fireEvent.click(button); fireEvent.click(button);
    await screen.findByText('The file cannot be read.');
    expect(screen.queryByText(/Every phone is ended/)).toBeNull();
  });
});
