import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ProjectMap } from '../../src/components/roadmap/reader/ProjectMap.jsx';
import { Paths } from '../../src/components/roadmap/reader/Paths.jsx';
import { catalog, dependencyPlan } from '../../src/components/roadmap/reader/model.js';

it('points to the prerequisite at every scale without reversing the build sequence', () => {
  const blocks = [{ id: 'engine', title: 'Engine' }, { id: 'client', title: 'Client' }];
  const features = [
    { id: 'API-1', parent: 'engine', title: 'API', status: 'PLANNED', depends_on: [] },
    { id: 'APP-1', parent: 'client', title: 'App', status: 'PLANNED', depends_on: ['API-1'] },
  ];
  const index = catalog(features);
  const graph = dependencyPlan(index, 'APP-1');
  expect(graph.ids).toEqual(['API-1', 'APP-1']);
  expect(index.next.get('API-1')).toEqual(['APP-1']);
  const views = [
    <ProjectMap index={index} data={{ blocks }} route={{ source: 'engine', dest: 'client' }} />,
    <ProjectMap index={index} data={{ blocks }} route={{ scale: 'features' }} />,
    <Paths index={index} route={{}} graph={graph} />,
  ];
  for (const [i, view] of views.entries()) {
    const section = document.createElement('section');
    section.innerHTML = renderToStaticMarkup(view);
    expect(section.textContent).toContain('A → B means A depends on B');
    expect(section.querySelector('marker').getAttribute('orient')).toBe('auto-start-reverse');
    expect(section.querySelectorAll('[marker-start]')).toHaveLength(1);
    expect(section.querySelector('[marker-end]')).toBeNull();
    if (i === 0) expect(section.textContent).toContain('Client → Engine');
    if (i < 2) expect(section.textContent).toContain('APP-1 depends on API-1');
  }
});

it('keeps dependency rows, neighbor counts and diagram names aligned for a filtered group', () => {
  const blocks = [{ id: 'core', title: 'Core' }, { id: 'web', title: 'Web' }];
  const features = [
    { id: 'core:1', parent: 'core', title: 'Service interface', status: 'PLANNED', depends_on: [] },
    { id: 'web:1', parent: 'web', title: 'Product details', status: 'BLOCKED', depends_on: ['core:1'] },
    { id: 'web:2', parent: 'web', title: 'Retired view', status: 'COMPLETE', depends_on: ['core:1'] },
  ];
  const index = catalog(features);
  const section = document.createElement('section');
  const render = (route) => {
    section.innerHTML = renderToStaticMarkup(
      <ProjectMap index={index} data={{ blocks }} route={{ scale: 'features', group: 'web', status: 'BLOCKED', ...route }} />,
    );
  };
  render({});
  expect(section.querySelector('.net-summary').textContent).toContain('1 of 2 items');
  expect(section.querySelectorAll('.net-node[tabindex="0"]')).toHaveLength(1);
  expect(section.querySelector('.net-outside strong').textContent).toBe('Service interface');
  expect(section.querySelector('.net-field title').textContent).toBe('web:1 depends on core:1');
  expect(section.querySelector('.net-link-row').getAttribute('aria-label')).toBe('web:1 depends on core:1');
  expect([...section.querySelectorAll('.net-link-row button strong')].map(el => el.textContent))
    .toEqual(['Product details', 'Service interface']);
  expect(section.querySelectorAll('.net-link-row')).toHaveLength(1);
  render({ center: 'core:1', lens: 'impact' });
  expect(section.querySelectorAll('.net-link-row')).toHaveLength(2);
  render({ cluster: 'unavailable' });
  expect(section.textContent).toContain('Group unavailable');
  expect(section.querySelectorAll('.net-node')).toHaveLength(0);
});
