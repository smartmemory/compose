/** Runs that only write documents. They have no private copy and no merge, so nothing about them may promise either. */
import { completeDelivered } from '../build-completion.js';
import { repository } from './git.js';

function hasCommit(target) {
  try { return Boolean(repository(target)); } catch { return false; }
}

/**
 * A plan writes new documents and files items through Compose's own commands. Both belong in the project, and a copy would refuse
 * them. A research run writes one report: it uses a copy where Git can merge it, and the project where there is no Git.
 */
export const writesInProject = ({ mode, template, target }) => mode === 'plan' || (template === 'research' && !hasCommit(target));

export const announceDocuments = (code, cwd) =>
  console.log(code + ' writes documents only, directly in ' + cwd + '. Nothing is committed or merged. Look at the new files and commit them yourself.');

/** The end of such a run. There is no commit, so an item that is completed by its code stays open. */
export const completeDocuments = ({ project, code, mode, itemId, tracksRecord, visionWriter }) =>
  completeDelivered({ project, evidenceRoot: project, code, mode, itemId, tracksRecord, commit: null, evidence: {}, visionWriter });
