import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import GraphRenderer from '../../src/components/GraphRenderer.jsx';

const original = document.documentElement.classList.contains('dark');
afterEach(() => document.documentElement.classList.toggle('dark', original));

it.each([[false, '#a3a3a3'], [true, '#475569']])('draws an uncolored item with the current theme (dark=%s)', (dark, fallback) => {
  document.documentElement.classList.toggle('dark', dark);
  const nodes = [{ id: 'plain', label: 'No color' }, { id: 'marked', label: 'Marked', color: '#426482' }];
  const markup = renderToStaticMarkup(<GraphRenderer nodes={nodes} edges={[{ from: 'plain', to: 'marked' }]} />);
  expect(markup).toContain('Hide No color');
  expect(markup).toContain('background:' + fallback);
  expect(markup).toContain('background:#426482');
});

it.each([true, false])('keeps dark labels legible when a filled graph node has no state color (dark=%s)', dark => {
  document.documentElement.classList.toggle('dark', dark);
  const nodes = [{ id: 'plain', label: 'No state' }];
  const markup = renderToStaticMarkup(<GraphRenderer nodes={nodes} edges={[]} fillFromColor />);
  const fill = markup.match(/background:(#[a-f0-9]{6})/i)?.[1];
  function luminance(hex) {
    const [r, g, b] = hex.slice(1).match(/../g).map(h => parseInt(h, 16) / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  expect((luminance(fill) + 0.05) / (luminance('#0a0a0a') + 0.05)).toBeGreaterThanOrEqual(7);
});
