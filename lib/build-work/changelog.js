/**
 * Two builds that each wrote into CHANGELOG.md. Their entries are merged when both only added to what they had in common.
 * Pure text in, text out, or null when somebody has to decide.
 */
const HEADING = /^(#{1,6})\s/;
const LABEL = /^\*\*[^*]+\*\*:?\s*$/;   // "**Added:**", a heading inside an entry
const ITEM = /^(?:[-*+]|\d+[.)])\s/;
const FENCE = /^\s*(```|~~~)/;
const LABEL_LEVEL = 7;
const TEXT_LEVEL = 8;

const levelOf = line => HEADING.exec(line)?.[1].length ?? (LABEL.test(line) ? LABEL_LEVEL : TEXT_LEVEL);

/**
 * The file as blocks: a heading, or one list item or paragraph with everything that belongs to it. `key` is the block together
 * with the headings it stands under, so the same line in another section is another block. `before` and `after` count the blank
 * lines around it, `above` and `below` say between what they stood.
 */
function blocksOf(text) {
  const blocks = [];
  let open = null;
  let fence = null;
  let blanks = 0;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const mark = FENCE.exec(line)?.[1];
    if (!fence && !line.trim()) { blanks++; continue; }
    const level = levelOf(line);
    const starts = !fence && (level < TEXT_LEVEL || ITEM.test(line) || !open || open.level < TEXT_LEVEL || (blanks && !/^\s/.test(line)));
    if (starts) {
      if (open) open.after = blanks;
      open = { level, lines: [line], before: blanks, after: 0 };
      blocks.push(open);
    } else open.lines.push(...Array(blanks).fill(''), line);
    blanks = 0;
    if (mark && !fence) fence = mark;
    else if (mark === fence) fence = null;
  }
  return withKeys(blocks.map((block, i) => ({ ...block, above: kindOf(blocks[i - 1]), below: kindOf(blocks[i + 1]) })));
}

const kindOf = block => (block && (block.level < TEXT_LEVEL ? 'heading ' + block.level : ITEM.test(block.lines[0]) ? 'item' : 'text'));

/** Blank lines between two blocks that may never have stood together: as each stood beside a block of that kind, else the wider gap. */
function gapBetween(first, second) {
  if (!first) return second.before;
  const known = [...(first.below === kindOf(second) ? [first.after] : []), ...(second.above === kindOf(first) ? [second.before] : [])];
  return Math.max(...(known.length ? known : [first.after, second.before]));
}

function withKeys(blocks) {
  const above = [];
  return blocks.map(block => {
    while (above.length && above.at(-1).level >= block.level) above.pop();
    const text = block.lines.join('\n');
    const key = JSON.stringify([...above.map(item => item.text), text]);
    if (block.level < TEXT_LEVEL) above.push({ level: block.level, text });
    return { ...block, text, key };
  });
}

/** What a side added before each block of the base, and after the last. Null when a block of the base is changed, moved or gone. */
function additions(base, side) {
  const added = [[]];
  for (const block of side) {
    if (base[added.length - 1]?.key === block.key) added.push([]);
    else added.at(-1).push(block);
  }
  return added.length === base.length + 1 ? added : null;
}

/** A run of blocks as siblings, each heading with what stands under it. */
function treeOf(run) {
  const nodes = [];
  for (let i = 0; i < run.length;) {
    const block = run[i++];
    const from = i;
    while (block.level < TEXT_LEVEL && i < run.length && run[i].level > block.level) i++;
    nodes.push({ block, under: treeOf(run.slice(from, i)) });
  }
  return nodes;
}

/** Both runs in one place: a heading that both wrote stands once with the entries of both, and the same text stands once. */
function together(first, second) {
  const out = [...first];
  for (const node of second) {
    const same = out.findIndex(item => item.block.key === node.block.key);
    if (same >= 0) out[same] = { block: out[same].block, under: together(out[same].under, node.under) };
    // After a higher heading it would belong to that heading.
    else out.splice(out.findLastIndex(item => item.block.level >= node.block.level) + 1, 0, node);
  }
  return out;
}

const flat = nodes => nodes.flatMap(({ block, under }) => [block, ...flat(under)]);

function keepsAll(result, side) {
  let at = 0;
  for (const { key } of result) if (side[at]?.key === key) at++;
  return at === side.length;
}

function render(blocks, project) {
  const crlf = project.split('\r\n').length - 1;
  const ending = crlf * 2 > project.split('\n').length - 1 ? '\r\n' : '\n';
  const lines = blocks.flatMap((block, i) => [...Array(gapBetween(blocks[i - 1], block)).fill(''), ...block.lines]);
  return lines.join(ending) + ending;
}

/** `base` is what both began with, `build` the version of this build, `project` the version of the project. */
export function mergeChangelog(base, build, project) {
  const [old, mine, theirs] = [base, build, project].map(blocksOf);
  const [here, there] = [additions(old, mine), additions(old, theirs)];
  if (!here || !there) return null;
  // An old block keeps the blank lines of the project, and gains those an addition beside it needs through that addition.
  const kept = theirs.filter(block => !there.some(run => run.includes(block)));
  const merged = withKeys(here.flatMap((run, i) => [...flat(together(treeOf(run), treeOf(there[i]))), ...(kept[i] ? [kept[i]] : [])]));
  return keepsAll(merged, mine) && keepsAll(merged, theirs) ? render(merged, project) : null;
}
