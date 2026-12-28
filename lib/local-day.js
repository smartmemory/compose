/**
 * local-day.js: the day (YYYY-MM-DD) a record or document gets when only a day is written, in the time zone of the person's
 * computer. A day taken from the UTC time is tomorrow in the evening of America and yesterday in the morning of Asia.
 */
export function localDay(at = new Date()) {
  const two = (n) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}
