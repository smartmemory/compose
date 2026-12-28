/**
 * roadmap-fence.js: which lines of a Markdown text belong to a code block.
 * @returns {(line: string) => boolean} give it every line in order; true for the fences and for all between them
 */
export function fenceReader() {
  let fence = null;
  return (line) => {
    const mark = /^\s*(`{3,}|~{3,})([^]*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
      return true;
    }
    if (!mark || (mark[1][0] === '`' && mark[2].includes('`'))) return false;
    fence = mark[1];
    return true;
  };
}
