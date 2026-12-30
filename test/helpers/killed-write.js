/** Run a piece of code in its own process and kill it in the middle of its first write to one file. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(here, '../..');

/** The names in a folder that belong to a write that did not finish. */
export const unfinishedIn = (folder) => readdirSync(folder).filter((name) => /\.tmp(\.|$)/.test(name));

/**
 * The process runs beside the test, which goes on answering: a server of the test closes a connection it could not look after
 * for five seconds, and the next request of the test then fails.
 * @param {string} file the file whose first write is cut short
 * @param {string} code a module body; `load('lib/x.js')` imports a file of this repository, `args` is what was given
 * @param {{args?: unknown, cwd?: string, kill?: boolean, full?: boolean, env?: object}} [opts] kill: false runs the same code to its end;
 *   full: the write stops half-way because the disk is full, the process goes on and ends as it likes
 */
export async function killedWrite(file, code, { args = null, cwd = dirname(file), kill = true, full = false, env = {} } = {}) {
  const body = `const load = (name) => import(new URL(name, ${JSON.stringify(pathToFileURL(ROOT + '/').href)}).href);
const args = ${JSON.stringify(args)};\n${code}`;
  const run = await new Promise((done) => { execFile(process.execPath, [...(kill ? ['--import', pathToFileURL(resolve(here, 'killed-write-hook.mjs')).href] : []),
    '--input-type=module', '-e', body], {
    cwd, encoding: 'utf8', timeout: 60_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test', ...env, KILL_WRITE_AT: file, ...(full && { WRITE_ERROR: 'ENOSPC' }) },
  }, (error, stdout, stderr) => done({ error, signal: error?.signal ?? null, status: error ? error.code ?? null : 0, stdout, stderr })).stdin.end(); });
  if (full) return run;
  if (kill) assert.equal(run.signal, 'SIGKILL', `the write of ${file} was never reached: ${run.stdout}${run.stderr}`);
  else assert.equal(run.status, 0, run.stderr);
  return run;
}
