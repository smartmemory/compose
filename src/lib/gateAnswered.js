import { gateClosure } from '../../lib/gate-state.js';

/** The words for a second answer to one approval, on every surface: the first answer counts, this one was not used. */
const WORD = { approve: 'approved', approved: 'approved', revise: 'sent back', revised: 'sent back', kill: 'killed', killed: 'killed' };

export function answeredFirstLine(res) {
  if (res?.status === 'expired') return 'This approval is closed, nobody waits for it any more. Your answer was not used.';
  const closure = gateClosure({ ...res, outcome: res?.gateOutcome });
  if (closure) return closure + '. Your answer was not used.';
  const how = WORD[res?.gateOutcome];
  return `This approval was already answered${how ? ` (${how})` : ''}. That answer counts, yours was not used.`;
}
