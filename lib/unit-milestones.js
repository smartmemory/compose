// A lane record can contain many reviews and fixes. Project times only. The
// full source entries belong to their local readers, never to the shared index.
const valid = v => typeof v === 'string' && Number.isFinite(Date.parse(v));
const dated = (list, pick) => Array.isArray(list) ? list.map(pick).filter(valid) : [];
const fixTime = v => typeof v === 'string' ? v : v?.at ?? v?.dispatched_at ?? v?.done_at;

export function unitMilestones(row, stamps) {
  const review = dated(row.reviews, v => v?.at);
  if (!review.length && valid(stamps.reviewDoneAt)) review.push(stamps.reviewDoneAt);
  // A fix entry and a fix run often describe the same correction. Prefer the
  // explicit list and use the run times only for records without dated fixes.
  const fixes = dated(row.fixes, fixTime);
  const fix = fixes.length ? fixes : dated(row.fix_runs, fixTime);
  const repo = typeof row.repo === 'string' && /^[\w.-]+(?:\/[\w.-]+)?$/.test(row.repo) ? row.repo : null;
  return { ...(repo && { repo }), ...((review.length || fix.length) && { milestones: { review, fix } }) };
}
