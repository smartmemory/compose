/**
 * research.js: questions people look into, and the planning drafts that come out of them (COMP-ROOM-IDEAS, 2.0 rows R02, R03).
 * Contract: docs/features/COMP-ROOM-IDEAS/research-contract.json. Absent in remote mode (server/vision-server.js).
 *
 * 1. Guards: the open project, plain errors
 * 2. Evidence as it is now
 * 3. The roadmap as a draft sees it
 * 4. The routes: attachResearch
 */
import { DiscussionError } from '../lib/discussion.js';
import { ideaboxContext } from '../lib/fluid/ideabox-ops.js';
import { draftIdea, parseDraft, readDrafts, saveDraft } from '../lib/planning-draft.js';
import { itemOf, openWork, placeDraft } from '../lib/planning-placement.js';
import { CHANGED } from '../lib/research-record.js';
import { ObservationError, readObservations } from '../lib/product-observation.js';
import { parseQuestion, questionEvidence, readQuestions, saveQuestion } from '../lib/research-question.js';
import { loadConfig } from './ideabox-routes.js';
import { attachProposals } from './planning-proposals.js';
import { personName } from './person-name.js';
import { checkedSource, documentsOf, openSource, sourceChanged } from './product-observation.js';
import { captureCut } from './roadmap-cuts.js';
import { requireSensitiveToken } from './security.js';

const ROUTE = '/api/research';

// ---- 1. Guards -----------------------------------------------------------------------------------------------------------
const OTHER_PROJECT = 'This page shows another project. Open the project again.';
const NOT_KNOWN = 'It is not known whether this was saved. Read it again.';

/** Runs `answer(root, req)` for the open project. An error without a status may hold a path, so it is not passed on. */
const forProject = (failed, answer) => async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { root, id } = req.workspace ?? {};
  if (!root || !id || req.get('X-Compose-Workspace-Id') !== id) return res.status(409).json({ error: OTHER_PROJECT });
  try {
    const body = await answer(root, req);
    if (!res.destroyed) res.json({ workspaceId: id, ...body });
  } catch (error) {
    const known = error instanceof DiscussionError || error instanceof ObservationError;
    if (!known) console.warn(`[research] ${failed} ${error.message}`);
    if (!res.destroyed) res.status(known ? error.status : 503).json({ error: known ? error.message : failed });
  }
};

const contextOf = (root) => ideaboxContext(root, { config: loadConfig(root) ?? {}, origin: 'ui:ideabox' });

async function ideaOf(root, id) {
  const { provider } = await contextOf(root);
  const idea = await provider.getRecord(id).catch(() => null);
  if (idea?.kind !== 'idea') throw new DiscussionError(400, 'This idea is not in this project.');
  return idea;
}

// ---- 2. Evidence as it is now ----------------------------------------------------------------------------------------------
/** A corrected observation keeps its earlier texts, so evidence finds it under the id it had then. */
const observationAt = (observations, id) => observations.find((row) => row.id === id || row.earlier.some((before) => before.id === id));

function evidenceNow(root, observations, { source, name, hash, mark, shows, limits, at, by }) {
  const row = { mark, source, shows, limits: limits ?? null, at: at ?? null, by: by ?? null, title: null, changed: null, observation: null };
  if (source === 'document') return { ...row, title: name.split('/').at(-1), changed: sourceChanged(root, name, hash) };
  if (source !== 'observation') return row;
  const found = observationAt(observations, name);
  if (!found) return row;
  const { feature, seenBy, seenOn, expected, happened, withdrawn } = found;
  return { ...row, title: `User observation, ${seenOn ?? 'date unknown'}`, changed: found.id !== name || withdrawn,
    observation: { feature, seenBy, seenOn, expected, happened, withdrawn } };
}

