/**
 * postcss-display-scale.js: makes the text size and the density of a project reach every room.
 *
 * Compose writes its sizes as fixed px and rem in a few hundred places. This build step multiplies them by two variables that
 * the display sets on the page (`--text-scale`, `--density`). Where a variable is not set, as on the phone pages, the factor
 * is 1 and nothing changes. Sizes in em, % or container units follow their parent and are left alone.
 */

const TEXT = 'var(--text-scale, 1)';
const SPACE = 'var(--density, 1)';
const LENGTH = /^\d*\.?\d+(px|rem)$/;
const TYPE_TOKEN = /^var\(--(type|rb)-[\w-]+(,[^()]*)?\)$/;
const VERTICAL = new Set(['padding-top', 'padding-bottom', 'padding-block', 'padding-block-start', 'padding-block-end', 'row-gap']);

const times = (value, factor) => `calc(${value} * ${factor})`;
const scaled = (value, factor) => (LENGTH.test(value) && Number.parseFloat(value) !== 0 ? times(value, factor) : value);

/** Splits at spaces that are not inside brackets. */
function parts(value) {
  return value.match(/(?:[^\s()]+|\((?:[^()]|\([^()]*\))*\))+/g) ?? [];
}

function scaleFontSize(value) {
  if (LENGTH.test(value) || TYPE_TOKEN.test(value)) return times(value, TEXT);
  // The two sizes that grow with their container: the whole size grows with the text.
  if (/^clamp\((?:[^()]|\([^()]*\))*\)$/.test(value) && !/\dem|%/.test(value)) return times(value, TEXT);
  return value;
}

/** `font: 600 14px/1.45 Inter` and `font: 14px/20px Inter`. */
function scaleFont(value) {
  return value.replace(/(^|\s)(\d*\.?\d+(?:px|rem))(?:\/(\d*\.?\d+(?:px|rem)))?(?=[\s/])/, (all, before, size, line) => (
    `${before}${times(size, TEXT)}${line ? `/${times(line, TEXT)}` : ''}`
  ));
}

function scalePadding(value) {
  const all = parts(value);
  if (all.length < 1 || all.length > 4) return value;
  const [top, right = top, bottom = top, left = right] = all;
  const next = [scaled(top, SPACE), right, scaled(bottom, SPACE), left];
  return next[0] === top && next[2] === bottom ? value : next.join(' ');
}

function scaleGap(value) {
  const [row, column = row] = parts(value);
  const next = scaled(row, SPACE);
  return next === row ? value : `${next} ${column}`;
}

/** The new value of one declaration, or the same one. */
export function scaleDeclaration(prop, value, selector = '') {
  if (value.includes('--text-scale') || value.includes('--density')) return value;
  if (prop === 'font-size') return scaleFontSize(value);
  if (prop === 'font') return scaleFont(value);
  if (prop === 'line-height') return scaled(value, TEXT);
  if (prop === 'padding') return scalePadding(value);
  if (prop === 'gap') return scaleGap(value);
  if (VERTICAL.has(prop)) return parts(value).map((part) => scaled(part, SPACE)).join(' ');
  // Tailwind's space-y: the distance between rows is a margin with a calculation of its own.
  if ((prop === 'margin-top' || prop === 'margin-bottom') && selector.includes('space-y') && value.startsWith('calc(')) return times(value, SPACE);
  return value;
}

export default function displayScale() {
  return {
    postcssPlugin: 'compose-display-scale',
    OnceExit(root) {
      // The terminal measures its own letters.
      if (/[\\/]xterm[\\/]/.test(root.source?.input?.file ?? '')) return;
      root.walkDecls((decl) => {
        const next = scaleDeclaration(decl.prop, decl.value, decl.parent?.selector);
        if (next !== decl.value) decl.value = next;
      });
    },
  };
}
displayScale.postcss = true;
