/**
 * discussion-link.js: the one rule for the optional link of a question to the discussion it refers to.
 * Kept as text: a web address, or an address of this Compose without its host (`/?view=...`), which then opens on whatever
 * address this Compose is reached by.
 */
export const DISCUSSION_MAX = 2048;
export const DISCUSSION_REFUSED = 'The link to the discussion must be a web address (https://…) or an address of this Compose.';

/** The address as it is stored, or null when it is none. `origin` is this Compose's own, when the caller knows it. */
export function discussionLink(text, origin) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  if (!value || value.length > DISCUSSION_MAX || /[\s\p{Cc}\\]/u.test(value)) return null;
  if (value.startsWith('/')) return value.startsWith('//') ? null : value;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return origin && url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : value;
}
