import { toMarkdownDate, toRecordTimestamp } from './ideabox-dates.js';

// This is a presentation bucket. A hand-written "### Unclustered" remains
// a real group, including when it appears next to this bucket.
export const UNGROUPED_HEADING = '### Unclustered <!-- compose:ungrouped -->';

export function ideaStatusLine(status, priority, tags, killed) {
  const rank = priority || '—';
  const segment = killed && rank === '—' ? '' : ' | **Priority:** ' + rank;
  const labels = tags?.length ? ' | **Tags:** ' + tags.join(' ') : '';
  return '**Status:** ' + status + segment + labels;
}

/** `**Set aside:** 2026-12-24 — reason`. What nobody recorded reads "unknown". */
export function setAsideLine({ at, reason }) {
  return '**Set aside:** ' + (at ? toMarkdownDate(at) : 'unknown') + ' — ' + (reason || 'unknown');
}

// Only an idea whose status says so, with a line of exactly that form, is set
// aside. Any other text stays the author's own extra line.
export function setAsideField(idea, extras) {
  const form = /^\*\*Set aside:\*\* (\d{4}-\d{2}-\d{2}|unknown) — (\S.*)$/;
  let fenced = false;
  const at = idea.status === 'DEFERRED' && !idea.statusLabel ? extras.findIndex(line => {
    if (/^\s*```/.test(line)) fenced = !fenced;
    return !fenced && form.test(line);
  }) : -1;
  if (at < 0) return { setAside: null, extras };
  const [, day, reason] = form.exec(extras[at]);
  return {
    setAside: {
      at: day === 'unknown' ? null : toRecordTimestamp(day), reason: reason === 'unknown' ? null : reason, from: null,
    },
    extras: extras.toSpliced(at, 1),
  };
}

export const duplicateLine = target => '**Duplicate of:** ' + target;

// One line of exactly that form, naming another idea, is a duplicate. Two of
// them, or any other wording, stay the author's own extra lines.
export function duplicateField(idea, extras) {
  let fenced = false;
  const found = extras.flatMap((line, index) => {
    if (/^\s*```/.test(line)) fenced = !fenced;
    const target = !fenced && /^\*\*Duplicate of:\*\* (IDEA-\d+)$/.exec(line)?.[1];
    return target && target !== idea.id ? [{ index, target }] : [];
  });
  if (found.length !== 1) return { duplicateOf: null, extras };
  return { duplicateOf: found[0].target, extras: extras.toSpliced(found[0].index, 1) };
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
