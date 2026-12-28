/**
 * gate-prompt.js — CLI readline interface for gate resolution.
 *
 * Prompts the user to approve, revise, or kill a gate dispatch,
 * with interactive Q&A: typing a question dispatches it to an agent
 * that reads the artifact and answers.
 */
import { createInterface } from 'node:readline';
import { jevGateDefault, jevGateEnabled } from './gate-jev.js';

// ---------------------------------------------------------------------------
// ANSI helpers
// ---------------------------------------------------------------------------

const ESC = '\x1b[';
const RESET   = `${ESC}0m`;
const BOLD    = `${ESC}1m`;
const DIM     = `${ESC}2m`;
const CYAN    = `${ESC}36m`;
const GREEN   = `${ESC}32m`;
const RED     = `${ESC}31m`;
const YELLOW  = `${ESC}33m`;
const GRAY    = `${ESC}90m`;

const OUTCOME_MAP = {
  a: 'approve',
  approve: 'approve',
  r: 'revise',
  revise: 'revise',
  k: 'kill',
  kill: 'kill',
};

// ---------------------------------------------------------------------------
// COMP-UX-3b: Generate a recommendation sentence and default action from the
// gate's artifact assessment (if present in gateExtras.artifactAssessment).
// ---------------------------------------------------------------------------

/**
 * Build a 1-sentence recommendation from gate metadata.
 * Returns { sentence, defaultOutcome } where defaultOutcome is 'approve' or 'revise'.
 */
function buildRecommendation(gateDispatch, gateExtras, jev = null) {
  const assessment = gateExtras?.artifactAssessment;
  const summary = gateExtras?.summary;

  // If there's an explicit summary from Stratum, use it
  // Avoid false positives: "No critical findings" should NOT trigger revise
  if (summary) {
    const hasIssue = /(?<!\bno\s)(?<!\b0\s)\b(critical|error|fail|missing)\b/i.test(summary);
    // COMP-GATE-JEV-1: a non-null Jev answer picks the default, else the regex.
    // `jev` is { outcome, enabled }; the source is named only when Jev is switched on.
    const defaultOutcome = jev?.outcome ?? (hasIssue ? 'revise' : 'approve');
    const action = defaultOutcome === 'approve' ? 'Ship it?' : 'Revise?';
    const source = jev?.enabled ? ` (default by ${jev.outcome ? 'jev' : 'keyword'})` : '';
    return { sentence: `${summary} ${action}${source}`, defaultOutcome };
  }

  if (!assessment) {
    return { sentence: null, defaultOutcome: null };
  }

  // Missing artifact — never recommend approve
  if (assessment.exists === false) {
    return { sentence: 'Required artifact is missing. Revise?', defaultOutcome: 'revise' };
  }

  const { completeness, wordCount, sections, meetsMinWordCount, findings } = assessment;

  // Count critical findings
  const criticalCount = (findings ?? []).filter(
    f => /critical|error|fatal/i.test(f.severity ?? f.level ?? '')
  ).length;
  const findingCount = (findings ?? []).length;
  const missingCount = sections?.missing?.length ?? 0;

  if (criticalCount > 0) {
    return {
      sentence: `${criticalCount} critical finding${criticalCount > 1 ? 's' : ''}. Revise?`,
      defaultOutcome: 'revise',
    };
  }

  if (!meetsMinWordCount && wordCount !== undefined) {
    return {
      sentence: `Artifact is thin (${wordCount} words). Revise?`,
      defaultOutcome: 'revise',
    };
  }

  if (missingCount > 0) {
    return {
      sentence: `Missing ${missingCount} section${missingCount > 1 ? 's' : ''} (${(sections.missing ?? []).slice(0, 2).join(', ')}). Revise?`,
      defaultOutcome: 'revise',
    };
  }

  if (findingCount > 0) {
    return {
      sentence: `${findingCount} finding${findingCount > 1 ? 's' : ''}, ${Math.round((completeness ?? 1) * 100)}% complete. Ship it?`,
      defaultOutcome: 'approve',
    };
  }

  const pct = completeness !== undefined ? `${Math.round(completeness * 100)}% complete` : null;
  const wc = wordCount !== undefined ? `${wordCount} words` : null;
  const detail = [pct, wc].filter(Boolean).join(', ');
  return {
    sentence: detail ? `${detail}. Ship it?` : 'Ready to proceed? Ship it?',
    defaultOutcome: 'approve',
  };
}

