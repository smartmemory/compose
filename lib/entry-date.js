/**
 * entry-date.js: whether a written YYYY-MM-DD is a day that exists. The journal and the changelog date an entry only by such a day.
 */
export function isRealDay(text) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}
