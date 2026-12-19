// A match can come from detail that isn't printed on a compact card.
// Keep fields separate so a phrase cannot span two unrelated comments.
const fields = [
  ['title', 'title'], ['id', 'idea ID'], ['cluster', 'group'], ['description', 'description'],
  ['source', 'source'], ['author', 'author'], ['uncertainty', 'open questions'],
  ['priorityLabel', 'source priority'], ['promotedTo', 'feature'], ['mapsTo', 'mapping'], ['status', 'status'],
];

export function matchedField(idea, search) {
  const q = search.trim().toLowerCase();
  if (!q) return null;
  const matches = text => typeof text === 'string' && text.toLowerCase().includes(q);
  for (const [key, label] of fields) if (matches(idea[key])) return label;
  if (idea.tags?.some(matches)) return 'tag';
  if (idea.discussion?.some(d => matches(d.author) || matches(d.text))) return 'discussion';
  return null;
}

export function searchIdeas(ideas, search) {
  return search.trim() ? ideas.filter(i => matchedField(i, search)) : ideas;
}
