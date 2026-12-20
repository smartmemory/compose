import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { PortfolioNetwork } from '../../src/components/roadmap/reader/PortfolioNetwork.jsx';
import { combinedIndex } from '../../src/components/roadmap/reader/shortlist.js';

it('distinguishes a missing reference from a dependency on an identically named record elsewhere', () => {
  const record = { id: 'SHIP', title: 'Publish release', status: 'PLANNED', depends_on: ['AUTH', 'INDEX'] };
  const current = {
    id: 'suite', rows: [record], unclassified: [{ id: 'TODO' }],
    links: [{ code: 'AUTH', workspace: 'web' }, { code: 'INDEX', workspace: 'offline' }],
  };
  const row = { id: 'AUTH', title: 'Web sign-in', status: 'COMPLETE', depends_on: [], archived: true };
  const family = { workspaces: [current,
    { id: 'web', rows: [], references: [row], links: [] },
    { id: 'offline', unavailable: true },
    { id: 'cli', rows: [{ ...row, id: 'INDEX' }, { ...row, title: 'Shell sign-in' }], links: [] },
  ] };
  const graph = combinedIndex(family);
  const el = document.createElement('section');
  function render(topology, selected) {
    el.innerHTML = renderToStaticMarkup(
      <PortfolioNetwork {...{ family, graph, current }} record={selected} route={{ topology }} />,
    );
  }
  render('needs', record);
  expect(el.querySelectorAll('[marker-start]')).toHaveLength(1);
  expect(el.querySelector('.net-field title').textContent).toBe('suite / SHIP depends on web / AUTH');
  expect(el.querySelector('.net-link-row').textContent).toContain('Web sign-in');
  expect(el.querySelector('.net-link-row').textContent).toContain('Archived');
  expect(el.textContent).toContain('1 across workspaces');
  expect(el.textContent).toContain('suite / SHIP requires offline / INDEX');
  expect(el.textContent).toContain('Unavailable roadmaps omitted');
  expect(el.textContent).toContain('Ownership unresolved');
  expect(el.textContent).not.toContain('Shell sign-in');
  render('owner', record);
  expect(el.querySelectorAll('.net-outside')).toHaveLength(1);
  render('impact', record);
  expect(el.querySelectorAll('[marker-start]')).toHaveLength(0);
  render('needs', { id: 'TODO' });
  expect(el.textContent).toContain('This scope is unavailable');
  expect(el.querySelectorAll('.net-node')).toHaveLength(0);
});
