import test from 'node:test';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import displayScale from '../lib/postcss-display-scale.js';

const build = async (css, from) => (await postcss([displayScale]).process(css, { from })).css;
const T = 'var(--text-scale, 1)';
const D = 'var(--density, 1)';

test('fixed text sizes and their line heights grow with the text size of the project', async () => {
  assert.equal(await build('a{font-size:11px;line-height:1rem}'), `a{font-size:calc(11px * ${T});line-height:calc(1rem * ${T})}`);
  assert.equal(await build("a{font:600 14px/20px Inter}"), `a{font:600 calc(14px * ${T})/calc(20px * ${T}) Inter}`);
  assert.equal(await build("a{font:14px/1.45 Inter}"), `a{font:calc(14px * ${T})/1.45 Inter}`);
  assert.equal(await build('a{font-size:var(--type-label)}'), `a{font-size:calc(var(--type-label) * ${T})}`);
  assert.equal(await build('a{font-size:clamp(16px,2vw,28px)}'), `a{font-size:calc(clamp(16px,2vw,28px) * ${T})}`);
});

test('a size that follows its parent is not made larger twice', async () => {
  for (const css of ['a{font-size:0.9em}', 'a{font-size:93.75%}', 'a{font-size:inherit}', 'a{line-height:1.4}', 'a{font:inherit}', 'a{font-size:var(--compose-font-size, 13px)}']) {
    assert.equal(await build(css), css);
  }
});

test('density changes the height of rows, never their width', async () => {
  assert.equal(await build('a{padding:4px 8px}'), `a{padding:calc(4px * ${D}) 8px calc(4px * ${D}) 8px}`);
  assert.equal(await build('a{padding:1rem}'), `a{padding:calc(1rem * ${D}) 1rem calc(1rem * ${D}) 1rem}`);
  assert.equal(await build('a{padding-top:4px;padding-left:4px}'), `a{padding-top:calc(4px * ${D});padding-left:4px}`);
  assert.equal(await build('a{gap:8px}'), `a{gap:calc(8px * ${D}) 8px}`);
  assert.equal(await build('a{padding:0}'), 'a{padding:0}');
  const padded = 'a{padding:env(safe-area-inset-top) 10%}';
  assert.equal(await build(padded), padded);
});

test('the terminal keeps its own letters', async () => {
  assert.equal(await build('a{font-size:11px}', '/x/node_modules/xterm/css/xterm.css'), 'a{font-size:11px}');
});
