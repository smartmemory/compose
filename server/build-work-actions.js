/**
 * What a person asks of a kept private build: POST /api/build/work/:id/integrate, /discard and /stop-waiting. No agent and no model runs here.
 * Reading routes are in build-work-read.js. Contract: docs/private-builds.md.
 */
import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { discardSaved, integrateSaved } from '../lib/build-work/actions.js';
import { reasonOf } from '../lib/build-work/held.js';
import { recoverWorkspaces } from '../lib/build-work/recovery.js';
import { listWork } from '../lib/build-work/record.js';
import { stopWaiting } from '../lib/build-work/test-slot.js';
import { maskSecrets } from '../lib/mask-secrets.js';
import { getTargetRoot, onProjectSwitch, trackProjectWork } from './project-root.js';
import { requireSensitiveOrPaired as requireSensitiveToken } from './security.js';

const isText = value => typeof value === 'string' && value.length > 0;

const CONTRACT = JSON.parse(readFileSync(new URL('../contracts/build-work.schema.json', import.meta.url), 'utf8'));
const contract = new Ajv2020({ strict: false }).addSchema(CONTRACT, 'work');
const fits = { integrate: contract.compile({ $ref: 'work#/$defs/integrateRequest' }), discard: contract.compile({ $ref: 'work#/$defs/discardRequest' }) };

/** What is wrong with the request, in words, or null. The contract decides, the first three only say the usual mistakes better. */
function malformed(body, action) {
  const { expected, approve, confirm } = body;
  if (!isText(expected?.phase) || !isText(expected?.updatedAt)) return 'Say which state of the build you saw: expected.phase and expected.updatedAt.';
  if (action === 'integrate' && approve !== undefined && !contract.validate('work#/$defs/commit', approve)) return 'approve must be the commit you looked at.';
  if (action === 'discard' && !isText(confirm)) return 'Deleting a copy needs its id in confirm.';
  if (!fits[action](body)) {
    const [{ instancePath, message, params }] = fits[action].errors;
    return 'The request does not follow the contract: ' + [instancePath.slice(1).replaceAll('/', '.'), message, params.additionalProperty].filter(Boolean).join(' ') + '.';
  }
  return null;
}

function answer(action, run) {
  return async (req, res) => {
    const body = req.body || {};
    const wrong = malformed(body, action);
    if (wrong) return res.status(400).json({ error: wrong });
    try {
      res.json(await trackProjectWork(() => run({ ...body, id: req.params.id })));
    } catch (error) {
      if (!error.status) console.warn('[build] WARNING: ' + action + ' of ' + req.params.id + ' failed: ' + maskSecrets(error.stack ?? String(error)));
      res.status(error.status ?? 500).json({ error: maskSecrets(reasonOf(error)), ...(error.work && { work: error.work }) });
    }
  };
}

/** Look after copies that a crash left behind. Never begins a merge, never delays the start of the server. */
function recoverLater(project) {
  setImmediate(() => recoverWorkspaces(project).catch(error =>
    console.warn('[build] WARNING: saved builds of ' + project + ' could not be looked after. ' + reasonOf(error))));
}

export function attachBuildWorkActions(app, { getProjectRoot = getTargetRoot, visionWriter, stratum, recover = true } = {}) {
  app.post('/api/build/work/:id/integrate', requireSensitiveToken, answer('integrate', ({ id, expected, approve }) =>
    integrateSaved({ project: getProjectRoot(), id, expected, approve, visionWriter, stratum })));
  app.post('/api/build/work/:id/discard', requireSensitiveToken, answer('discard', ({ id, expected, confirm }) =>
    discardSaved({ project: getProjectRoot(), id, expected, confirm })));
  app.post('/api/build/work/:id/stop-waiting', requireSensitiveToken, ({ params: { id }, body }, res) => {
    const seen = listWork(getProjectRoot()).some(work => work.id === id && work.testSlot && work.testSlot.waitingSince === body?.waitingSince);
    if (seen && stopWaiting(id)) return res.json({ ok: true });
    return res.status(409).json({ error: 'This build does not wait for this test slot here any more. Look at its state.' });
  });
  if (!recover) return;
  recoverLater(getProjectRoot());
  onProjectSwitch(root => recoverLater(root));
}
