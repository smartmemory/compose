// Shared by the settings validator and room switchers. Include only panes
// that can open without a selected object. Connections remain server-owned.
export const forgeApps = {
  wiki: {
    label: 'Wiki', scope: 'Project mapping to the engineering workspace',
    panes: [
      { key: 'search', label: 'Search' }, { key: 'graph', label: 'Graph' },
      { key: 'area', label: 'Area' }, { key: 'feature', label: 'Feature' },
      { key: 'decisions', label: 'Decisions' }, { key: 'sources', label: 'Sources' },
      { key: 'ledger', label: 'Ledger' },
    ],
  },
  stratum: {
    label: 'Stratum', scope: 'Local runs and gates · project pipeline specs',
    panes: [{ key: 'runs', label: 'Runs' }, { key: 'gates', label: 'Gates' }, { key: 'builder', label: 'New pipeline' }],
  },
  cadence: {
    label: 'Cadence', scope: 'Read-only fleet across projects',
    panes: [
      { key: 'belt', label: 'Board' }, { key: 'chains', label: 'Chains' },
      { key: 'diary', label: 'Diary' }, { key: 'live', label: 'Live' },
    ],
  },
};

export function openingPane(app, value) {
  return Object.hasOwn(forgeApps, app) && forgeApps[app].panes.some(p => p.key === value) ? value : undefined;
}

export function validateAppPanes(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values) ||
      Object.entries(values).some(([app, value]) => !Object.hasOwn(forgeApps, app) ||
        (value !== 'remember' && !openingPane(app, value)))) {
    throw new Error('Invalid ui.appPanes preference');
  }
}
