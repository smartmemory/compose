// This is a presentation bucket. A hand-written "### Unclustered" remains
// a real group, including when it appears next to this bucket.
export const UNGROUPED_HEADING = '### Unclustered <!-- compose:ungrouped -->';

export function ideaStatusLine(status, priority, tags, killed) {
  const rank = priority || '—';
  const segment = killed && rank === '—' ? '' : ' | **Priority:** ' + rank;
  const labels = tags?.length ? ' | **Tags:** ' + tags.join(' ') : '';
  return '**Status:** ' + status + segment + labels;
}

// The legacy parser preserves both unrecognized fields and fenced examples
// in _extraLines. Only real fields can become promotion links.
export function promotionFields(idea) {
  const targets = [], extras = [];
  let fenced = false;
  for (const line of idea._extraLines ?? []) {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const target = !fenced && /^\*\*Promoted to:\*\*\s*(.+)$/.exec(line)?.[1].trim();
    if (target) targets.push(target);
    else extras.push(line);
  }
  return { targets, extras };
}
