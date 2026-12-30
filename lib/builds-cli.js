/** `compose builds`: the kept private copies of a project, and what a person can do with one. */
import { actionsOf, discardSaved, integrateSaved } from './build-work/actions.js';
import { listWork, readWork } from './build-work/record.js';
import { recoverWorkspaces, workSummary } from './build-work/recovery.js';
import { mergeTestWords } from './merge-test-words.js';

export const BUILDS_USAGE = [
  'Usage: compose builds [list] [--json]              kept build folders with size and age',
  '       compose builds merge <id> [--approve <commit>]   merge a finished build again, without an agent',
  '       compose builds discard <id> --yes           delete a build folder with its unmerged work',
].join('\n');

// 1. Words

export function sizeWords(bytes) {
  if (bytes === null || bytes === undefined) return 'size unknown';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return (value < 10 && unit ? value.toFixed(1) : Math.round(value)) + ' ' + units[unit];
}

export function ageWords(ms) {
  if (ms === null || ms === undefined) return 'age unknown';
  const steps = [[86400000, 'day'], [3600000, 'hour'], [60000, 'minute']];
  for (const [length, name] of steps) {
    const count = Math.floor(ms / length);
    if (count) return count + ' ' + name + (count === 1 ? '' : 's') + ' old';
  }
  return 'new';
}

function rowWords(row) {
  const next = row.actions.integrate ? [] : ['merge:   compose builds merge ' + row.id];
  if (!row.actions.discard) next.push('discard: compose builds discard ' + row.id + ' --yes');
  return [(row.code ?? 'unreadable') + '  ' + row.id, '  ' + [row.phase, sizeWords(row.bytes), ageWords(row.ageMs)].join(', '),
    '  ' + row.reason, ...(row.writeProtection?.status === 'off' ? ['  Devin worked in it without the protection of the original project.'] : []), ...(row.path ? ['  folder:  ' + row.path] : []), ...next.map(line => '  ' + line)].join('\n');
}

// 2. Commands

async function list(project, { json, say }) {
  await recoverWorkspaces(project);
  const works = new Map(listWork(project).map(work => [work.id, work]));
  const { retained, bytes } = await workSummary(project);
  const rows = retained.map(row => ({ ...row, actions: actionsOf(works.get(row.id)) }));
  if (json) say(JSON.stringify({ retained: rows, bytes }, null, 2));
  else if (!rows.length) say('No kept build folders.');
  else say([...rows.map(rowWords), rows.length + (rows.length === 1 ? ' folder, ' : ' folders, ') + sizeWords(bytes)].join('\n\n'));
  return 0;
}

// The command line acts on what is there now. A page sends what it showed.
const seen = work => ({ phase: work.phase, updatedAt: work.updatedAt });
const flag = (args, name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };

async function merge(project, id, args, say) {
  const { work, repeated, completion } = await integrateSaved({ project, id, expected: seen(readWork(project, id)), approve: flag(args, '--approve') });
  say((repeated ? 'Already merged as ' : 'Merged as ') + work.delivery.commit.slice(0, 10) + ' on ' + work.targetBranch.slice(11) + '.');
  const exception = mergeTestWords(work.delivery.testDecision);
  if (exception) say(exception);
  if (completion?.held) say('The item stays open. ' + completion.reason);
  return 0;
}

async function discard(project, id, args, say, warn) {
  const work = readWork(project, id);
  if (!args.includes('--yes')) {
    warn('This deletes ' + work.root + ' with the unmerged work of ' + work.code + '. It cannot be undone. To do it: compose builds discard ' + id + ' --yes');
    return 1;
  }
  const { repeated } = await discardSaved({ project, id, confirm: id, expected: seen(work) });
  say(repeated ? 'This build was already discarded.' : 'Deleted the build folder of ' + work.code + '. Nothing was merged.');
  return 0;
}

/** @returns {Promise<number>} the exit code */
export async function runBuildsCommand(project, args, { say = console.log, warn = console.error } = {}) {
  const [name = 'list', id] = args[0]?.startsWith('--') ? ['list'] : args;
  try {
    if (name === 'list') return await list(project, { json: args.includes('--json'), say });
    if (['merge', 'discard'].includes(name) && id && !id.startsWith('--')) {
      return name === 'merge' ? await merge(project, id, args, say) : await discard(project, id, args, say, warn);
    }
  } catch (error) {
    warn(error.code === 'ENOENT' ? 'There is no build with the id ' + id + ' in this project. See: compose builds' : error.message);
    if (name === 'merge' && error.work?.hold?.withoutTests && error.message === error.work.hold.reason) {
      warn('To approve this revision without tests: compose builds merge ' + id + ' --approve ' + error.work.hold.commit);
    }
    return 1;
  }
  warn(BUILDS_USAGE);
  return 1;
}
