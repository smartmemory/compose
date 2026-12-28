/** Keep approved guided task receipts in the project even if its Git rules ignore them. */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { replaceFile } from '../replace-file.js';
import { validate as validateTaskResult } from '../gsd-blackboard.js';
import { git, paths } from './git.js';
import { regularPath } from './setup.js';

const home = code => join('.compose', 'gsd', code);

// 1. The results of this run

function approvedLanes({ journal }, transaction) {
  const ids = new Set(transaction.acceptedDispatchTokens ?? transaction.orderedDiffs?.map(row => row.dispatchToken));
  const accepted = journal.issuances.filter(entry => ids.has(entry.dispatchToken));
  const keys = new Set(accepted.map(entry => entry.worktreeKey));
  return journal.worktrees.filter(record => keys.has(record.key) && !record.cleanedAt && !record.superseded);
}

function resultAt(cwd, file) {
  const source = regularPath(cwd, file);
  if (!existsSync(source)) return;
  const text = readFileSync(source, 'utf8');
  const result = JSON.parse(text);
  const valid = validateTaskResult(result);
  if (!valid.ok) throw new Error('Check the guided task result in ' + file + '. ' + valid.errors.join(', '));
  return { text, result, source };
}

const twoResults = (id, one, other) => new Error('There are two different results for task ' + id + ': ' + one.source + ' and ' + other.source +
  '. Compose cannot know which one is right. Remove the wrong one and go on with --resume.');

// Only the accepted task may supply its own result. The lane can disappear as soon as this returns.
export function projectTaskResults(ctx, artifacts, transaction) {
  const { work, lastTaskGraph } = ctx;
  if (!work || !lastTaskGraph || !transaction) return;
  const rows = [];
  for (const lane of approvedLanes(artifacts, transaction)) {
    const id = lastTaskGraph.tasks[lane.itemIndex]?.id;
    if (!id || /[/\\]/.test(id) || id === '.' || id === '..') throw new Error('Check the guided task ID before saving its result.');
    const file = join(home(work.code), 'results', id + '.json');
    const fromLane = resultAt(lane.path, file);
    const fromMerge = resultAt(work.cwd, file);
    const value = fromLane ?? fromMerge;
    if (!value) continue;
    const dest = regularPath(work.project, file);
    const previous = resultAt(work.project, file);
    const other = [previous, fromMerge].find(row => row && JSON.stringify(row.result) !== JSON.stringify(value.result));
    if (other) throw twoResults(id, value, other);
    rows.push({ file, value, dest, previous, fromMerge });
  }
  saveResults(work, rows);
}

// A run that died after the merge of a task and before its answer was noted left the result only in the copy. Bring it to the
// project before the next run asks which tasks are done, or the agent does that task again.
export function recoverTaskResults(work, tasks) {
  const rows = [];
  for (const { id } of tasks) {
    if (/[/\\]/.test(id) || id === '.' || id === '..') throw new Error('Check the guided task ID before saving its result.');
    const file = join(home(work.code), 'results', id + '.json');
    const fromMerge = resultAt(work.cwd, file);
    if (!fromMerge || paths(work.cwd, 'ls-tree', '-z', 'HEAD', '--', file).length) continue; // an older one, committed with the project
    const previous = resultAt(work.project, file);
    if (previous && JSON.stringify(previous.result) !== JSON.stringify(fromMerge.result)) throw twoResults(id, fromMerge, previous);
    rows.push({ file, value: fromMerge, dest: regularPath(work.project, file), previous, fromMerge });
  }
  saveResults(work, rows);
}

function saveResults(work, rows) {
  for (const { file, value, dest, previous, fromMerge } of rows) {
    mkdirSync(dirname(dest), { recursive: true });
    if (!previous) replaceFile(dest, value.text, { flush: true, mode: 0o600 });
    if (fromMerge && !paths(work.cwd, 'ls-tree', '-z', 'HEAD', '--', file).length) {
      if (paths(work.cwd, 'diff', '--cached', '--name-only', '-z', '--', file).length) {
        git(work.cwd, ['restore', '--staged', '--', file]);
      }
      if (readFileSync(fromMerge.source, 'utf8') !== fromMerge.text) throw new Error('The task result changed during filing. Check ' + file);
      rmSync(fromMerge.source);
    }
  }
}

// 2. The results of an earlier run

/** What tells a run which tasks are done, as far as it is there. */
function doneRecords(project, code) {
  const results = regularPath(project, join(home(code), 'results'));
  const files = existsSync(results) ? readdirSync(results).filter(name => name.endsWith('.json')).map(name => join('results', name)) : [];
  for (const name of ['blackboard.json', 'pause.json']) if (existsSync(regularPath(project, join(home(code), name)))) files.push(name);
  return files;
}

/** A committed result cannot be put aside without a change to the project. Say so before anybody pays for an agent. */
export function requireNoCommittedResults(project, code) {
  const files = doneRecords(project, code).map(file => join(home(code), file));
  const listed = files.length ? git(project, ['ls-files', '-z', '--', ...files], { allow: [128] }) : null; // 128: not a Git project, refused elsewhere
  if (!listed) return;
  const kept = listed.split('\0').filter(Boolean);
  throw new Error('The results of an earlier guided run of ' + code + ' are committed with the project (' + kept.slice(0, 3).join(', ') +
    (kept.length > 3 ? ' and ' + (kept.length - 3) + ' more' : '') + '), so a new run would take those tasks for done. Take them out of Git with "git rm -r --cached ' +
    home(code) + '", which leaves the files on the disk, commit that and start again.');
}

/** A new run starts without the results of the one before. They stay beside, together with the note that lets that run go on. */
export function setEarlierResultsAside(project, code) {
  const files = doneRecords(project, code);
  if (!files.length) return;
  const place = join(home(code), 'earlier', new Date().toISOString().replace(/[:.]/g, '-'));
  for (const file of files) {
    const dest = regularPath(project, join(place, file));
    mkdirSync(dirname(dest), { recursive: true });
    renameSync(regularPath(project, join(home(code), file)), dest);
  }
  console.log('The task results of the run before are in ' + place + '. This run starts without them.' +
    (files.includes('pause.json') ? ' To go on with that run instead, move them back and use --resume.' : ''));
}
