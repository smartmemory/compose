/** A14-F2: what Stratum's step drawer may open: a document of the open project, never a path of another project's run. */
import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => ({ nav: null, client: null }));
vi.mock('@smartmemory/stratum-ui', () => ({
  DataClientProvider: ({ client, children }) => { h.client = client; return children; },
  NavProvider: ({ nav, children }) => { h.nav = nav; return children; },
  RunsList: () => null, RunDetail: () => null, GatesInbox: () => null,
}));
vi.mock('@smartmemory/stratum-ui/styles.css', () => ({}));
vi.mock('../../src/components/cockpit/StratumBuilderPane.jsx', () => ({ default: () => null }));
const { default: StratumView } = await import('../../src/components/cockpit/StratumView.jsx');
const { NavigationContext } = await import('../../src/lib/navigation.jsx');

const DOC = 'docs/features/F-1/plan.md';
const run = (id, project) => ({ id, flowName: 'flow', project });
afterEach(cleanup);

it('opens the document of an own run, also while the Wiki is off; a run of another or an unknown project opens nothing', async () => {
  const runs = { own: run('own', { root: '/w/desk', name: 'desk' }), side: run('side', { root: '/w/side', name: 'side' }), sub: run('sub', { root: '/w/desk/tool', name: 'tool' }), old: run('old') };
  const gate = { runId: 'own', stepId: 's', flowName: 'flow', project: runs.own.project };
  const client = { listRuns: async () => [], listGates: async () => [gate], getRun: async (id) => runs[id], resolveGate: vi.fn() };
  const openFile = vi.fn();
  const navigation = { openFile, canNavigate: (kind) => kind !== 'file', readsDocument: (path) => path.endsWith('.md') };
  render(<NavigationContext.Provider value={navigation}><StratumView client={client} host={{ workspace: { id: 'desk', root: '/w/desk' } }} /></NavigationContext.Provider>);
  await waitFor(() => expect(h.nav).toBeTruthy());
  for (const id of Object.keys(runs)) await h.client.getRun(id);
  await h.client.listGates();
  h.nav.document(DOC, 'own')();
  expect(openFile).toHaveBeenCalledWith(DOC);
  for (const [path, id] of [[DOC, 'side'], [DOC, 'sub'], [DOC, 'old'], [DOC, undefined], ['src/app.js', 'own'], ['../x/plan.md', 'own']]) expect(h.nav.document(path, id), path + id).toBeNull();
});
