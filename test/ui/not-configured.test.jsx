/** A source that was never set up answers "not configured". A screen says so, or shows nothing: never a 0 and never "stale" (COMP-V2-ACCEPTANCE-FIXES-1). */
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', async (real) => ({ ...(await real()), wsFetch: vi.fn() }));
import { wsFetch } from '../../src/lib/wsFetch.js';
import { createCadenceDataClient } from '../../src/lib/clients/cadence.js';
import { useCadenceBelt } from '../../src/components/cockpit/ops/looks/useLookSources.js';
import { useHandoffs } from '../../src/overview/useHandoffs.js';

const off = (reason) => wsFetch.mockImplementation(async () => new Response(JSON.stringify({ configured: false, reason }), { status: 200 }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('Cadence is not on this computer: every read says that sentence, none reads as an empty list', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  off('Cadence was not found on the computer where Compose runs.');
  const client = createCadenceDataClient();
  for (const read of ['getBelt', 'getGates', 'getAttention']) await expect(client[read]()).rejects.toThrow('Cadence was not found on the computer where Compose runs.');
  const { result } = renderHook(() => useCadenceBelt());
  await waitFor(() => expect(result.current.status).toBe('error'));
  expect(result.current.error).toBe('Cadence was not found on the computer where Compose runs.');
});

it('work control is off: no handoffs, and nothing is called stale', async () => {
  wsFetch.mockImplementation(async () => new Response(JSON.stringify({ workspace: 'shop', asOf: new Date().toISOString(), items: [], canFile: true }), { status: 200 }));
  const { result } = renderHook(() => useHandoffs('shop'));
  await waitFor(() => expect(result.current.canFile).toBe(true));
  off('Work control is off in this project.');
  await act(() => result.current.refresh());
  expect(result.current).toMatchObject({ items: [], stale: false });
  expect(result.current.canFile).toBeUndefined();
});
