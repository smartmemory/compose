/** motion.js: whether this page should move, from the project's display or the computer's own setting. */

export function motionReduced() {
  try {
    if (document.documentElement.classList.contains('motion-reduced')) return true;
    return !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  } catch { return false; }
}

/** For `scrollIntoView`, whose own `smooth` would win over the style sheet. */
export const scrollBehavior = () => (motionReduced() ? 'auto' : 'smooth');
