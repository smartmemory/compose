/**
 * day-quiet.test.jsx — COMP-V2-ACCEPTANCE-FIXES-1 (A08 F6): a worker whose log got nothing for over 30 minutes is not shown as
 * plain work: the lane's NOW words, the phone's line and the "working" list all say how long it has been quiet.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
vi.mock('../../src/components/cockpit/notify/useNotifySources.js', () => ({ useNotifySources: () => ({ loading: false, collected: {}, notify: { state: null } }) }));
import DayRibbon from '../../src/components/ribbon/DayRibbon.jsx';
import NowDrawer from '../../src/components/ribbon/now/NowDrawer.jsx';
import * as lists from '../../src/components/ribbon/now/nowLists.js';

const DAY = JSON.parse(readFileSync(resolve(process.cwd(), 'test/fixtures/ribbon/day.json'), 'utf8'));
const NOW = '2026-10-31T16:40:00-07:00';
const fleet = (...jobs) => ({ sources: { sm_status: { value: {
  sessions: { value: [], error: null },
  jobs: { value: jobs.map((j, i) => ({ session: '2.0-main', id: 'job-' + i, kind: 'detached', age: 7200, alive: true, ...j })), error: null },
} } } });
const feedOf = (f) => (lists.withQuiet ? lists.withQuiet(DAY, f) : DAY);
const lane = (f) => render(<DayRibbon data={feedOf(f)} from={DAY.from} to={DAY.to} now={NOW} />).container.querySelector('[data-testid="lane-2.0"] [data-testid="current"]');

describe('a silent worker on the Day page (A08 F6)', () => {
  afterEach(cleanup);

  it('the lane says how long there was no output, in its own color', () => {
    const cur = lane(fleet({ logAge: 33 * 60 }));
    expect(cur.getAttribute('data-state')).toBe('quiet');
    expect(cur.textContent).toMatch(/no output 33m$/);
    expect(cur.querySelector('rect').getAttribute('class')).toContain('s-quiet');
    expect(document.body.textContent).toContain('running, no output for 30 min or more');
  });

  it('a worker that writes, one of unknown age, and a second one that writes keep the lane working', () => {
    for (const jobs of [[{ logAge: 60 }], [{}], [{ logAge: 1980 }, { logAge: 5 }]]) {
      expect(lane(fleet(...jobs)).getAttribute('data-state')).toBe('working');
      cleanup();
    }
  });

  it('the phone line and the working list say it too', () => {
    const f = fleet({ logAge: 33 * 60 });
    const line = lists.phoneLines(feedOf(f), null, Date.parse(NOW)).find((l) => l.lane === '2.0');
    expect([line.tone, line.state]).toEqual(['quiet', 'running, no output for 33m']);
    render(<NowDrawer kind="working" onClose={() => {}} fleet={f} index={null} feed={feedOf(f)} now={Date.parse(NOW)} />);
    expect(document.querySelector('[data-testid="now-row"]').textContent).toContain('no output for 33 min');
  });
});
