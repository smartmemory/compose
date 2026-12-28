/**
 * product-observation.js: the user observations of the open project (COMP-ROOM-LEARNING, row B-FB).
 * Contract: docs/features/COMP-ROOM-LEARNING/observation-contract.json. Absent in remote mode (server/index.js).
 *
 * 1. Guards: the open project, plain errors
 * 2. The source file
 * 3. Features and files a person can choose
 * 4. The routes: attachProductObservation
 */
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { observationData, ObservationError, observationSource, parseObservation, readObservations, saveObservation } from '../lib/product-observation.js';
import { resolveDocsPath } from '../lib/project-paths.js';
import { isListable, readProjectFile } from './project-files.js';
import { captureCut } from './roadmap-cuts.js';
import { requireSensitiveToken } from './security.js';

const ROUTE = '/api/process/observations';

// ---- 1. Guards -----------------------------------------------------------------------------------------------------------
const OTHER_PROJECT = 'This page shows another project. Open the project again.';

/** Runs `answer(root, id)` for the open project. An error without a status may hold a path, so it is not passed on. */
const forProject = (failed, answer) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { root, id } = req.workspace ?? {};
  if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.status(409).json({ error: OTHER_PROJECT });
  try {
    const body = await answer(root, id, req);
    if (!res.destroyed) res.json({ workspaceId: id, ...body });
  } catch (error) {
    if (!(error instanceof ObservationError)) console.warn(`[observations] ${failed} ${error.message}`);
    if (!res.destroyed) res.status(error instanceof ObservationError ? error.status : 503).json({ error: error instanceof ObservationError ? error.message : failed });
  }
};

function onlyQuery(req, ...names) {
  if (Object.keys(req.query).some((name) => !names.includes(name)) || names.some((name) => typeof req.query[name] !== 'string'))
    throw new ObservationError(400, 'This is not a question about observations.');
}

// ---- 2. The source file --------------------------------------------------------------------------------------------------
const MOST = 1024 * 1024;
const hash = (text) => createHash('sha256').update(text).digest('hex');

/** The words of a project file. Asked as for a phone: a file that may hold keys is never a source, on no screen. */
function sourceText(root, name) {
  try { return readProjectFile(root, name, true); } catch { return null; }
}

export function checkedSource(root, name) {
  const text = sourceText(root, name);
  if (text === null) throw new ObservationError(400, 'The source file was not found in this project, or it may hold keys. Name a file below the project folder.');
  return hash(text);
}

/** Whether a named file reads otherwise than it did. Null when that is not known or the file is no longer there. */
export function sourceChanged(root, name, before) {
  const text = before ? sourceText(root, name) : null;
  return text === null ? null : hash(text) !== before;
}

export function openSource(root, named) {
  const text = sourceText(root, named.source);
  if (text === null) throw new ObservationError(404, 'The source file is no longer there.');
  if (text.includes('\0') || text.includes('\uFFFD')) throw new ObservationError(415, 'This file is not text. Open it in the project folder.');
  if (text.length > MOST) throw new ObservationError(413, 'This file is too long to show here. Open it in the project folder.');
  return { text, changed: named.sourceHash === null ? null : hash(text) !== named.sourceHash };
}

function readSource(root, id) {
  const named = observationSource(root, id);
  if (!named) throw new ObservationError(404, 'This observation names no source file.');
  return openSource(root, named);
}

// ---- 3. Features and files a person can choose ----------------------------------------------------------------------------
/** The features as the Roadmap shows them, from the same reading. */
async function featuresOf(app, root, id) {
  const cut = await captureCut(app, root, id, { map: true });
  return (cut?.snapshot.data.features ?? []).map((feature) => ({ id: feature.id, title: feature.title }));
}

async function checkFeature(app, root, id, feature) {
  let features;
  try { features = await featuresOf(app, root, id); } catch (error) {
    console.warn(`[observations] roadmap not read: ${error.message}`);
    throw new ObservationError(503, 'Nothing was saved. The roadmap cannot be read, so the feature cannot be checked.');
  }
  if (!features.some((row) => row.id === feature)) throw new ObservationError(400, `This project has no feature ${feature}. Choose one from the list.`);
}

const FILES = 3000;
export async function documentsOf(root) {
  const docs = resolveDocsPath(root);
  const below = relative(root, docs);
  if (below.startsWith('..') || isAbsolute(below)) return [];
  const names = await readdir(docs, { recursive: true }).catch(() => []);
  return names.filter((name) => /\.(md|txt)$/i.test(name)).map((name) => join(below, name).split(sep).join('/'))
    .sort().slice(0, FILES).filter((name) => isListable(root, name, true));
}

// ---- 4. The routes --------------------------------------------------------------------------------------------------------
export function attachProductObservation(app) {
  app.get(ROUTE, forProject('The observations cannot be read right now.', async (root, id, req) => {
    onlyQuery(req);
    return { observations: await readObservations(root) };
  }));

  app.get(ROUTE + '/choices', forProject('Features and files cannot be listed right now.', async (root, id, req) => {
    onlyQuery(req);
    const [features, files] = await Promise.all([featuresOf(app, root, id), documentsOf(root)]);
    return { features, files };
  }));

  app.get(ROUTE + '/source', forProject('The source file cannot be read right now.', async (root, id, req) => {
    onlyQuery(req, 'id');
    return readSource(root, req.query.id);
  }));

  // Written down by a person at this computer. The desktop token only: a paired phone gets no right here.
  app.post(ROUTE, requireSensitiveToken, forProject('Nothing is known to be saved. Read the observations again.', async (root, id, req) => {
    const observation = parseObservation(req.body);
    const before = observation.action === 'correct' ? observationData(root, observation.id) : {};
    if (observation.feature !== before.feature) await checkFeature(app, root, id, observation.feature);
    if (observation.source) observation.sourceHash = observation.source === before.source ? before.sourceHash : checkedSource(root, observation.source);
    return { saved: true, id: saveObservation(root, observation) };
  }));
}
