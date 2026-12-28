/** Two builds at once on the project of private-build.js: who works when, and who ends first. */
import { put, signal, home } from './private-build.js';

export const source = (code) => `src/${code.toLowerCase()}.js`;
export const files = (code) => [`${home(code)}/plan.md`, source(code)];
/** The ordinary work of an item: one file of code and one document in the folder it was given. */
export const makes = (code) => (dir) => { put(dir, source(code), `${code}\n`); put(dir, `${home(code)}/plan.md`, `# ${code}\n`); };

/**
 * Both are at work together, `first` ends before `second` does. `works` says by item what its agent does in `make`, and
 * `late` what `second` still does after `first` has ended. `between` runs at that moment, outside of both.
 */
export async function sideBySide(p, first, second, { works = {}, options = {}, late, between } = {}) {
  const [made, begun, ended] = [signal(), signal(), signal()];
  const make = (code) => works[code] ?? makes(code);
  const later = p.build(second, {
    make: async (dir, tell) => { await begun.reached; await make(second)(dir, tell); made.set(); },
    check: async (dir, tell) => { await ended.reached; await late?.(dir, tell); },
  }, options[second]).finally(made.set);
  let one;
  try {
    one = await p.build(first, { make: async (dir, tell) => { begun.set(); await make(first)(dir, tell); await made.reached; } }, options[first]);
    await between?.(one);
  } finally { begun.set(); ended.set(); }
  return { one, two: await later };
}
