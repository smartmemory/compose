/**
 * A test slot for a build. Where the person named a command in ~/.compose/settings/test-slot.json, Compose starts it outside the
 * limits of the build and lets tests run only while that command holds a slot. Everything else than a held slot is a hold: no test
 * runs, nothing is merged, the work is kept. Contract: docs/private-builds.md, "Test slots".
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { credentialsIn, withoutServerKey } from '../command-environment.js';
import { maskSecrets } from '../mask-secrets.js';
import { settingFile, settingsFolder, testSlotSetting } from '../test-slot-setting.js';
import { gitEnvironment } from './git.js';
import { WorkHeld } from './held.js';
import { checkpoint } from './record.js';

const SAY_AFTER_MS = 1000; // a slot that is free at once is not worth a word
const SAY_AGAIN_MS = 60_000;
const ANSWER_MS = 5000;
const LEAVE_MS = 5000;
const LAST_WORDS_MS = 500;
const OF_THE_SHELL = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', '__CF_USER_TEXT_ENCODING']);

const KEPT = ' No test ran, nothing was merged and the work is kept. ';
const hold = (message, cause) => new WorkHeld(message, { hold: { kind: 'checks', slot: true }, cause });
const pause = ms => new Promise(done => setTimeout(done, ms).unref());

// 1. The command and the program it starts

/** Has this program ended? Asked of the system, because the news of an end waits while Compose runs a command. */
function hasEnded(pid) {
  if (process.platform !== 'linux') return /^(Z|$)/.test(spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout?.trim() ?? '');
  try { return /^[ZX]/.test(readFileSync('/proc/' + pid + '/stat', 'utf8').split(') ').at(-1)); } catch { return true; }
}

/**
 * Starts the command. `gone` is true from the end of its process on: the slot is lost then, also when a program it started still
 * lives and keeps the pipes open. `ended` never rejects and comes when those have closed too. `said` is the last line of the command.
 */
function start(command) {
  const mark = 'compose-test-slot-' + randomUUID();
  const env = withoutServerKey(process.env);
  const keeper = fileURLToPath(new URL('./test-slot-keeper.js', import.meta.url));
  const child = spawn(command[0], [...command.slice(1), process.execPath, keeper, mark], { cwd: settingsFolder(), env, detached: true, stdio: 'pipe' });
  let errors = '', failure = null, over = false, left = false;
  const waiting = new Set();
  child.stderr.on('data', data => { errors = (errors + data).slice(-4000); });
  child.stdin.on('error', () => {}); // it has ended, and `ended` says so
  const ended = new Promise(done => { child.once('error', error => { failure = error; done(); }); child.once('close', done); })
    .then(() => { over = true; });
  const exited = new Promise(done => { child.once('error', done); child.once('exit', done); }).then(() => { left = true; });
  createInterface({ input: child.stdout }).on('line', line => {
    if (!line.startsWith(mark + ' ')) return;
    const message = JSON.parse(line.slice(mark.length));
    for (const take of waiting) take(message);
  });
  const hash = value => createHash('sha256').update(mark + value).digest('hex');
  return {
    ended,
    /** The process has ended, and what it said last has been read. */
    exited: exited.then(() => Promise.race([ended, pause(LAST_WORDS_MS)])),
    get over() { return over; },
    get gone() { return left || hasEnded(child.pid); },
    get failure() { return failure; },
    get said() { return maskSecrets(errors.trim().split('\n').at(-1)).slice(0, 300); },
    ask(message) { child.stdin.write(JSON.stringify(message) + '\n'); },
    known: Object.fromEntries(Object.entries(env).map(([name, value]) => [name, hash(value)])),
    /** The first message with this field. */
    message: field => new Promise(done => {
      const take = message => { if (field in message) { waiting.delete(take); done(message[field]); } };
      waiting.add(take);
    }),
    leave() { child.stdin.end(); },
    signal(name) { try { process.kill(-child.pid, name); } catch { /* it has ended */ } },
  };
}

/** Closing its input ends the keeper, and with it the command gives the slot back. One that still waits is told to stop. */
async function giveBack(run, { waits = false } = {}) {
  run.leave();
  if (waits) run.signal('SIGTERM');
  for (const name of ['SIGTERM', 'SIGKILL']) {
    await Promise.race([run.ended, pause(LEAVE_MS)]);
    if (run.over) return;
    console.warn('[build] WARNING: the command for a test slot did not end and gets ' + name + '.');
    run.signal(name);
  }
  await Promise.race([run.ended, pause(LEAVE_MS)]);
}

// 2. Wait for a slot

const time = date => date.toTimeString().slice(0, 5);
const minutes = ms => { const count = Math.floor(ms / 60_000); return count + (count === 1 ? ' minute' : ' minutes'); };

const waits = new Map(); // work id → its open waits, the oldest first: parallel tasks of one build may wait at the same time

/** The receipt names the oldest wait that is open here, or none. So it also drops one that a killed program left behind. */
function showWait(work) {
  if (!work) return;
  const oldest = [...waits.get(work.id) ?? []].find(wait => wait.shown);
  if (work.testSlot?.waitingSince === oldest?.since.toISOString()) return;
  try { checkpoint(work, work.phase, { testSlot: oldest ? { waitingSince: oldest.since.toISOString() } : null }); }
  catch (error) { console.warn('[build] WARNING: the page cannot show the wait for a test slot: ' + error.message); }
}

