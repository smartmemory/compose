// One recorded status reads as one word wherever a person meets it: the Overview, the Roadmap and the map.
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import ProjectWork from '../../src/overview/ProjectWork.jsx';
import { Status } from '../../src/components/roadmap/reader/Feature.jsx';
import { graphStatus } from '../../src/components/roadmap/reader/model.js';
import { MapProgress } from '../../src/components/roadmap/MapProgress.jsx';

afterEach(cleanup);

for (const [status, word] of [['PLANNED', 'Not started'], ['IN_PROGRESS', 'In progress'], ['BLOCKED', 'Blocked']]) {
  it('reads "' + word + '" in every view of the same record', () => {
    const data = { projectWork: { skipped: 0, items: [{ id: 'ONE-1', title: 'First change', status }] } };
    const { container } = render(<ProjectWork page="home" workspaceId="example" data={data} />);
    expect(container.querySelector('.featureRow > span').textContent).toBe(word);
    expect(screen.getByRole('button', { name: word + ' 1' })).toBeTruthy();
    cleanup();
    render(<Status value={status} id="ONE-1" />);
    expect(document.querySelector('.rr-status').textContent).toBe(word);
    expect(graphStatus({ status })).toBe(word);
    cleanup();
    render(<MapProgress node={{ children: 1, by_status: { [status]: 1 } }} />);
    expect(screen.getByRole('img').getAttribute('aria-label')).toBe('1 ' + word.toLowerCase());
  });
}
