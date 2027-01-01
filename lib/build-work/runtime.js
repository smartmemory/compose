/** Translate the project identity into one private execution root, from preview to retained output. */
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { selectBuildWork } from '../build-identity.js';
import { committable, uncommittedFiles } from '../build-changes.js';
import { stampFeatureLineage } from '../lineage.js';
import { maskSecrets } from '../mask-secrets.js';
import { resolveRoadmapPath } from '../project-paths.js';
import { createWork, resumeWork } from './checkout.js';
import { credentialsIn, engineLogins } from '../command-environment.js';
import { requireProtection } from './commands.js';
import { checkpoint, contains, listWork } from './record.js';
import { reasonOf } from './held.js';
import { cleanupWork, reclaimWork } from './recovery.js';
import { filesBetween, head } from './git.js';
import { lentFiles, regularPath } from './inputs.js';
import { pendingFiles } from './seal.js';
import { dropModules, prepareModules } from './modules.js';

const documents = ['brief.md', 'description.md', 'design.md', 'requirements.md', 'spec.md', 'prd.md', 'architecture.md', 'plan.md', 'blueprint.md'];

export function workForRun(project, flowId) {
  if (!flowId) return null;
  const found = listWork(project).filter(work => work.flowId === flowId && work.phase !== 'removed');
  if (found.length > 1) throw new Error('More than one build folder matches this run. Inspect the saved work.');
  return found[0] ?? null;
}

// A private copy is bound to the actual claim, never an inferred match on the feature name.
export async function openBuildWork({ project, target, code, mode, buildId, flowId, planFolder, featureDir, contextDir, signal, fresh }) {
  requireProtection();
  const planned = planFolder && listWork(project).find(work => work.cwd === planFolder && work.code === code && work.mode === mode &&
    !work.delivery && !['creating', 'setup', 'setup-failed', 'removing', 'removed'].includes(work.phase));
  const previous = planned || (fresh ? null : workForRun(project, flowId) ?? (buildId && listWork(project).find(work =>
    work.code === code && work.mode === mode && work.buildId === buildId && !work.delivery && work.phase !== 'removed')));
  const args = { project, target, code, mode, signal, buildId };
  const item = join('docs', mode === 'bug' ? 'bugs' : 'features', code);
  const inputs = documents.map(file => join(featureDir, file)).filter(file => existsSync(file));
  const resumed = planned || !previous?.flowId ? undefined : flowId; // a copy without a run stopped before it was told its run
  const work = previous ? resumeWork({ ...args, id: previous.id, flowId: resumed }) : await createWork({ ...args, inputs, item });
  if (previous) await prepareModules(work, signal); // a kept copy gave them back
  selectBuildWork(work);
  const privateItem = toWorkPath(work, featureDir, item);
  const privateContext = toWorkPath(work, contextDir, 'docs/context');
  const drafts = work.drafts ?? committable(uncommittedFiles(target) ?? [])
    .filter(path => !/^(?:\.compose|\.stratum)\//.test(path));
  const roadmap = toWorkPath(work, resolveRoadmapPath(project), 'ROADMAP.md');
  checkpoint(work, 'working', { drafts, featureDir: privateItem, contextDir: privateContext, roadmap, buildId });
  console.log('Build ' + code + ' uses committed code from ' + work.targetBranch.slice(11) + ' at ' + work.base.slice(0, 10) +
    '. Your staged, unstaged and new files stay in the project.' + (drafts.length ? ' ' + drafts.length + ' drafts: ' + drafts.slice(0, 5).join(', ') : ''));
  const held = credentialsIn(process.env, engineLogins(process.env)).filter(name => !name.endsWith('COMPOSE_API_TOKEN'));
  if (held.length) console.log('The agents and commands of this build do not get ' + held.length + ' credentials of your environment: ' +
    held.slice(0, 8).join(', ') + (held.length > 8 ? ' and others' : '') + '. If a test needs one, name it in COMPOSE_BUILD_KEEP_ENV and start again.');
  console.log('Build folder: ' + work.cwd + '. Servers may still show the original code. Ports and databases may be shared.');
  return work;
}

function toWorkPath(work, path, fallback) {
  const source = existsSync(path) ? realpathSync(path) : resolve(path);
  if (contains(work.target, source)) return join(work.root, relative(work.target, source));
  return join(work.cwd, fallback);
}

export function bindWork(work, flowId, buildId) {
  checkpoint(work, 'running', { flowId, buildId });
}

/** What this build made. A document that the person lent and nobody changed is not part of it. */
export function privateChanges(work, pending = pendingFiles(work.root), commit = head(work.root)) {
  const { staged, unstaged } = pending;
  const committed = filesBetween(work.root, work.start ?? work.base, commit);
  const lent = new Set(lentFiles(work));
  return [...new Set([...staged, ...unstaged, ...committed])].filter(file => !lent.has(file));
}

// Only annotate documents created or changed in this copy, independent of agent tool reports. Never what a link of an agent leads to.
export function prepareDocuments(work) {
  const real = privateChanges(work).filter(file => {
    try { return lstatSync(regularPath(work.root, file), { throwIfNoEntry: false })?.isFile(); } catch { return false; }
  });
  const allowed = new Set(real.map(file => resolve(work.root, file)));
  if (allowed.size) stampFeatureLineage(work.featureDir, allowed);
}

export function describeWork(work) {
  return { id: work.id, base: work.base, branch: work.targetBranch.slice(11), phase: work.phase,
    ...(work.delivery ? { commit: work.delivery.commit } : { path: work.cwd }),
    ...(work.reason && { reason: work.reason }) };
}

// A cleanup failure must not disguise a proven merge as a failed build.
export async function finishWork(work, { status, suspended, reason }) {
  if (!work || work.phase === 'removed') return;
  try {
    if (work.delivery) await cleanupWork(work);
    else if (work.seal && !work.seal.files.length && work.ready) await reclaimWork(work);
    else {
      const note = maskSecrets((work.ready && work.reason) || reason || (suspended ? 'Waiting for a decision.' : 'No verified delivery. Inspect the saved work before retrying.'));
      if (suspended) checkpoint(work, 'paused', { reason: note, status });
      else {
        checkpoint(work, 'retained', { reason: note, status: work.ready ? 'complete' : status });
        await dropModules(work);
      }
      console.warn('Build work kept in ' + work.cwd + '. ' + note);
    }
  } catch (error) {
    const why = reasonOf(error);
    console.warn('Check the retained build ' + work.id + ' in ' + work.root + '. ' + why);
    if (work.phase === 'removed') return;
    try { checkpoint(work, work.phase, { reason: why }); } catch (problem) { // the disk may be full: the receipt says what it said before
      console.warn('[build] WARNING: that reason could not be saved. ' + reasonOf(problem));
    }
  }
}
