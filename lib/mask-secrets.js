/**
 * mask-secrets.js: what looks like a key is replaced by *** before a text is kept, sent or printed.
 * Used where a text is written, so no reader has to think of it: receipts (evidence.js), releases (release-record.js) and
 * the summary of a gate that leaves this computer (notify-gate.js).
 */
// Shapes that are known without looking at quotes
const SECRET_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:sk|pk|rk|ghp|gho|ghs|ghu|xox[abprs])[-_][A-Za-z0-9_-]{12,}\b/g,
  // What a browser keeps signed in with, to the end of the line
  /(\b(?:set-)?cookie\\?["']?\s*:\s*\\?["']?)[^"'\r\n]+/gi,
  /(\bbearer\s+)(?=\S*\d)[\w.~+\/=-]{8,}/gi,
  // An address that carries its sign-in
  /(\b[a-z][a-z0-9+.-]*:\/\/[^\s\/:@"']*:)[^\s\/@"']+(?=@)/gi,
  /(\bhttps?:\/\/)[^\s\/:@"']{12,}(?=@)/gi,
];

// Names whose value is a secret. The value goes whole: `valueEnd` reads its quotes.
const NAME = '(?:token|secret|password|passwd|(?:api|access|private|secret)[_-]?key(?:[_-](?:pem|value|b64|base64))?)';
const NAMED = new RegExp([
  // A field of JSON, whose name is closed by a quote: "token": "value"
  `(?<json>(?:${NAME}|credentials?|authorization|cookie)\\\\*["']\\s*:\\s*)(?=\\\\*["'])`,
  // A command: --token value, -u name:value
  `(?<flag>(?<![\\w-])--?[\\w-]*${NAME}\\s+)(?!-)`,
  `(?<user>(?<=^|\\s)(?:-u|--user|--proxy-user)(?:\\s*|=)(?<open>\\\\*["'])?[^\\s:"'=]+:)`,
  // A setting or a header: NAME=value, Name: value
  `(?<set>(?:${NAME}|\\bbearer|\\bauthorization|\\bcookie)\\s*[:=]\\s*)`,
].join('|'), 'gi');
const KIND = /(?:bearer|basic|digest|token)\s+/iy;
const QUOTE = /(\\*)(["'])/y;
const at = (re, text, index) => { re.lastIndex = index; return re.exec(text); };

/** Where the text that was opened by `quote` after `depth` backslashes (one level of JSON doubles them) closes, or -1. */
function closing(text, from, quote, depth) {
  for (let i = from, slashes = 0; i < text.length; i++) {
    if (text[i] === '\\') { slashes++; continue; }
    if (text[i] === quote && (slashes < depth || slashes % (2 * (depth + 1)) === depth)) return i - Math.min(slashes, depth);
    slashes = 0;
  }
  return -1;
}

/** The end of one word of a command, in which quotes and `\ ` hold blanks together. */
function wordEnd(text, from) {
  let i = text[from] === '$' && /["']/.test(text[from + 1] ?? '') ? from + 1 : from;
  while (i < text.length && !/\s/.test(text[i])) {
    const quote = at(QUOTE, text, i);
    if (quote) {
      const inside = QUOTE.lastIndex;
      // A quote with nothing of the word behind it closes something that was opened before the name
      if (i > from && /^(?:[\s,;:)}\]&|\\]|$)/.test(text.slice(inside, inside + 1))) return i;
      const end = closing(text, inside, quote[2], quote[1].length);
      if (end < 0 && i <= from + 1) return text.length;
      i = end < 0 ? inside : end + quote[0].length;
    } else if (text[i] === '\\') {
      while (text[i] === '\\') i++;
      i++;
    } else if (text[i] === '&' && /^&(?:&|\s|[\w-]+=)/.test(text.slice(i, i + 80))) return i;
    else i++;
  }
  return Math.min(i, text.length);
}

/** The quote that opens the word in which a name stands: "NAME=value of several words". Null when the text in it is a command. */
function around(text, index, isSetting) {
  const [, before, slashes, quote] = text.slice(Math.max(0, index - 2_000), index).match(/^([\s\S]*?)(\\*)(["'])[^\s"']*$/) ?? [];
  if (!quote || /\w$/.test(before)) return null;
  return isSetting && /(?:(?:^|\s)-\w*c|:)\s*$/.test(before) ? null : { quote, depth: slashes.length };
}

function maskNamed(text) {
  let out = '', done = 0;
  for (let m = at(NAMED, text, 0); m; m = at(NAMED, text, Math.max(done, m.index + m[0].length))) {
    const { json, open, set } = m.groups;
    let from = m.index + m[0].length, end;
    const first = at(QUOTE, text, from);
    const outer = set ? around(text, m.index, /=\s*$/.test(set)) : open ? { quote: open.at(-1), depth: open.length - 1 } : null;
    if (json) { from += first[0].length; end = closing(text, from, first[2], first[1].length); }
    else if (outer) end = closing(text, from, outer.quote, outer.depth);
    else end = wordEnd(text, from);
    if (end < 0) end = text.length;
    // The kind of a sign-in header stays: Bearer ***
    if (/^(?:authorization|bearer)/i.test(m[0]) && at(KIND, text, from)) {
      from = KIND.lastIndex;
      if (!json && !outer) end = wordEnd(text, from);
    }
    if (end <= from) { out += text.slice(done, from); done = from; continue; }
    out += `${text.slice(done, from)}***`;
    done = end;
  }
  return out + text.slice(done);
}

export function maskSecrets(text) {
  return maskNamed(SECRET_SHAPES.reduce((acc, re) => acc.replace(re, (m, keep) => (typeof keep === 'string' ? `${keep}***` : '***')), text));
}

/** The fields in which a build, a run or a step says why it failed or what it did. */
const FAILURE_FIELDS = new Set(['failureReason', 'reason', 'skippedReasons', 'fileHolds', 'error', 'message', 'summary', 'violations', 'violation']);

/**
 * For JSON.stringify(record, hideInFailures): records of builds are kept as they are (ids, digests and the task a retry
 * starts with), only what looks like a key inside their failure texts is hidden.
 */
export const hideInFailures = (key, value) => (FAILURE_FIELDS.has(key) ? maskAll(value) : value);

/** The same for every text inside a value that is about to be written. */
export function maskAll(value) {
  if (typeof value === 'string') return maskSecrets(value);
  if (Array.isArray(value)) return value.map(maskAll);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, maskAll(v)]));
  return value;
}
