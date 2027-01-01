// A whole version label is a way to find records. It never proves inclusion
// in a package. Keep a series (2.1) separate from its first patch (2.1.0).
const number = /^(0|[1-9]\d*)$/;
const patch = /^(0|[1-9]\d*)(?:-[a-z\d-]+(?:\.[a-z\d-]+)*)?(?:\+[a-z\d-]+(?:\.[a-z\d-]+)*)?$/i;

export function releaseLabel(text) {
  if (typeof text !== 'string' || text.length > 80) return null;
  const version = text.replace(/^v/i, '');
  const [first, second, ...rest] = version.split('.');
  if (!number.test(first)) return null;
  const major = first + '.x';
  if (/^x$/i.test(second) && !rest.length) return { major, minor: null, exact: null, key: major };
  if (!number.test(second)) return null;
  const minor = first + '.' + second + '.x';
  if (!rest.length || /^x$/i.test(rest.join('.'))) return { major, minor, exact: null, key: minor };
  if (!patch.test(rest.join('.'))) return null;
  return { major, minor, exact: version, key: version };
}

export function versionTags(tags) {
  if (!Array.isArray(tags)) return [];
  return [...new Set(tags.filter(tag => releaseLabel(tag)))];
}
