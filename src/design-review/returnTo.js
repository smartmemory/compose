// Going back to the state a note or a choice was made in, and saying what did not come back.
import { differs } from '../../lib/design-review/messages.js';

export const PARTS = { project: 'project', release: 'release', filters: 'filters', selected: 'selected item', inspector: 'inspector' };

/** Whether a note has anything of this part of the state. Of the filters it can be a part. */
function isKept({ state, cut }, name) {
  const value = state?.[name];
  return value !== null && value !== undefined && !(cut.includes(name) && !Object.keys(value).length);
}

/** What the mockup showed and the note could not keep, in sentences. Said before it is saved and again on the way back. */
export function cutWords({ state, cut }) {
  const gone = cut.filter((name) => name !== 'scene' && !isKept({ state, cut }, name));
  const some = cut.includes('filters') && !gone.includes('filters');
  return [cut.includes('scene') && 'The scene it shows is not in the list of scenes, so none is kept.',
    some && `Only ${Object.keys(state.filters).length} of its filters can be kept. A link brings back those and no others.`,
    ...gone.map((name) => `Its ${PARTS[name]} cannot be kept, because ${name === 'filters' ? 'they are' : 'it is'} longer than 300 characters or not plain text.`)].filter(Boolean);
}

/**
 * `offer()` waits for the page to declare its state, null when it never does. Answers { back, lost }: two lists of sentences.
 * Nothing counts as back unless the page showed it again.
 */
export async function returnTo(row, { question, offer }) {
  const [back, lost] = [[], []];
  const { scene, element, state, cut } = row;
  const page = state || (scene && !scene.control) ? await offer() : null;
  let now = null;
  if (scene?.control) {
    const answer = await question(scene.control.frame, 'operate', { path: scene.control.path, value: scene.control.value });
    (answer?.ok ? back : lost).push(`the scene “${scene.label}”`);
  }
  if (page) {
    const answer = await question(page.frame, 'restore', { scene: scene?.control ? null : scene?.id ?? null, state: state ?? {} });
    now = answer?.ok ? answer : null;
  }
  if (scene && !scene.control) (now?.scene === scene.id ? back : lost).push(`the scene “${scene.label}”`);
  if (state) {
    const other = differs(state, now?.state);
    for (const [name, words] of Object.entries(PARTS)) if (isKept(row, name)) (other.includes(name) ? lost : back).push(`${cut.includes(name) ? 'a part of ' : ''}the ${words}`);
  }
  if (element) {
    const found = await question(element.frame, 'find', { path: element.path });
    if (!found?.ok) lost.push(`the element “${element.label}”`);
    else if (found.element?.label !== element.label) lost.push(`the element “${element.label}”: in its place is “${found.element?.label}”`);
    else back.push(`the element “${element.label}”`);
  }
  return { back, lost };
}
