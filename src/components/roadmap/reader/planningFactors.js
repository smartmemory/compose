export const factorLabels = {
  estimateMinutes: 'Original estimate (min)',
  remainingMinutes: 'Remaining work (min)',
  people: 'People',
  files: 'Files',
  risk: 'Risk',
  release: 'Release',
  start: 'Earliest start',
  end: 'Target date',
};

export function factorForm(record) {
  return Object.fromEntries(
    Object.keys(factorLabels).map((k) => {
      const value = record?.[k];
      return [k, Array.isArray(value) ? value.join(', ') : String(value ?? '')];
    }),
  );
}

export function readForm(form) {
  const values = { version: 1 };
  for (const [key, value] of Object.entries(form)) {
    if (!value.trim()) continue;
    if (key.endsWith('Minutes')) {
      if (!/^\d+$/.test(value) || Number(value) > 5256000)
        return { error: 'Enter whole minutes between 0 and 5,256,000.' };
      values[key] = Number(value);
    } else if (key === 'people' || key === 'files') {
      const entries = value.split(',').map((s) => s.trim());
      const unique = new Set(entries.map((s) => (key === 'people' ? s.normalize().toLowerCase() : s)));
      if (entries.includes('') || unique.size < entries.length)
        return { error: 'Use one distinct value between each comma.' };
      if (
        key === 'files' &&
        entries.some(
          (name) => /[\\:]/.test(name) || name.split('/').some((part) => !part || part === '.' || part === '..'),
        )
      )
        return { error: 'Use paths relative to the product folder.' };
      values[key] = entries;
    } else values[key] = value;
  }
  if (values.end && values.start && values.end < values.start)
    return { error: 'Target date precedes the earliest start.' };
  return { value: Object.keys(values).length > 1 ? values : null };
}

export function summarizeFactors(factors) {
  return Object.entries(factorLabels).flatMap(([k, name]) => {
    const value = factors?.[k];
    if (value == null) return [];
    return [name + ' · ' + (Array.isArray(value) ? value.join(', ') : value)];
  });
}

export function factorKeys(row) {
  const { people = [], files = [] } = row.planningFactors ?? {};
  return [
    ...people.map((name) => 'person ' + name.normalize().toLowerCase()),
    ...files.map((file) => 'file ' + (row.product ?? row.project ?? 'workspace') + '/' + file),
  ];
}

export function shiftDay(day, count) {
  const date = new Date(day + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + count);
  return date.getUTCFullYear() >= 1000 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 10) : null;
}
