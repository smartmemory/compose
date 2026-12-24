/**
 * design-successor.js — Which changed decisions a new answer takes the place of (COMP-V2-GAPS-WAVE-3, A05-N13).
 *
 * A changed decision stores `askedAgainAt`, the place of the message that asked for its question again, and, once the new
 * answer is there, `replacedBy`, the place of that answer in the design's list of decisions. The list only grows, so a place
 * stays right. A decision changed before these fields existed has neither, and nothing is made up for it.
 */
import { parseDecisionBlocks } from '../lib/decision-blocks.js';

const plain = (question) => String(question ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

const asksForDecision = (message) => message?.role === 'assistant' && typeof message.content === 'string'
  && parseDecisionBlocks(message.content).parts.some((part) => part.type === 'decision');

/** The question that was asked first after the change, with nothing else said by the person in between. */
function isTheReask(messages, askedAgainAt, answered) {
  if (!Number.isInteger(answered) || answered <= askedAgainAt) return false;
  return asksForDecision(messages[answered])
    && !messages.slice(askedAgainAt + 1, answered).some((message) => message.role === 'human' || asksForDecision(message));
}

/**
 * @param {{messages: object[], decisions: object[]}} session — before the answer is added
 * @param {string} question — the question that is answered
 * @param {number|null} answered — place of the message that asked it, null when unknown
 * @returns {object[]} the changed decisions this answer follows, none when it is not known
 */
export function replacedByAnswer(session, question, answered) {
  const waiting = session.decisions.filter((d) => d.superseded && !Number.isInteger(d.replacedBy) && Number.isInteger(d.askedAgainAt));
  // 'pending' is what the route stores when no question was found, so two of them are not the same question.
  const same = question === 'pending' ? [] : waiting.filter((d) => plain(d.question) === plain(question));
  if (same.length > 0) return same;
  // Asked again in other words. With two open changes, or a question that is decided already, nobody can tell which one is meant.
  if (waiting.length !== 1 || session.decisions.some((d) => !d.superseded && plain(d.question) === plain(question))) return [];
  return isTheReask(session.messages, waiting[0].askedAgainAt, answered) ? waiting : [];
}
