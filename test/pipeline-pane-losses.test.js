/**
 * COMP-V2-ACCEPTANCE-FIXES-1 A05-N9: the YAML pane of the Flow editor refuses what the editor cannot keep, with the place
 * and what to do. Before, the text became a model without that part, and "Saved" was true of the model only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import YAML from 'yaml';
import { paneLoss, withoutComments } from '../src/components/vision/pipeline-pane-losses.js';

const TEXT = `version: 1
contracts:
  Note: { text: string }
flows:
  entry: main
  main:
    budget: { usd: 5 }
    max_rounds: 3
    input: { topic: string }
    output: { from: "\${a.output}", contract: Note }
    steps:
      - id: a
        do: "Use # and \${input.topic}"
        out: Note
      - id: b
        after: [a]
        do: |
          # a heading in the instruction
          text
        out: Note
`;
const loss = (text) => paneLoss(text, YAML.parse(text));

test('a workflow the editor keeps whole is taken, a "#" in a value included', () => {
  assert.equal(loss(TEXT), null);
  assert.equal(loss(TEXT.replace('usd: 5', 'usd: 9').replace('entry: main', 'entry: other')), null);
  assert.equal(loss('functions:\n  a:\n    mode: gate\n'), null);
});

for (const [name, from, to, says] of [
  ['depends on as one word', 'after: [a]', 'after: a', /step "b", depends on.*list of step names/],
  ['a check that is not a list', 'after: [a]', 'after: [a]\n        ensure: { expr: "x" }', /step "b", check.*list of checks/],
  ['both names of the instruction', 'do: "Use', 'intent: "Other"\n        do: "Use', /step "a", instruction.*called "do"/],
  ['both names of depends on', 'after: [a]', 'after: [a]\n        depends_on: [c]', /step "b", depends on/],
  ['a comment on a line', '    max_rounds: 3', '    # my note\n    max_rounds: 3', /comment/],
  ['a comment at a line end', 'max_rounds: 3', 'max_rounds: 3 # my note', /comment/],
  ['the name of the built-in contract', '  Note: { text: string }', '  Note: { text: string }\n  TaskGraph: { a: string }', /TaskGraph.*another name/],
  ['a number that cannot travel', 'usd: 5', 'usd: .inf', /flow "main", budget usd/],
  ['another version', 'version: 1', 'version: 2', /version.*Write "version: 1" again/],
  ['an empty step', '      - id: b', '      -\n      - id: b', /step.*empty/],
]) {
  test(`refused with place and way out: ${name}`, () => {
    const text = TEXT.replace(from, () => to);
    assert.notEqual(text, TEXT);
    const message = loss(text);
    assert.match(message ?? 'taken without a word', /your text is still here/);
    assert.match(message, says);
  });
}

test('an empty text and a text that is no workflow are refused', () => {
  for (const text of ['', '- a\n- b\n', 'hello\n']) assert.match(loss(text) ?? 'taken', /your text is still here/);
});

test('the comments of a proposal are left out, its data stays', () => {
  const text = TEXT.replace('max_rounds: 3', 'max_rounds: 3 # note');
  assert.equal(loss(withoutComments(text)), null);
  assert.deepEqual(YAML.parse(withoutComments(text)), YAML.parse(text));
  assert.equal(withoutComments(TEXT), TEXT);
});
