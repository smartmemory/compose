/**
 * write-authority.js: who may change something through the API of this computer.
 *
 * Reaching 127.0.0.1 is no sign of the person: a command of a build reaches it too. Every write needs one of these:
 * the page of this computer or a paired device or the server's key (security.js), or the proof of a local program that it may
 * write the person's files (lib/write-proof.js). A route added later is closed until somebody puts it on OPEN below. What
 * is there decides, starts and writes nothing, except pairing, which has checks of its own. The reports of an agent and the start
 * and end of its session are not there: they start paid summaries and the agent of the journal. test/write-authority.test.js
 * asks every mounted route.
 *
 * Local mode only. With remote access on, the gate in front of every route asks for a key already.
 */
import { requireSensitiveOrPaired } from './security.js';
import { mapResolverErrorToResponse, requestedWorkspace } from './workspace-middleware.js';
import { bodyDigest, PROOF_HEADER, takeProof } from '../lib/write-proof.js';

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const OPEN = [
  /^\/api\/desktop\/access$/,                    // the question whether this is the person's own browser
  /^\/api\/auth\//,                             // pairing has its own checks
  /^\/api\/canvas\/(open|scroll|close)$/,       // shows a file of the project on the page
  /^\/api\/wiki\/query\/[^/]+$/,                // the rest asks a question with a body
  /^\/api\/export\/roadmap-graph$/,
  /^\/api\/projects\/[^/]+\/graph\/export$/,
];

/** For express.json({ verify }): what the proof of a request is compared with. */
export const keepDigest = (req, _res, raw) => { req.bodyDigest = bodyDigest(raw); };

const isOpen = (req) => READS.has(req.method) || !/^\/api(\/|$)/i.test(req.path) || OPEN.some((path) => path.test(req.path));

/** The digest of what was really sent. Undefined when nobody has read the body yet: a route that reads its own takes no proof. */
const digestOf = (req) => req.bodyDigest ??
  (req.get('transfer-encoding') === undefined && !Number(req.get('content-length') ?? 0) ? bodyDigest() : undefined);

const ELSEWHERE = 'This change was meant for another project or another running Compose, so nothing was changed. ' +
  'Open the project of this folder in Compose, or run the command in the folder of the open project.';

/**
 * Middleware. Mounted after the body is read and after the desktop check, before every route. `resolveKnownWorkspace` is the one
 * of the workspace middleware behind it, so a proof is compared with the project the request will really use.
 */
export function createWriteAuthority({ resolveKnownWorkspace } = {}) {
  return function writeAuthority(req, res, next) {
    if (isOpen(req)) return next();
    const name = req.get(PROOF_HEADER);
    if (!name) return requireSensitiveOrPaired(req, res, next);
    let project;
    try { project = requestedWorkspace(req, { resolveKnownWorkspace }).root; } catch (error) { return mapResolverErrorToResponse(error, res, next); }
    const proved = takeProof(name, { port: req.socket.localPort, project, method: req.method, path: req.originalUrl, digest: digestOf(req) });
    if (proved === 'good') return next();
    if (proved === 'elsewhere') return res.status(409).json({ code: 'ProofForAnotherProject', error: ELSEWHERE });
    return requireSensitiveOrPaired(req, res, next);
  };
}