// COMP-PLAN-GATE-LOOP (secondary): default deadline for a gate prompt that is
// reading the real stdin in a non-interactive context. Long enough for a piped
// producer to answer, short enough that a backgrounded/no-input runner fails
// fast instead of blocking forever.
export const GATE_NONINTERACTIVE_TIMEOUT_MS = 120_000;

const GATE_NONINTERACTIVE_HELP =
  'stdin is not a TTY and the Compose server is unreachable, so the gate cannot ' +
  'be answered. Start the :4001 server, run the gate interactively, or pass --all ' +
  'to auto-approve. The flow state is preserved — re-run with --resume.';

export class GateInputUnavailableError extends Error {
  constructor(reason) {
    super(`Gate decision required but ${reason}. ${GATE_NONINTERACTIVE_HELP}`);
    this.name = 'GateInputUnavailableError';
  }
}

/**
 * Read one line from the readline interface.
 *
 * When `armGuard` is set (real stdin, no TTY — see promptGate) the read is
 * bounded: it rejects with GateInputUnavailableError if the input stream ends
 * (EOF, e.g. stdin is /dev/null) or no line arrives within `deadlineMs`, so a
 * non-interactive runner fails fast instead of blocking forever. Piped input
 * still resolves normally; an unguarded read keeps the original behavior.
 *
 * @param {import('node:readline').Interface} rl
 * @param {string} question
 * @param {{ armGuard?: boolean, deadlineMs?: number, signal?: AbortSignal }} [opts]
 * @returns {Promise<string>}
 */
export function ask(rl, question, { armGuard = false, deadlineMs = GATE_NONINTERACTIVE_TIMEOUT_MS, signal } = {}) {
  if (!armGuard && !signal) {
    return new Promise(resolve => rl.question(question, resolve));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const onEnd = () => finish(() => reject(new GateInputUnavailableError('stdin was closed before a decision')));
    const onAbort = () => finish(() => reject(signal.reason));
    const timer = armGuard ? setTimeout(
      () => finish(() => reject(new GateInputUnavailableError(`no input arrived within ${Math.round(deadlineMs / 1000)}s`))),
      deadlineMs,
    ) : null;
    function finish(act) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rl.input.removeListener('end', onEnd);
      signal?.removeEventListener('abort', onAbort);
      act();
    }
    if (armGuard) rl.input.once('end', onEnd);
    if (signal?.aborted) { onAbort(); return; }
    signal?.addEventListener('abort', onAbort, { once: true });
    rl.question(question, answer => finish(() => resolve(answer)));
  });
}

/**
 * Render a boxed gate panel with artifact, phase, and action info.
 * COMP-UX-3b: Shows a recommendation sentence and accepts Enter as default.
 */
