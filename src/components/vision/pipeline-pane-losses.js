/**
 * pipeline-pane-losses.js: what a text in the YAML pane says that the Flow editor cannot keep
 * (COMP-V2-ACCEPTANCE-FIXES-1 A05-N9). The editor turns the text into its own model and forgets the text, so a
 * part that does not fit the model has to be refused here, while the text is still there. No React, no store.
 */
import YAML from 'yaml';
import { modelToYamlObject, specToModel } from '../../lib/pipeline-model.js';
import { comparable, firstDifference, placeInWords } from '../../../lib/pipeline-spec-diff.js';

const RESERVED_CONTRACT = 'TaskGraph';
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** What to write instead, by the field that does not fit. */
const HINTS = {
  after: 'Write a list of step names there.',
  depends_on: 'Write a list of step names there.',
  ensure: 'Write a list of checks there.',
  inputs: 'Write names with their values there.',
  intent: 'In this format the instruction of a step is called "do".',
  contracts: 'Write names with their fields there.',
};

/** Whether the text holds a comment. A "#" inside a value is not one: the lexer marks where a value starts. */
function hasComment(text) {
  return [...new YAML.Lexer().lex(text)].some((token) => token.startsWith('#'));
}

/** The text without its comments, for a proposal of the chat: its comments are not something the person wrote. */
export function withoutComments(text) {
  try {
    return hasComment(text) ? YAML.stringify(YAML.parse(text)) : text;
  } catch {
    return text; // the pane says what is wrong with it
  }
}

const refused = (what, next) => `Not taken over yet, your text is still here. ${what} ${next}`;

/** Why the editor cannot take this text, in words, or null. `parsed` is the text as data. */
export function paneLoss(text, parsed) {
  if (!isMap(parsed)) return refused('A workflow starts with names such as "version" and "flows".', 'Undo the last change, or paste a whole workflow here.');
  if (hasComment(text)) {
    return refused('A comment (a line or a line end after #) cannot be saved from here.',
      'Take it out here. Comments that are in the file already stay there. To add one, use a text editor.');
  }
  if (isMap(parsed.contracts) && RESERVED_CONTRACT in parsed.contracts) {
    return refused(`The contract name "${RESERVED_CONTRACT}" is taken by a built-in contract.`, 'Give yours another name.');
  }
  // As it travels to the server: a value such as .inf does not arrive.
  const sent = JSON.parse(JSON.stringify(parsed));
  let keys = firstDifference(parsed, sent);
  if (!keys) {
    const wanted = comparable(parsed);
    try {
      keys = firstDifference(wanted, comparable(modelToYamlObject(specToModel(sent))));
    } catch (err) {
      console.warn('Flow editor: the text in the YAML pane does not make a workflow', err);
      return refused('One of the steps is empty or is not a list of fields.', 'Give every step at least a name (id) and what it does, or take the empty one out.');
    }
  }
  if (!keys) return null;
  if (parsed.version !== 1 && keys.some((key) => key === 'do' || key === 'after')) {
    return refused(`This part does not exist in the format the first line names (version): ${placeInWords(parsed, keys)}.`, 'Write "version: 1" again.');
  }
  const field = keys.findLast((key) => HINTS[key]);
  return refused(`This part cannot be saved from here: ${placeInWords(parsed, keys)}.`, HINTS[field] ?? 'Undo this change, or make it in the workflow file with a text editor.');
}
