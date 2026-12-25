/**
 * design-marks.js: what a design and each of its messages record about themselves (COMP-V2-GAPS-WAVE-2, B-DS2):
 * who wrote it, the item it belongs to, and the version it was about. Shapes: `contracts/design-session.schema.json`.
 */
import path from 'node:path';
import { designVersion } from '../lib/design-version.js';
import { resolveFeaturesPathFromConfig } from '../lib/project-paths.js';
import { gateFile } from './gate-review.js';
import { personName } from './person-name.js';
import { workVersion } from './work-version.js';

/** The agent every design conversation runs with: the name `agentRun` is called with. */
export const DESIGN_AGENT = 'claude';

const UNKNOWN_WORK = { commit: null, uncommitted: null, plan: null };
const workNow = (root, featureCode) => (root ? workVersion(root, featureCode) : UNKNOWN_WORK);

export const agentAuthor = () => ({ kind: 'agent', name: DESIGN_AGENT });

export function personAuthor(named, req) {
  const name = personName(named, req);
  return { kind: 'person', name: name === 'unknown' ? null : name };
}

/** The item and the version a message is about, read while `session` is the design its writer has in front of them. */
export function messageMarks(root, session, author) {
  return { author, item: session.featureCode, about: { design: designVersion(session.decisions), work: workNow(root, session.featureCode) } };
}

/** What a new design starts from: the hash of the feature's own record (feature.json) and the project's version. */
export function startMarks(root, featureCode) {
  const file = root && featureCode ? path.relative(root, path.join(resolveFeaturesPathFromConfig(root), featureCode, 'feature.json')) : null;
  return { record: gateFile(root, file)?.hash ?? null, work: workNow(root, featureCode ?? null) };
}

/**
 * Why a request made on another version of the design is refused, or null. A page names the design it shows (`designId`,
 * `designVersion`); an older page names nothing and is not checked.
 */
export function staleDesign(session, { designId, designVersion: seen } = {}) {
  if (designId !== undefined && designId !== session.id) return 'A newer design has taken the place of the one on your page. Nothing was saved. The newer one is shown now.';
  if (seen !== undefined && seen !== designVersion(session.decisions)) return 'This design has changed since your page showed it. Nothing was saved. The design as it is now is shown, please look at it and send again.';
  return null;
}

/** What a request was made on, in the words of `staleDesign`. */
export const seenOf = (session) => ({ designId: session.id, designVersion: designVersion(session.decisions) });

/**
 * Why a completion is refused, or null. Its document was written from the design as it was `asked` for: the design that is
 * saved now has to be that one, still open and without a message that the document knows nothing of.
 */
export function staleCompletion(session, asked) {
  if (session.id !== asked.id) return 'A newer design has taken the place of the one that was to be completed. The newer one was left open and is shown now.';
  if (session.status === 'complete') return 'This design is complete already. It was not completed a second time.';
  if (session.messages.length !== asked.messages.length || staleDesign(session, seenOf(asked))) {
    return 'The design went on while its document was written, so it was not completed and nothing is left out. Please look at it and complete it again.';
  }
  return null;
}
