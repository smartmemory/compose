import { restoreHold } from './roadmap-launch-receipts.js';
import { deriveId } from './discover-workspaces.js';
// Local administration only. No background push, changes to launch policy or network calls.
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { journal, locked, settleEnrollment } from './roadmap-journal.js';
import { readPortfolio } from './roadmap-reader/snapshot.js';
import { roadmapGit, gitSetup, keptInGit } from './roadmap-git.js';
import { workJournal } from './work-journal.js';
import { withPrivateHistory } from './roadmap-backup.js';
import { exportHistory } from './roadmap-history-export.js';
import { filingIdentity, recoverFiling } from './filing-recovery.js';
import { filingAccess } from './roadmap-service.js';

// An ordinary project has no private history to export: its data all lives in the project folder.
const ORDINARY_BACKUP =
  'Expected an enrolled workspace at its original folder name. An ordinary project keeps its data in its own folder: ' +
  'stop Compose and copy the whole project folder, hidden files included ' +
  '(docs/install.md in the folder that `compose --version` prints as root, "Back up before you upgrade" and "Restore a backup")';

export function durability(root, action = 'status', path) {
  root = realpathSync(root);
  if (action === 'recover') {
    if (path) throw Error('Unexpected directory argument');
    const { pending } = journal(root);
    // Ordinary portfolios can also file proposals. Pin the observed intent
    // before acquiring the writer lock, as the desktop recovery does.
    if (pending?.operation === 'file-proposal') return recoverFiling(root, filingIdentity(pending));
  }
  if (action === 'restore' || action === 'backup') {
    if (!existsSync(join(root, '.compose', 'roadmap-portfolio.json'))) throw Error(ORDINARY_BACKUP);
    return withPrivateHistory(root, action, (transfer) => administer(root, action, path, transfer));
  }
  return administer(root, action, path);
}
function administer(root, action, path, transfer) {
  const catalog = readPortfolio(root);
  const enrollment = catalog?.config.enrollment;
  if (!enrollment || !/^[a-f0-9]{64}$/.test(enrollment.digest) || deriveId({ root }).id !== enrollment.workspace)
    throw Error('Expected an enrolled workspace at its original folder name');
  if (action === 'status') {
    const log = journal(root);
    const managed = keptInGit(root);
    const git = log.pending ? null : roadmapGit(root, log);
    return {
      workspace: enrollment.workspace,
      managed,
      ...(!managed && { turnOn: gitSetup }),
      launchHold: restoreHold(root),
      head: git?.base,
      receipts: log.events.length,
      pending: !!log.pending,
      workEvents: workJournal(root).read().length,
      privateEvidence: existsSync(join(root, '.compose/roadmaps', enrollment.digest, 'evidence.json')),
    };
  }
  if (!['backup', 'restore', 'recover', 'export'].includes(action))
    throw Error('Expected status, backup, restore, recover or export');
  if (!['backup', 'restore'].includes(action) && path) throw Error('Unexpected directory argument');
  return locked(root, (log) => {
    if (readPortfolio(root)?.config.enrollment?.digest !== enrollment.digest) throw Error('Enrollment changed');
    if (action === 'recover') {
      const settled = settleEnrollment(root, log, readPortfolio(root));
      const last = settled.events.at(-1);
      if (last?.operation === 'file-proposal' && keptInGit(root)) {
        // A crash after receipt promotion can leave just the Git checkpoint.
        // Checking an already clean repository must stay read-only.
        try { return { receipts: settled.events.length, head: roadmapGit(root, settled)?.base }; }
        catch { filingAccess(root, last, readPortfolio(root)); }
      }
      const git = roadmapGit(root, settled, settled.events.at(-1)?.request);
      return { receipts: settled.events.length, head: git?.base };
    }
    if (log.pending) throw Error('Settle the pending roadmap change first');
    roadmapGit(root, log);
    if (action === 'export') return exportHistory(root, enrollment);
    return workJournal(root).locked(() => transfer(enrollment, log, path));
  });
}