/** Says on the command line and in the receipt that this build waits. Returns what takes it back. */
function announce(work, say, wait) {
  const { since } = wait;
  let again;
  const first = setTimeout(() => {
    wait.shown = true;
    say('Waiting for a test slot since ' + time(since) + '. No test runs until this computer has one free.');
    showWait(work);
    again = setInterval(() => say('Still waiting for a test slot, ' + minutes(Date.now() - since) + ' so far.'), SAY_AGAIN_MS);
  }, SAY_AFTER_MS);
  return got => {
    clearTimeout(first);
    clearInterval(again);
    showWait(work);
    if (wait.shown && got) say('Got a test slot after ' + Math.round((Date.now() - since) / 1000) + ' seconds.');
  };
}

/** Can a page end this wait? Only in the program that waits. */
export const waitsHere = id => waits.has(id);
/** The person ends the wait. The work is kept. False when nothing waits here. */
export function stopWaiting(id) {
  for (const { person } of waits.get(id) ?? []) person.abort(hold('You stopped the wait for a test slot.' + KEPT + 'Try again when a slot is free.'));
  return waits.has(id);
}

function settingFor(project) {
  try { return testSlotSetting(project); } catch (error) {
    throw hold('The setting for test slots in ' + settingFile() + ' cannot be used: ' + error.message + '.' + KEPT + 'Correct the file and try again.', error);
  }
}

function whyNone(run, command) {
  const missing = run.failure ? ' could not be started (' + (run.failure.code ?? run.failure.message) + ').' : ' ended before a test could start.';
  return hold('The command for a test slot, “' + command[0] + '”,' + missing + (run.said && ' It said: ' + run.said + '.') + KEPT + 'Correct the cause and try again.', run.failure);
}

/** Resolves with the variables of the slot. Rejects when it is stopped, takes too long or cannot get one. */
async function waitFor(run, { command, waitMinutes }, signals) {
  const stop = AbortSignal.any(signals.filter(Boolean));
  stop.throwIfAborted();
  let timer, stopped;
  const answer = run.message('env');
  run.ask({ known: run.known });
  try {
    return await Promise.race([answer,
      run.exited.then(() => { throw whyNone(run, command); }),
      new Promise((_, reject) => { stop.addEventListener('abort', stopped = () => reject(stop.reason), { once: true }); }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(hold('No test slot was free within ' + waitMinutes + (waitMinutes === 1 ? ' minute.' : ' minutes.') +
        KEPT + 'Try again when fewer tests run on this computer.')), waitMinutes * 60_000); }),
    ]);
  } finally {
    clearTimeout(timer);
    stop.removeEventListener('abort', stopped);
  }
}

// 3. A held slot

const lost = () => hold('The test slot was lost while the tests ran, so their result does not count. Nothing was merged and the work is kept. Try again.');
let asked = 0;
async function stillHeld(run) {
  if (run.gone) return false;
  const number = ++asked;
  const answer = run.message('answer');
  run.ask({ ask: number });
  return await Promise.race([answer, run.exited, pause(ANSWER_MS)]) === number && !run.gone;
}

function variables(env) {
  const slot = Object.fromEntries(Object.entries(env).filter(([name]) => !OF_THE_SHELL.has(name)));
  const secret = credentialsIn(slot);
  if (secret.length) console.warn('[build] WARNING: ' + secret.join(', ') + ' of the test slot looks like a credential, so an agent may not get it. The check before a merge does.');
  return slot;
}

async function take({ work, project, signal, say, beforeWait }) {
  const setting = settingFor(project);
  if (!setting) return null;
  beforeWait?.();
  signal?.throwIfAborted();
  showWait(work);
  const wait = { since: new Date(), shown: false, person: new AbortController() };
  const run = start(setting.command);
  const atExit = () => run.signal('SIGTERM');
  process.once('exit', atExit);
  const over = announce(work, say, wait);
  if (work) waits.set(work.id, new Set([...waits.get(work.id) ?? [], wait]));
  let env;
  try { env = await waitFor(run, setting, [signal, wait.person.signal]); } catch (error) {
    await giveBack(run, { waits: true });
    process.removeListener('exit', atExit);
    throw error;
  } finally {
    if (work && waits.get(work.id).delete(wait) && !waits.get(work.id).size) waits.delete(work.id);
    over(Boolean(env));
  }
  return { env: variables(env), held: () => stillHeld(run),
    require() { if (run.gone) throw lost(); },
    async close() { await giveBack(run); process.removeListener('exit', atExit); } };
}

/** Options of a command that runs in this slot. The person named the command of the slot, so what it sets is kept also when it looks like a credential. */
export const withSlot = (slot, env = gitEnvironment()) => (slot ? { env: { ...env, ...slot }, keep: exactly(slot) } : {});
export const exactly = slot => Object.keys(slot).map(name => new RegExp('^' + name.replace(/\W/g, '\\$&') + '$'));

/**
 * Runs `run(variables)` while this build holds a slot, or `run(null)` where no command is named. A result that came after the slot
 * was lost counts for nothing. `run` calls its second argument before each further command: it throws when the slot is lost.
 * `beforeWait` saves what must outlast the wait. It is called only where a command is named.
 * @param {{ work?: object, project: string, signal?: AbortSignal, say?: (text: string) => void, beforeWait?: () => void }} options
 */
export async function withTestSlot({ say = console.log, ...options }, run) {
  const slot = await take({ say, ...options });
  if (!slot) return run(null, () => {});
  try {
    const result = await run(slot.env, slot.require);
    if (await slot.held()) return result;
    throw lost();
  } finally { await slot.close(); }
}
