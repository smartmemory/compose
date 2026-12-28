/**
 * room-widths.test.jsx: COMP-V2-ACCEPTANCE-FIXES-1, C5-A12-7 and C5-A13-4. What a narrow room does with rows that are wider than it.
 * jsdom lays nothing out, so this holds the rules; the widths themselves were measured in the packaged app.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../src/lib/fleetPoller.js', () => ({ useFleet: () => ({ data: null, loading: false, error: null }) }));
vi.mock('../../src/lib/useUnitIndex.js', () => ({ useUnitIndex: () => ({ data: { units: [], partial: 'incomplete' }, loading: false, error: null }) }));
const { default: WhatLine } = await import('../../src/components/cockpit/what/WhatLine.jsx');
afterEach(cleanup);

const css = (path) => postcss.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
/** What `selector` is told in `root` (a sheet or one of its blocks), property by property. */
const told = (root, selector) => {
  const out = {};
  root.each((node) => { if (node.type === 'rule' && node.selectors.includes(selector)) node.walkDecls((d) => { out[d.prop] = d.value; }); });
  return out;
};

it('a run comparison goes by the width of its room, not of the screen (C5-A12-7)', () => {
  const sheet = css('../../src/components/cockpit/stratum-room.css');
  expect(told(sheet, '[data-testid="stratum-view"] [data-screen="run-compare"]').container).toBe('run-compare / inline-size');
  const at = (width) => sheet.nodes.find((n) => n.type === 'atrule' && n.name === 'container' && n.params === `run-compare (max-width: ${width}px)`);
  expect(told(at(900), '.sui-compare-body')['grid-template-columns']).toBe('1fr');
  expect(told(at(600), '.sui-compare-sides')['grid-template-columns']).toBe('1fr');
  expect(told(at(600), '.sui-compare-row')['grid-template-columns']).toBe('minmax(0, 1fr) minmax(0, 1fr)');
});

it('the row of tabs may get narrower than its tabs, so they go to a second line (C5-A13-4)', () => {
  const sheet = css('../../src/overview/room-frame.css');
  expect(told(sheet, ".room-place [data-testid='pane-switcher-bar']")['flex-shrink']).toBe('1');
});

it('a message is one text: a command in it is not a column of its own (C5-A16-E-22)', () => {
  const sheet = css('../../src/overview/overview.css');
  expect(told(sheet, '.ov p.caution:not(.ov-plain *)').display).toBe('block');
  // The pages show code as a block of its own, which left the full stop after the command alone on a line.
  expect(told(sheet, '.ov p.caution code:not(.ov-plain *)').display).toBe('inline');
});

it('a count of the Day line that is longer than the line breaks (C5-A13-4)', () => {
  render(<WhatLine onNavigate={() => {}} />);
  expect(screen.getByTestId('what-count-landed').className).not.toMatch(/whitespace-nowrap/);
});
