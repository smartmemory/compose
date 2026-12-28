/**
 * render.js — render the roadmap-graph HTML from the packaged template by
 * replacing the @generated data regions (COMP-ROADMAP-GRAPH-1).
 *
 * Deterministic: identical inputs produce byte-identical output (no wall-clock
 * timestamps), which underpins the `--check` idempotency guarantee.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = resolve(__dirname, 'template.html');

const REGIONS = {
  config: ['/* @generated:config:start */', '/* @generated:config:end */'],
  nodes: ['/* @generated:nodes:start */', '/* @generated:nodes:end */'],
  edges: ['/* @generated:edges:start */', '/* @generated:edges:end */'],
};

/**
 * @param {{ nodes: object[], edges: object[], config: object, about?: string }} input
 *   `about`: a line over the map that says what an export holds. Without it the output is the same bytes for the same input.
 * @returns {string} full HTML document
 */
export function renderGraphHtml({ nodes, edges, config, about }) {
  let html = readFileSync(TEMPLATE_PATH, 'utf-8');
  const cfg = {
    title: config?.title || 'Roadmap Dependency Graph',
    subtitle: config?.subtitle || '',
    tracks: config?.tracks || {},
  };
  html = replaceRegion(html, 'config', `const GRAPH_CONFIG = ${stable(cfg)};`);
  html = replaceRegion(html, 'nodes', `const nodes = ${stable(nodes)};`);
  html = replaceRegion(html, 'edges', `const edges = ${stable(edges)};`);
  if (about) html = html.replace('<div id="tooltip">', () => `<p id="about" style="${ABOUT_STYLE}">${escapeHtml(about)}</p>\n<div id="tooltip">`);
  return html;
}

const ABOUT_STYLE = 'position:absolute;top:57px;left:14px;right:14px;margin:0;font-size:12px;color:#94a3b8;z-index:5;pointer-events:none';
const escapeHtml = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function replaceRegion(html, key, body) {
  const [start, end] = REGIONS[key];
  const s = html.indexOf(start);
  const e = html.indexOf(end);
  if (s === -1 || e === -1 || e < s) {
    throw new Error(`roadmap-graph template missing @generated:${key} region`);
  }
  return html.slice(0, s + start.length) + '\n' + body + '\n' + html.slice(e);
}

// Stable JSON serialization with sorted object keys for deterministic output. A title or a description must not end
// the script it is written into, or start another.
function stable(value) {
  return JSON.stringify(sortKeys(value), null, 2).replace(/<(?=\/?script|!--)/gi, '\\u003c');
}
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) out[k] = sortKeys(v[k]);
    return out;
  }
  return v;
}