function drawGatePanel(out, gateDispatch, { artifact, gateExtras, jev } = {}) {
  const { step_id, on_approve, on_revise, on_kill } = gateDispatch;
  const cols = (out.columns ?? process.stdout.columns) || 80;
  const innerW = Math.max(40, Math.min(cols - 6, 70));

  const pad = (str, w) => {
    const plainLen = str.replace(/\x1b\[[0-9;]*m/g, '').length;
    return plainLen >= w ? str : str + ' '.repeat(w - plainLen);
  };

  const line = (content) => `  \u2502 ${pad(content, innerW)} \u2502`;
  const empty = line('');
  const topLabel = ` Gate: ${step_id} `;
  const topRule = '\u2500'.repeat(Math.max(0, innerW + 2 - topLabel.length - 1));
  const bottomRule = '\u2500'.repeat(innerW + 2);

  // COMP-UX-3b: build recommendation
  const { sentence: recSentence, defaultOutcome } = buildRecommendation(gateDispatch, gateExtras, jev);
  const recColor = defaultOutcome === 'approve' ? GREEN : YELLOW;
  const defaultLabel = defaultOutcome === 'approve' ? 'a' : 'r';

  out.write(`  \u250C\u2500${BOLD}${CYAN}${topLabel}${RESET}${topRule}\u2510\n`);
  out.write(empty + '\n');

  if (artifact) {
    out.write(line(`${DIM}Artifact:${RESET} ${artifact}`) + '\n');
  }

  if (gateExtras) {
    const from = gateExtras.fromPhase ?? '?';
    const to = gateExtras.toPhase ?? '?';
    out.write(line(`${DIM}Phase:${RESET}    ${from} \u2192 ${to}`) + '\n');
  }

  // Recommendation line
  if (recSentence) {
    out.write(empty + '\n');
    out.write(line(`${recColor}${BOLD}${recSentence}${RESET}`) + '\n');
    out.write(line(`${DIM}[Enter] = ${defaultOutcome}   [d] = show details${RESET}`) + '\n');
  }

  out.write(empty + '\n');
  out.write(line(`${GREEN}[a]${RESET} Approve  \u2192  ${on_approve ?? '(complete)'}`) + '\n');
  out.write(line(`${YELLOW}[r]${RESET} Revise   \u2192  ${on_revise ?? '(kill)'}`) + '\n');
  out.write(line(`${RED}[k]${RESET} Kill     \u2192  ${on_kill ?? '(terminate)'}`) + '\n');
  out.write(empty + '\n');
  out.write(line(`${DIM}Type a question to ask the agent.${RESET}`) + '\n');
  out.write(`  \u2514${bottomRule}\u2518\n`);

  return { defaultOutcome, defaultLabel };
}

/**
 * Prompt the user to resolve a gate dispatch.
 *
 * @param {object} gateDispatch - Gate dispatch with step_id, on_approve, on_revise, on_kill
 * @param {object} [options]
 * @param {NodeJS.ReadableStream} [options.input]
 * @param {NodeJS.WritableStream} [options.output]
 * @param {string}   [options.artifact]    - Path to the artifact being reviewed
 * @param {Function} [options.askAgent]    - async (question, artifact) => answer string
 * @param {object}   [options.gateExtras]  - { fromPhase, toPhase } for panel display
 * @returns {Promise<{ outcome: string, rationale: string }>}
 */
export async function promptGate(gateDispatch, { input, output, artifact, askAgent, gateExtras, nonInteractive, timeoutMs, signal, jevOptions } = {}) {
  signal?.throwIfAborted();
  if (nonInteractive) {
    return { outcome: 'approve', rationale: 'auto-approved (--all mode)' };
  }

  // Same synchronous setup as before Jev existed: the readline is created first,
  // so no code path awaits before it exists (a flowing input would lose an answer).
  const rl = createInterface({
    input: input ?? process.stdin,
    output: output ?? process.stdout,
  });
  // A07-X16: while a line is asked, readline takes Ctrl+C for itself and the first press ended nothing. Pass it on to every
  // program of this terminal, as the terminal does when nobody asks.
  rl.on('SIGINT', () => process.kill(0, 'SIGINT'));

  // COMP-GATE-JEV-1: only a Stratum summary is worth asking Jev about. The call
  // is bounded (1.5 s) and never throws; null falls back to the regex. Enablement
  // is decided synchronously: when Jev is off nothing is awaited. When it is on,
  // the input is paused for the wait (the stream buffers typed lines) and resumed
  // right before the first prompt, so no answer is lost.
  let jev = null;
  if (gateExtras?.summary) {
    const enabled = jevGateEnabled(jevOptions?.env, { transport: jevOptions?.transport });
    if (enabled) {
      rl.pause();
      try {
        jev = { outcome: await jevGateDefault(gateExtras.summary, jevOptions), enabled };
      } finally {
        rl.resume();
      }
    } else {
      // Disabled: the call returns synchronously (it may only emit the one no-key warning).
      void jevGateDefault(gateExtras.summary, jevOptions);
      jev = { outcome: null, enabled };
    }
  }

  // COMP-PLAN-GATE-LOOP (secondary): only bound the read when there is no
  // interactive terminal AND we're on the real stdin. A real TTY (a human who
  // may take their time) and an injected `input` (tests, piped/programmatic
  // callers) keep the original block-until-answered behavior.
  const askGuard = {
    armGuard: input === undefined && !process.stdin.isTTY,
    deadlineMs: timeoutMs ?? GATE_NONINTERACTIVE_TIMEOUT_MS,
    signal,
  };

  try {
    const { step_id, on_approve, on_revise, on_kill } = gateDispatch;

    // COMP-UX-3b: drawGatePanel returns recommendation context
    const { defaultOutcome } = drawGatePanel(rl.output, gateDispatch, { artifact, gateExtras, jev });

    // Full assessment detail for 'd' key
    const fullDetail = (() => {
      const assessment = gateExtras?.artifactAssessment;
      if (!assessment) return null;
      const lines = [];
      if (assessment.wordCount !== undefined) lines.push(`Words: ${assessment.wordCount}`);
      if (assessment.completeness !== undefined) lines.push(`Completeness: ${Math.round(assessment.completeness * 100)}%`);
      if (assessment.sections?.missing?.length) lines.push(`Missing sections: ${assessment.sections.missing.join(', ')}`);
      if (!assessment.meetsMinWordCount) lines.push('Below minimum word count');
      const findings = assessment.findings ?? [];
      if (findings.length) {
        lines.push(`Findings (${findings.length}):`);
        for (const f of findings.slice(0, 5)) {
          lines.push(`  - ${f.severity ?? f.level ?? '?'}: ${f.message ?? f.text ?? JSON.stringify(f)}`);
        }
        if (findings.length > 5) lines.push(`  ... and ${findings.length - 5} more`);
      }
      return lines.length ? lines.join('\n') : null;
    })();

    const notes = [];
    let outcome;

    while (!outcome) {
      const raw = await ask(rl, '\n> ', askGuard);
      const trimmed = raw.trim();

      // COMP-UX-3b: Enter alone → use recommended default action (only if recommendation was shown)
      if (!trimmed && defaultOutcome) {
        outcome = defaultOutcome;
        rl.output.write(`  (using recommended: ${defaultOutcome})\n`);
        continue;
      }
      if (!trimmed) continue;  // no recommendation — ignore bare Enter

      const key = trimmed.toLowerCase();

      // COMP-UX-3b: 'd' shows full artifact detail
      if (key === 'd' || key === 'detail' || key === 'details') {
        if (fullDetail) {
          rl.output.write('\n  Artifact detail:\n');
          for (const l of fullDetail.split('\n')) rl.output.write(`  ${l}\n`);
        } else {
          rl.output.write('  (no artifact assessment available)\n');
        }
        continue;
      }

      if (OUTCOME_MAP[key]) {
        outcome = OUTCOME_MAP[key];
      } else if (askAgent) {
        // Dispatch question to agent
        rl.output.write('  Asking agent...\n');
        try {
          const answer = await askAgent(trimmed, artifact);
          rl.output.write(`\n  ${answer}\n`);
        } catch (err) {
          if (signal?.aborted) throw err;
          rl.output.write(`  (agent error: ${err.message})\n`);
        }
        notes.push(trimmed);
      } else {
        // No agent available — just collect as notes
        notes.push(trimmed);
        rl.output.write('  (noted — enter a/r/k when ready to decide)\n');
      }
    }

    // Build rationale
    let rationale;
    if (notes.length > 0) {
      rationale = notes.join('\n');
      const addMore = await ask(rl, '  Additional rationale (or Enter to use notes): ', askGuard);
      if (addMore.trim()) {
        rationale += '\n' + addMore.trim();
      }
    } else if (outcome === 'approve') {
      rationale = 'approved';
    } else {
      while (!rationale) {
        const raw = await ask(rl, 'Rationale: ', askGuard);
        const trimmed = raw.trim();
        if (trimmed) {
          rationale = trimmed;
        } else {
          rl.output.write('Rationale required.\n');
        }
      }
    }

    return { outcome, rationale };
  } finally {
    rl.close();
  }
}
