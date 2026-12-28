/**
 * graph-export.js — Generate roadmap-graph.html from vision store state.
 *
 * COMP-ROADMAP-GRAPH-2: this is the LIVE projection of the one graph model.
 * It no longer ships its own template/status maps — it converts the live
 * vision store through visionToGraphInputs() and renders with the single
 * canonical renderer (buildGraph -> renderGraphHtml), the same chain the
 * headless CLI/MCP/CI path uses. "Export what the cockpit shows."
 *
 * Routes: GET (the whole project) and POST (what the page shows) /api/export/roadmap-graph, POST .../save (the same as a
 * file in the project, never over a file nobody agreed to replace).
 */

import path from 'node:path';
import fs from 'node:fs';
import { getTargetRoot } from './project-root.js';
import { visionToGraphInputs } from '../lib/roadmap-graph/vision-adapter.js';
import { buildGraph } from '../lib/roadmap-graph/model.js';
import { renderGraphHtml } from '../lib/roadmap-graph/render.js';
import { loadGraphConfig } from '../lib/roadmap-graph/config.js';
import { replaceFileSync } from '../lib/fenced-file.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { itemCode, itemTitle } from '../lib/item-record.js';
import { hash } from '../lib/roadmap-journal.js';

const FILE = 'docs/roadmap-graph.html';
const LOCK_TIMEOUT_MS = 2_000;
const MAX_FILTER = 600;
/** States the map has its own border for. Any other one is written on the card. */
const DRAWN = new Set(['planned', 'in_progress', 'partial', 'blocked', 'parked']);

const refuse = (status, code, error, more) => Object.assign(new Error(error), { status, body: { code, error, ...more } });

/** Each item as a point of the map: by its title, with a name of its own (the feature code, or the title made unique). */
function asPoints(items) {
  const taken = new Set(items.map(itemCode).filter(Boolean));
  return items.map((item) => {
    const title = itemTitle(item) || 'No title';
    let featureCode = itemCode(item);
    if (!featureCode) {
      featureCode = title;
      for (let n = 2; taken.has(featureCode); n++) featureCode = `${title} (${n})`;
      taken.add(featureCode);
    }
    return { ...item, type: 'feature', lifecycle: null, featureCode, title };
  });
}

/**
 * Render what a person has on screen as a standalone page, through the one canonical renderer.
 *
 * `wanted` is what the page sends: `ids`, the items it shows (none = the whole project), and `filter`, the words for how
 * they were chosen. The records are always the server's own. An id that is not there any more refuses the export, so a
 * file never holds less than it says.
 *
 * @returns {{html: string, revision: string, savedAt: string, items: number}} `revision`: one version over the records
 *   in the export; it changes when one of them does
 */
export function exportShown({ root, project, items, connections }, wanted = {}) {
  const { ids, filter } = wanted;
  if (ids !== undefined && !(Array.isArray(ids) && ids.every((id) => typeof id === 'string'))) {
    throw refuse(400, 'bad_ids', 'The items to export must be a list.');
  }
  if (filter !== undefined && (typeof filter !== 'string' || filter.length > MAX_FILTER)) {
    throw refuse(400, 'bad_filter', 'The words for the filter are too long.');
  }
  const picked = ids && new Set(ids);
  const shown = picked ? items.filter((i) => picked.has(i.id)) : items;
  if (picked && shown.length !== picked.size) {
    throw refuse(409, 'map_changed', 'Some of these items are not in the project any more, so nothing was exported. Let the map refresh, then export again.');
  }
  const there = new Set(shown.map((i) => i.id));
  const links = connections.filter((c) => there.has(c.fromId) && there.has(c.toId));
  const revision = hash({ project, items: shown.map((i) => hash(i)).sort(), connections: links.map((c) => hash(c)).sort() });
  const savedAt = new Date();

  const points = asPoints(shown);
  const { nodes, edges } = buildGraph({ ...visionToGraphInputs(points, links), keepDone: true });
  const coded = new Set(shown.map(itemCode).filter(Boolean));
  for (const node of nodes) {
    if (!coded.has(node.id)) node.label = node.label.slice(node.id.length + 1);
    if (!DRAWN.has(node.status)) node.label += `\n(${node.status.replaceAll('_', ' ')})`;
  }
  const about = [
    `Project ${project}`,
    picked && shown.length < items.length ? `${shown.length} of ${items.length} items` : `All ${items.length} items`,
    filter || null,
    `Map version ${revision.slice(0, 8)}`,
    `Exported ${savedAt.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' })}`,
  ].filter(Boolean).join(' · ');
  return {
    html: renderGraphHtml({ nodes, edges, config: loadGraphConfig(root), about }),
    revision, savedAt: savedAt.toISOString(), items: shown.length,
  };
}

/** The export's answer, or its refusal, for any route that has one. */
export function sendExport(res, make) {
  try {
    const answer = make();
    if (answer.html) return res.type('html').send(answer.html);
    return res.json(answer);
  } catch (err) {
    if (err.body) return res.status(err.status).json(err.body);
    console.error('[graph-export]', err);
    return res.status(500).json({ error: 'The map could not be exported.' });
  }
}

/** The file there now: null, or `{version, changedAt}` so a page can say what would be replaced. */
function savedFile(file) {
  try {
    return { version: hash(fs.readFileSync(file, 'base64')), changedAt: fs.statSync(file).mtime.toISOString() };
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

/** Save the page. A file that is there stays unless `replace` names exactly that file: it may be the person's own. */
function saveShown(root, html, replace) {
  const file = path.join(root, FILE);
  replaceFileSync(file, () => {
    const now = savedFile(file);
    if (now && now.version !== replace) {
      throw refuse(409, replace ? 'file_changed' : 'file_exists', replace
        ? `${FILE} was changed after you looked at it, so it was left as it is.`
        : `There is already a ${FILE}, so nothing was saved.`,
      { file: FILE, fileVersion: now.version, changedAt: now.changedAt });
    }
    return html;
  }, { timeoutMs: LOCK_TIMEOUT_MS });
  return file;
}

// ---------------------------------------------------------------------------
// Route
// ---------------------------------------------------------------------------

export function attachGraphExportRoutes(app, { store, requireSensitiveToken }) {
  // The save route writes to the project filesystem, so it must be token-
  // gated like every other state-changing route (COMP-COCKPIT-10 review).
  const tokenGate = requireSensitiveToken || ((_req, res, _next) =>
    res.status(500).json({ error: 'requireSensitiveToken not configured' }));

  const shown = (wanted) => {
    const root = getTargetRoot();
    const { items, connections } = store.getState();
    return exportShown({ root, project: deriveId({ root }).id, items, connections }, wanted);
  };

  // GET: the whole project. POST: only what the page shows, named in the body. Both write nothing.
  app.get('/api/export/roadmap-graph', (_req, res) => sendExport(res, () => shown({})));
  app.post('/api/export/roadmap-graph', (req, res) => sendExport(res, () => shown(req.body ?? {})));

  // POST save: the same page as a file in the project. `replace` is the `fileVersion` of an earlier refusal.
  app.post('/api/export/roadmap-graph/save', tokenGate, (req, res) => sendExport(res, () => {
    const { html, ...what } = shown(req.body ?? {});
    const saved = saveShown(getTargetRoot(), html, req.body?.replace);
    return { ok: true, path: saved, file: FILE, ...what, fileVersion: savedFile(saved)?.version ?? null };
  }));
}
