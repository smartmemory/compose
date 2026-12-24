/**
 * build-start-claim.js: one start per feature, whoever asks.
 *
 * A start takes its claim before it does anything else and keeps it until the run ends, however it ends. The claim is a file
 * in the project, so two servers and a command line see the same one. Every kind of run (feature, bug fix, plan, GSD) takes the
 * same claim for the same code. A claim whose program is gone is taken over: a killed build never locks its feature.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireDirLockSync } from './dir-lock.js';
import { driverState, stampDriver } from './build-stop.js';

const FOLDER = 'build-claims';
/** Asked for by "Build all": one sweep per project. Not a valid feature code, so it cannot meet one. */
export const SWEEP = '@all';
const BEAT_MS = 5000;
/** Only for a claim whose program cannot be proven by its start moment. */
const SILENT_MS = 120000;

const KINDS = { feature: 'A build', bug: 'A bug fix', plan: 'A plan run', gsd: 'A GSD run', all: '"Build all"' };

// 1. The refusal

/** The words "already running" are read by the start route, which answers 409. */
export class BuildStartRefused extends Error {
  constructor(code, holder) {
    super(code === SWEEP
      ? '"Build all" is already running for this project. Wait until it ends, or stop the build it is working on.'
      : `${KINDS[holder?.kind] ?? 'A build'} is already running for ${code}. Nothing new was started. `
        + 'If you just stopped it, wait a moment and try again.');
    this.name = 'BuildStartRefused';
    this.code = 'BUILD_ALREADY_CLAIMED';
    this.holder = holder ? { kind: holder.kind, startedAt: holder.startedAt, request: holder.request ?? null } : null;
  }
}

// 2. Read and judge

function readClaim(file) {
  let text;
  try { text = readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try { return JSON.parse(text); } catch {
    console.warn('[build] WARNING: a start claim could not be read. It is treated as left over by a program that ended.');
    return null;
  }
}

function stillHeld(claim, file) {
  if (!claim) return false;
  const state = driverState(claim);
  if (state === 'own') return true;
  if (state === 'gone') return false;
  return Date.now() - statSync(file).mtimeMs < SILENT_MS;
}

// 3. Take and give back

/**
 * Take the claim or throw BuildStartRefused. Returns the function that gives it back.
 * `request` = the receipt of the start (build-start-receipts.js), so that a refused second one can name the first.
 * Judging and writing happen under one short lock, so two takers of a left-over claim cannot both win.
 */
export function claimBuildStart(cwd, code, kind, request) {
  const folder = join(cwd, '.compose', 'data', FOLDER);
  const file = join(folder, `${encodeURIComponent(code)}.json`);
  mkdirSync(folder, { recursive: true });
  // The folder ignores itself: a claim must never make the project look changed (GSD starts only on a clean one) or be shipped.
  writeFileSync(join(folder, '.gitignore'), '*\n');
  const claim = { featureCode: code, kind, ...(request && { request }), token: randomUUID(), startedAt: new Date().toISOString() };
  stampDriver(claim);

  const unlock = acquireDirLockSync(join(folder, 'taking.lock'));
  try {
    const holder = readClaim(file);
    if (stillHeld(holder, file)) throw new BuildStartRefused(code, holder);
    const tmp = `${file}.${claim.token}.tmp`;
    writeFileSync(tmp, JSON.stringify(claim));
    renameSync(tmp, file);
  } finally { unlock(); }

  const beat = setInterval(() => {
    try { utimesSync(file, new Date(), new Date()); } catch { /* given back or taken over: the token check below decides */ }
  }, BEAT_MS);
  beat.unref?.();

  return () => {
    clearInterval(beat);
    try {
      if (readClaim(file)?.token === claim.token) rmSync(file, { force: true });
    } catch (error) {
      console.warn(`[build] WARNING: the start claim of ${code} could not be removed (${error.code ?? error.message}). `
        + 'It is ignored once this program ends.');
    }
  };
}

/** Run `work` while holding the claim. Given back on every way out, a failed start included. */
export async function withBuildClaim(cwd, code, kind, work, request) {
  const release = claimBuildStart(cwd, code, kind, request);
  try { return await work(); } finally { release(); }
}
