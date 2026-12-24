// COMP-ROOM-DAY 074: a selected row of the Cadence screens keeps normal text, so its ground must be pale (dark mode: deep) in every display choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const block = (css, head) => { const at = css.indexOf(head); assert.notEqual(at, -1, head); return css.slice(at, css.indexOf('}', at)); };
const tokens = (text) => Object.fromEntries([...text.matchAll(/(--[\w-]+):\s*([\d.]+) ([\d.]+)% ([\d.]+)%/g)].map((m) => [m[1], m.slice(2).map(Number)]));
const luminance = ([h, s, l]) => {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const [r, g, b] = [0, 8, 4].map((n) => { const k = (n + h / 30) % 12; const c = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (x, y) => { const [hi, lo] = [luminance(x), luminance(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };

const index = read('../src/index.css'), display = read('../src/display.css');
const light = tokens(block(index, ':root, .theme-light {')), dark = tokens(block(index, '  .dark {'));
const themes = {
  light, dark,
  'light, high contrast': { ...light, ...tokens(block(display, '.theme-light.contrast-high {')) },
  'dark, high contrast': { ...dark, ...tokens(block(display, '.dark.contrast-high {')) },
};
for (const [name, t] of Object.entries(themes)) {
  test(`selected Cadence row, ${name}: normal and faint words at 4.5:1 or better`, () => {
    assert.ok(t['--cb-host-tint'], 'Compose gives the Cadence screens a tint of their own');
    for (const word of ['--foreground', '--muted-foreground']) {
      const c = contrast(t['--cb-host-tint'], t[word]);
      assert.ok(c >= 4.5, `${word} ${c.toFixed(2)}`);
    }
  });
}
