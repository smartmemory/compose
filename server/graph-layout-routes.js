/**
 * graph-layout-routes.js — persistent graph node positions.
 *
 * Mounts:
 *   GET  /api/graph/layout → { positions: { [itemId]: {x, y} }, project, version, madeFor }
 *   POST /api/graph/layout → body { positions: {...}, project?, version?, arranged? } merged into existing.
 *
 * `project` and `version` name the map as it is now (lib/graph-version.js), `madeFor: {project, version}` the one the
 * positions were made for, null when nobody recorded it (B-GL1). The first positions of a file and cards moved by hand
 * (`arranged`) set it to the version the page drew. Places the page fills in for new cards leave it as it was.
 * Positions made on a map that is not the one here now are refused with `map_changed` and nothing is written (F-03).
 * Contract: docs/features/COMP-COCKPIT-PROJECT-MODEL-1/project-model-contract.json.
 *
 * Storage: <dataDir>/graph-layout.json (resolved per-request via getDataDir()
 * so project switches see the right file).
 *
 * Merge semantics: POST is a partial update. Existing entries not present in
 * the body are preserved. Entries present in the body overwrite. Pass
 * `{ positions: { id: null } }` to drop an entry.
 */
import path from 'node:path';
import { getDataDir, getTargetRoot } from './project-root.js';
import { isRecord, readJsonFile, setAsideDamaged } from './damaged-file.js';
import { replaceFileSync } from '../lib/fenced-file.js';
import { deriveId } from '../lib/discover-workspaces.js';
import { graphVersion, isGraphVersion } from '../lib/graph-version.js';

const LOCK_TIMEOUT_MS = 2_000;

function layoutFile() {
  return path.join(getDataDir(), 'graph-layout.json');
}

function readLayout() {
  const { value, damaged } = readJsonFile(layoutFile(), (data) => isRecord(data) && isRecord(data.positions));
  if (damaged) console.error('[graph-layout] read failed:', damaged);
  const made = value?.madeFor;
  const madeFor = typeof made?.project === 'string' && isGraphVersion(made.version) ? { project: made.project, version: made.version } : null;
  return { positions: value?.positions ?? {}, madeFor, damaged };
}

/** Save what `change` makes of the layout on disk, read under the lock, so places another server saved stay. Returns it. */
function changeLayout(change) {
  const file = layoutFile();
  let next;
  replaceFileSync(file, () => {
    const { damaged, ...layout } = readLayout();
    if (damaged) setAsideDamaged(file, damaged, 'graph-layout');
    next = change(layout);
    return JSON.stringify({ positions: next.positions, ...(next.madeFor && { madeFor: next.madeFor }) }, null, 2) + '\n';
  }, { timeoutMs: LOCK_TIMEOUT_MS });
  return next;
}

function isFiniteNumber(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

/** The existing positions with the incoming ones laid over them. */
function mergePositions(existing, incoming) {
  const merged = { ...existing };
  for (const [id, pos] of Object.entries(incoming)) {
    if (pos === null) {
      delete merged[id];
      continue;
    }
    if (!pos || typeof pos !== 'object') continue;
    if (!isFiniteNumber(pos.x) || !isFiniteNumber(pos.y)) continue;
    merged[id] = { x: pos.x, y: pos.y };
  }
  return merged;
}

/** `getGraph` answers the workspace's `{items, connections}`. Without it the map's version is unknown (null). */
export function attachGraphLayoutRoutes(app, { getGraph = null } = {}) {
  const currentProject = () => deriveId({ root: getTargetRoot() }).id;

  app.get('/api/graph/layout', (_req, res) => {
    const { positions, madeFor } = readLayout();
    res.json({ positions, project: currentProject(), version: getGraph ? graphVersion(getGraph()) : null, madeFor });
  });

  app.post('/api/graph/layout', (req, res) => {
    const body = req.body || {};
    const incoming = body.positions;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      return res.status(400).json({ error: 'positions object required' });
    }
    const project = currentProject();
    const { version, arranged } = body;
    if (body.project !== undefined && body.project !== project) {
      return res.status(409).json({ code: 'other_project', error: 'These positions belong to another project. Reload the map.' });
    }
    if (version !== undefined && !isGraphVersion(version)) {
      return res.status(400).json({ error: 'version must be the version of a map' });
    }
    if (version !== undefined && getGraph && version !== graphVersion(getGraph())) {
      return res.status(409).json({
        code: 'map_changed',
        error: 'The map has changed since it was drawn here. Look at it as it is now, then move the card again. If it still looks old, reload the page.',
      });
    }
    let saved;
    try {
      saved = changeLayout(({ positions, madeFor }) => {
        const first = Object.keys(positions).length === 0;
        return {
          positions: mergePositions(positions, incoming),
          madeFor: version && (first || arranged === true) ? { project, version } : madeFor,
        };
      });
    } catch (err) {
      console.error('[graph-layout] write failed:', err.message);
      return res.status(500).json({ error: 'failed to persist layout' });
    }
    res.json({ ok: true, ...saved });
  });
}
