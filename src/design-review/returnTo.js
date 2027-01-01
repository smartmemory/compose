// Going back to the state a note or a choice was made in, and saying what did not come back.
import { differs } from '../../lib/design-review/messages.js';

export const PARTS = { project: 'project', release: 'release', filters: 'filters', selected: 'selected item', inspector: 'inspector' };

/**
 * `offer()` waits for the page to declare its state, null when it never does. Answers { back, lost }: two lists of sentences.
 * Nothing counts as back unless the page showed it again.
 */
export async function returnTo(row, { question, offer }) {
  const [back, lost] = [[], []];
  const { scene, element, state, notKept } = row;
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
    for (const [name, words] of Object.entries(PARTS)) if (!notKept.includes(name)) (other.includes(name) ? lost : back).push(`the ${words}`);
  }
  if (element) {
    const found = await question(element.frame, 'find', { path: element.path });
    if (!found?.ok) lost.push(`the element “${element.label}”`);
    else if (found.element?.label !== element.label) lost.push(`the element “${element.label}”: in its place is “${found.element?.label}”`);
    else back.push(`the element “${element.label}”`);
  }
  return { back, lost };
}
