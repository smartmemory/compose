/**
 * design-choice.js: which question a chosen card answers, and how a conversation reads for the agent (A05-N12).
 *
 * An agent's message can ask more than one question, and the cards of each are often called A, B, C. The page names the
 * question by its place among the message's questions (`questionIndex`).
 */
import { decisionBlocks } from '../lib/decision-blocks.js';

const AGAIN = 'Nothing was saved. Load the page again and choose a card once more.';
const wrong = (text) => Object.assign(new Error(`${text} ${AGAIN}`), { code: 'CHOICE_UNCLEAR' });

/** The questions a message asks; none for a person's message. */
export const questionsOf = (message) => (message?.role === 'assistant' && typeof message.content === 'string' ? decisionBlocks(message.content) : []);

/**
 * @param {object[]} messages: the conversation as it is saved
 * @param {{cardId: string, messageIndex?: number, questionIndex?: number}} choice: without `messageIndex` the last message that asks is meant
 * @returns {{question: string, card: object, answered: number|null, several: boolean}} `answered`: place of the message that asked
 */
export function chosen(messages, { cardId, messageIndex, questionIndex }) {
  const named = Number.isInteger(messageIndex) && messageIndex >= 0 && messageIndex < messages.length;
  const at = named ? messageIndex : messages.findLastIndex((message) => questionsOf(message).length > 0);
  const questions = questionsOf(messages[at]);
  if (questions.length === 0) return { question: 'pending', card: { id: cardId }, answered: null, several: false };

  const cardIn = (block) => (Array.isArray(block?.options) ? block.options.find((option) => option?.id === cardId) : undefined);
  let block = questions[0];
  if (Number.isInteger(questionIndex)) {
    block = questions[questionIndex];
    if (!block) throw wrong('The question this card belongs to was not found.');
  } else if (questions.length > 1) {
    const having = questions.filter(cardIn);
    if (having.length !== 1) throw wrong('The agent asked more than one question here, and it is not clear which one you answered.');
    [block] = having;
  }
  return { question: block?.question || 'pending', card: cardIn(block) ?? { id: cardId }, answered: at, several: questions.length > 1 };
}

/** One message in a prompt. A choice names its question when the agent asked several at once. */
function spoken(message) {
  if (message.role === 'human' && message.type === 'text') return `Human: ${message.content}`;
  if (message.role === 'human' && message.type === 'card_select') {
    const { cardId, comment, question } = message.content ?? {};
    return `Human: [Selected option "${cardId}"${question ? ` for the question "${question}"` : ''}${comment ? ` — ${comment}` : ''}]`;
  }
  if (message.role === 'assistant') return `Assistant: ${message.content}`;
  return `${message.role}: ${JSON.stringify(message.content)}`;
}

/** The conversation as the agent reads it. */
export const conversationText = (messages) => messages.map(spoken).join('\n\n');
