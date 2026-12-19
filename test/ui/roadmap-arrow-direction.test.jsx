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
