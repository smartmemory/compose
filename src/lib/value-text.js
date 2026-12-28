/**
 * value-text.js: a value of a workflow file as text a person can edit, and back, without changing what kind of value it is
 * (COMP-V2-ACCEPTANCE-FIXES-1 N2). A text stays as it is, a number or yes/no is its own word, and a value with parts (a map or a
 * list) is its YAML. Never String(value): that turned a real check into "[object Object]".
 */
import YAML from 'yaml';

export const isStructured = (value) => value !== null && typeof value === 'object';
export const sameValue = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function valueToText(value) {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  return isStructured(value) ? YAML.stringify(value, { lineWidth: 0 }).trimEnd() : String(value);
}

function parse(text) {
  try { return YAML.parse(text, { logLevel: 'silent' }); } catch { return undefined; }
}

/**
 * The value `text` stands for, in a field that held `base`.
 * @returns {{ ok: true, value: unknown } | { ok: false }} ok:false = a value with parts that cannot be read as one right now
 */
export function textToValue(text, base) {
  if (isStructured(base)) {
    const parsed = parse(text);
    return isStructured(parsed) && Array.isArray(parsed) === Array.isArray(base) ? { ok: true, value: parsed } : { ok: false };
  }
  if (typeof base === 'number' || typeof base === 'boolean') {
    const parsed = parse(text);
    if (typeof parsed === typeof base) return { ok: true, value: parsed };
  }
  return { ok: true, value: text };
}
