// Settle an approved proposal from its journal alone. This operation cannot
// construct a new change, amend the approval or submit an unfinished project.
import { realpathSync } from 'node:fs';
import { journal, locked, settleEnrollment } from './roadmap-journal.js';
import { readPortfolio } from './roadmap-reader/snapshot.js';
import { filingAccess } from './roadmap-service.js';
import { roadmapGit } from './roadmap-git.js';

export function filingIdentity({ workspace, project, checksum }) {
  return { workspace, project, checksum };
}

// A closed reader still has a way back even when the private draft is gone.
// Never serialize the approval, draft, destinations or record images here.
export function interruptedFiling(root, workspace) {
  let event;
  try {
    root = realpathSync(root);
    event = journal(root).pending;
  } catch { return null; }
  if (event?.operation !== 'file-proposal' || event.workspace !== workspace) return null;
  const result = { code: 'FILING_INTERRUPTED', error: 'A proposal filing was interrupted.' };
  try {
    filingAccess(root, event, readPortfolio(root));
    result.recovery = filingIdentity(event);
  } catch {
    result.error += ' Check write access and the project folder, then run compose roadmap durability recover.';
  }
  return result;
}

export function recoverFiling(root, command) {
  if (!command || Object.keys(command).some(key => !['workspace', 'project', 'checksum'].includes(key)) ||
      !command.workspace || !command.project || !/^[a-f0-9]{64}$/.test(command.checksum))
    throw Error('Expected the interrupted filing identity');
  root = realpathSync(root);
  return locked(root, log => {
    const event = log.pending;
    if (event?.operation !== 'file-proposal' || event.workspace !== command.workspace ||
        event.project !== command.project || event.checksum !== command.checksum)
      throw Error('The interrupted filing changed. Reload the roadmap.');
    const catalog = readPortfolio(root);
    filingAccess(root, event, catalog);
    // Under the writer lock, only the approval already in this exact intent
    // can be settled. Never pass caller-supplied record images to the journal.
    const settled = settleEnrollment(root, log, catalog, event);
    const kept = settled.events.at(-1)?.checksum === event.checksum;
    const git = roadmapGit(root, settled, kept ? event.request : undefined);
    return { ...filingIdentity(event), outcome: kept ? 'kept' : 'rolled-back',
      receipts: settled.events.length, ...(git && { head: git.base }) };
  });
}
