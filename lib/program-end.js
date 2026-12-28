/**
 * program-end.js: what this program does with the agents that work for it when it ends.
 *
 * An agent runs in a process group of its own, so it outlives the program that waits for it. Ending the program is no wish to
 * stop the build: its run stays open and goes on after a start. A wish of a person (Stop, --abort, Ctrl+C) takes the other
 * way, runCancelTeardown in build-cancel.js, which closes the run.
 */
import { withDeadline } from './build-cancel.js';

const END_MS = 8000; // longer than the 5 s an agent gets to end politely, shorter than the wait in server/supervisor.js

let server = false;
let ending = null;
const running = new Set();

/** Said once by the Compose server: its builds share its life, so a signal to it is no wish about any of them. */
export function buildsShareTheServer() { server = true; }
export const inServer = () => server;

/** Nothing more comes of an agent once the program ends: no step may count as failed or done because of it. */
export const programEnds = () => ending !== null;
export const neverAnswered = () => new Promise(() => {});

/** End every agent that works for this program and see it gone, for `ms` at most. The runs stay open. */
export function endAgents(ms = END_MS) {
  ending ??= withDeadline(Promise.allSettled([...running].map(async (end) => end())), ms)
    .then((ends) => ends.filter((one) => one.status === 'rejected').map((one) => one.reason?.message), (error) => [error.message])
    .then((open) => {
      if (open.length > 0) console.warn(`[compose] WARNING: the end of an agent was not seen: ${open.join('; ')}`);
    });
  return ending;
}

// The window was closed, or a program without a teardown of its own is told to go.
const EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
export async function goQuietly(signal) {
  if (signal !== 'SIGHUP' && process.listenerCount(signal) > 1) return; // a build ends itself, see runBuild
  // A closed window takes its output with it. A line written there must not end this program before its agents are gone.
  if (signal === 'SIGHUP') for (const end of [process.stdin, process.stdout, process.stderr]) end.on('error', () => {});
  await endAgents();
  process.exit(EXIT_CODES[signal]);
}

/** Remember how to end an agent (`end` resolves when it is gone). Returns the call that forgets it. */
export function agentAtWork(end) {
  if (running.size === 0 && !server) for (const signal of Object.keys(EXIT_CODES)) process.on(signal, goQuietly);
  running.add(end);
  return () => {
    if (running.delete(end) && running.size === 0) for (const signal of Object.keys(EXIT_CODES)) process.removeListener(signal, goQuietly);
  };
}
