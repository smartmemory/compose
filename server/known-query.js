// A list read refuses a filter it does not know. Ignored without a word, it answers with rows the caller did not ask for.

/** Refuse the request when it carries a name outside `names`. True when it was refused. */
export function refusedQuery(req, res, names, what) {
  const unknown = Object.keys(req.query).filter((name) => !names.includes(name));
  if (!unknown.length) return false;
  res.status(400).json({
    error: `${what} does not know "${unknown.join('", "')}". Nothing was filtered. `
      + (names.length ? `It takes: ${names.join(', ')}.` : 'It takes nothing.'),
    unknown,
  });
  return true;
}
