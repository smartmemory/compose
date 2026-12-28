/**
 * gate-answer.js: wait for the answer to an approval, wherever it is given.
 *
 * The page and `compose gate resolve` store an answer in the gate record, a terminal takes one from the keyboard. Both are
 * waited for at once and the first answer counts, so no run stands at a key press while its answer is already stored.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import { promptGate, GateInputUnavailableError } from './gate-prompt.js';
import { gateInEngine } from './flow-state.js';

const POLL_MS = 2000;
const never = () => new Promise(() => {});

/** Close Compose's record with the answer the engine holds. The run goes on with that answer even when the list cannot be written. */
export async function closeAsAnswered(writer, gate, { outcome, comment, resolvedBy }) {
  try { await writer.resolveGate(gate.id, outcome, comment, resolvedBy); } catch (error) {
    console.warn(`Warning: the answer is used, but the approval list could not be updated: ${error.message}`);
  }
  return { status: 'resolved', outcome, comment };
}

const SAID = { approve: 'approved it', revise: 'sent it back for changes', kill: 'stopped it' };

/** For the person whose answer came second. */
export const alreadyAnswered = (outcome) => `Another answer to this approval came first and ${SAID[outcome] ?? 'was taken'}. That answer counts, yours was not used.`;

/** Approved outside of this program, and the approved work could not be taken into the project: the run is ended, not gone on with. */
export class ApprovedWithoutWorkError extends Error {
  constructor(why) {
    super('The build has ended: its work was approved on the Stratum page, but it could not be put into the project. Start the build again.');
    this.name = 'ApprovedWithoutWorkError';
    if (why) console.warn(`[build] The approved work was not merged: ${why}`);
  }
}

/**
 * Give the answer to the engine. When somebody was faster (the Stratum page), the first answer is taken over and the run goes
 * on with it: a second answer never ends a run. Any other refusal is thrown.
 * @returns {Promise<{ response: object, outcome: string, rationale: string }>} the answer that counts, and where the run is now
 */
export async function giveAnswer(stratum, gate, { outcome, rationale, gateToken, from, resolvedBy = 'human' }) {
  try {
    return { response: await stratum.gateResolve(gate.flowId, gate.stepId, outcome, rationale, resolvedBy, gateToken), outcome, rationale, resolvedBy };
  } catch (error) {
    const { answer } = gateInEngine(gate);
    if (!answer) throw error;
    if (from !== 'page') console.log(alreadyAnswered(answer.outcome));
    return { response: await stratum.resume(gate.flowId), outcome: answer.outcome, rationale: answer.comment };
  }
}

/** An approval whose time is up is closed in Compose, the engine still takes an answer: it counts too. */
async function lateAnswer({ writer, gateId, signal }) {
  const gate = await writer.getGate(gateId);
  for (;;) {
    const { answer } = gateInEngine(gate);
    if (answer) return { outcome: answer.outcome, rationale: answer.comment, from: 'page' };
    await sleep(POLL_MS, undefined, { signal });
  }
}

/** The stored answer. A read that fails for a moment is tried again: only the deadline of the record or a stop ends the wait. */
async function storedAnswer({ poll, writer, gateId, signal }) {
  for (let warned = false; ; warned = true) {
    try {
      const gate = await poll(writer, gateId, POLL_MS, signal, { direct: true });
      return { outcome: gate.outcome, rationale: gate.comment ?? '', from: 'page' };
    } catch (error) {
      if (signal.aborted || error.code === 'GATE_POLL_TIMEOUT' || error.code === 'GATE_REPLACED') throw error;
      if (!warned) console.warn(`[gate] WARNING the approval could not be read, it is tried again: ${error.message}`);
    }
    await sleep(POLL_MS, undefined, { signal });
  }
}

/**
 * @param {object} dispatch the gate, as promptGate takes it
 * @param {object} options
 * @param {object} options.prompt the options of promptGate
 * @param {object} options.writer the VisionWriter that made the gate
 * @param {string} options.gateId
 * @param {Function} options.poll pollGateResolution (build.js); handed in, because build.js uses this file too
 * @param {AbortSignal} [options.signal] a stop of the run
 * @param {boolean} [options.fromPage] the run was started by the page: with no terminal nobody is asked for a key press
 * @param {() => Promise<boolean>} [options.pageAlive] can a page answer? Then a closed keyboard input does not end the wait
 * @returns {Promise<{ outcome: string, rationale: string, from: 'page'|'terminal' }>}
 */
export async function waitForGateAnswer(dispatch, { prompt = {}, writer, gateId, poll, signal, fromPage = false, pageAlive = async () => false }) {
  if (prompt.nonInteractive) return { ...await promptGate(dispatch, { ...prompt, signal }), from: 'terminal', resolvedBy: 'system' };
  const answered = new AbortController();
  const either = signal ? AbortSignal.any([signal, answered.signal]) : answered.signal;
  const noTerminal = prompt.input === undefined && !process.stdin.isTTY;

  const page = storedAnswer({ poll, writer, gateId, signal: either }).catch((error) => {
    if (error.code !== 'GATE_POLL_TIMEOUT') throw error;
    if (!noTerminal) return lateAnswer({ writer, gateId, signal: either }); // the page can no longer answer, the person at the terminal still can
    if (!fromPage) throw error;
    console.warn(`[gate] ${error.message}`);
    throw Object.assign(new Error('Nobody answered the approval in time, so the run ended. Start it again when you are ready to answer.'),
      { code: error.code });
  });
  const keyboard = noTerminal && fromPage ? never() : promptGate(dispatch, { ...prompt, signal: either })
    .then((answer) => ({ ...answer, from: 'terminal' }))
    .catch(async (error) => {
      if (!(error instanceof GateInputUnavailableError) || !await pageAlive()) throw error;
      console.log('No answer can be typed here. Waiting for the answer on the page.');
      return never();
    });

  try {
    return await Promise.race([page, keyboard]);
  } finally {
    answered.abort(new Error('the approval was answered'));
    page.catch(() => {});
    keyboard.catch(() => {});
  }
}
