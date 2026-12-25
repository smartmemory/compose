/**
 * mask-secrets.js: what looks like a key is replaced by *** before a text is kept, sent or printed.
 * Used where a text is written, so no reader has to think of it: receipts (evidence.js), releases (release-record.js) and
 * the summary of a gate that leaves this computer (notify-gate.js).
 */
const SECRET_SHAPES = [
  /\b((?:api[_-]?key|token|secret|password|passwd|bearer)\s*[:=]\s*)\S+/gi,
  /\b(?:sk|pk|rk|ghp|gho|ghs|ghu|xox[abprs])[-_][A-Za-z0-9_-]{12,}\b/g,
  // A sign-in header, with or without the name of its kind, and what a browser keeps signed in with
  /(\bauthorization\\?["']?\s*[:=]\s*\\?["']?(?:(?:bearer|basic|digest|token)\s+)?)[^\s"'\\]+/gi,
  /(\bbearer\s+)(?=\S*\d)[\w.~+\/=-]{8,}/gi,
  /(\b(?:set-)?cookie\\?["']?\s*:\s*\\?["']?)[^"'\r\n]+/gi,
  // A setting whose name has more words before: APP_API_KEY=value
  /(\b\w+_(?:token|secret|password|passwd|(?:api|access|private|secret)_?key)\s*[:=]\s*["']?)[^\s"'&]+/gi,
  // A field of JSON, whose name is closed by a quote
  /((?:token|secret|password|passwd|credentials?|(?:api|access|private|secret)[_-]?key)\\?["']\s*:\s*\\?["'])[^"'\\]+/gi,
  // A command: --token value, -u name:value
  /(--?[\w-]*(?:token|secret|password|passwd|(?:api|access|private|secret)-?key)\s+["']?)(?!-)[^\s"']+/gi,
  /((?:^|\s)(?:-u|--user|--proxy-user)(?:\s*|=)["']?[^\s:"'=]+:)[^\s"']+/g,
  // An address that carries its sign-in
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s\/:@"']*:)[^\s\/@"']+(?=@)/gi,
  /(\bhttps?:\/\/)[^\s\/:@"']{12,}(?=@)/gi,
];
export function maskSecrets(text) {
  return SECRET_SHAPES.reduce((acc, re) => acc.replace(re, (m, keep) => (typeof keep === 'string' ? `${keep}***` : '***')), text);
}

/** The same for every text inside a value that is about to be written. */
export function maskAll(value) {
  if (typeof value === 'string') return maskSecrets(value);
  if (Array.isArray(value)) return value.map(maskAll);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, maskAll(v)]));
  return value;
}