/** Checks what new evidence or a new link names, and keeps how a document read. */
async function checked(root, sent) {
  if (sent.action === 'link') return { ...sent, idea: (await ideaOf(root, sent.idea)).handle };
  if (sent.action !== 'evidence') return sent;
  if (sent.of && !sent.name) {
    // Only the words are corrected: the source stays, and so does how its document read.
    const { source, name, hash } = questionEvidence(root, sent.id, sent.of) ?? {};
    if (source !== sent.source) throw new DiscussionError(409, CHANGED);
    return { ...sent, name: name ?? null, ...(hash && { hash }) };
  }
  if (sent.source === 'document') return { ...sent, hash: checkedSource(root, sent.name) };
  if (sent.source === 'observation' && !observationAt(await readObservations(root), sent.name))
    throw new DiscussionError(400, 'This observation is not in this project. Choose one from the list.');
  return { ...sent, ...(sent.source === 'note' && { name: null }) };
}

// ---- 3. The roadmap as a draft sees it --------------------------------------------------------------------------------------
/** The items as the Roadmap shows them, from the same reading. A project without any item has an empty plan. */
async function featuresOf(app, root, id) {
  try {
    return (await captureCut(app, root, id, { map: true }))?.snapshot.data.features ?? [];
  } catch (error) {
    if (error.message === 'No readable features') return [];
    console.warn(`[research] roadmap not read: ${error.message}`);
    throw new DiscussionError(503, 'The roadmap cannot be read right now, so nothing was added to it.');
  }
}

async function changeDraft(app, req, root, sent, broadcast) {
  const by = personName(sent.by);
  const features = () => featuresOf(app, root, req.workspace.id);
  if (sent.action === 'place') {
    await placeDraft(root, sent, by, { context: await contextOf(root), features });
    broadcast?.({ type: 'ideaboxUpdated', timestamp: new Date().toISOString() });
    return sent.id;
  }
  const idea = await ideaOf(root, sent.action === 'start' ? sent.idea : draftIdea(root, sent.id));
  const begun = sent.action !== 'start' && readDrafts(root, [idea]).find((row) => row.id === sent.id)?.placing;
  return saveDraft(root, sent, idea, by, !!begun && !!itemOf(await features(), idea.handle));
}

// ---- 4. The routes --------------------------------------------------------------------------------------------------------
export function attachResearch(app, { remote = false, broadcastMessage } = {}) {
  if (remote) return;
  attachProposals(app, forProject, NOT_KNOWN);

  app.get(ROUTE, forProject('The questions cannot be read right now.', async (root) => {
    const observations = await readObservations(root);
    const ideas = await (await contextOf(root)).provider.listRecords({ kind: 'idea' });
    return { questions: readQuestions(root).map((row) => ({ ...row, evidence: row.evidence.map((entry) => evidenceNow(root, observations, entry)) })), drafts: readDrafts(root, ideas) };
  }));

  app.get(ROUTE + '/choices', forProject('Sources cannot be listed right now.', async (root) => {
    const [observations, files] = await Promise.all([readObservations(root), documentsOf(root)]);
    return { files, observations: observations.filter((row) => !row.withdrawn).map(({ id, feature, seenOn, happened }) => ({ id, feature, seenOn, happened })) };
  }));

  app.get(ROUTE + '/plan', forProject('The roadmap cannot be read right now.', async (root, req) => ({ features: openWork(await featuresOf(app, root, req.workspace.id)) })));

  app.get(ROUTE + '/source', forProject('This source cannot be read right now.', async (root, req) => {
    const { id, evidence } = req.query;
    const named = typeof id === 'string' && typeof evidence === 'string' ? questionEvidence(root, id, evidence) : null;
    if (named?.source !== 'document') throw new DiscussionError(404, 'This evidence names no document.');
    return openSource(root, { source: named.name, sourceHash: named.hash ?? null });
  }));

  // By a person at this computer, with the desktop token only: a paired phone gets no right here.
  app.post(ROUTE + '/questions', requireSensitiveToken, forProject(NOT_KNOWN, async (root, req) => {
    const sent = parseQuestion(req.body);
    return { saved: true, id: saveQuestion(root, await checked(root, sent), personName(sent.by)) };
  }));
  app.post(ROUTE + '/drafts', requireSensitiveToken, forProject(NOT_KNOWN, async (root, req) => ({ saved: true, id: await changeDraft(app, req, root, parseDraft(req.body), broadcastMessage) })));
}
