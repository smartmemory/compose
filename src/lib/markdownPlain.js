/** A title with only the words of its links: `[x](y)` reads `x`. Everything else in it stays as written. */
export function linkWords(text) {
  return typeof text === 'string' ? text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1') : text;
}

/**
 * COMP-PROJECT-GRAPH-DOC-PANEL-1 r2: markdown as one line of plain text, for small surfaces that cannot render it
 * (the graph's hover card). Drops heading marks, list bullets, emphasis, code ticks, images and HTML tags; a link
 * keeps its text. Not a renderer: panels use MarkdownViewer.
 */
export function markdownToPlain(md) {
  if (typeof md !== 'string' || !md) return '';
  return linkWords(md.replace(/```[\s\S]*?```/g, ' '))
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/(^|\s)#{1,6}\s+/g, '$1')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*([-*+]|\d+[.)])\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/`+/g, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_](\S(?:.*?\S)?)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}
