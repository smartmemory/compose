// A day is a local calendar date, including days with a repeated or missing
// hour. Use the same filtered rows as the cards. Never use a review as a landing.
import { matchesWork } from './workSearch.js';
import { dayKey } from './profile.js';

export function briefOf(groups, period, asOf) {
  const days = new Map();
  const readingDate = dayKey(new Date(asOf));
  const holds = [];
  for (const { from, until } of period ?? []) {
    if (from > asOf) break;
    const date = new Date(from);
    const id = dayKey(date);
    if (!days.has(id)) days.set(id, {
      id, entries: [], short: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      title: date.toLocaleDateString('en-US', { dateStyle: 'medium' }),
    });
    days.get(id).partial = until > asOf || id === readingDate;
  }
  for (const group of groups) for (const row of group.rows) {
    if (row.status === 'held' || row.status === 'blocked') {
      holds.push({ group, row, brief: 'holds', at: row.latest });
    }
    const land = row.events.find(e => e.kind === 'land' && e.at <= asOf);
    if (land) days.get(dayKey(new Date(land.at)))?.entries.push({ group, row, brief: 'landings', at: land.at });
  }
  const latest = (a, b) => b.at - a.at || a.row.key.localeCompare(b.row.key);
  const dates = [...days.values()].reverse();
  for (const d of dates) d.entries.sort(latest);
  return { groups, dates, focus: dates.find(d => !d.partial) ?? dates[0], holds: holds.sort(latest) };
}

export const projectName = g => g.product === g.project ? g.product : g.product + ' / ' + g.project;

export function briefList(brief, detail) {
  const holds = detail.brief === 'holds';
  const day = !holds && brief.dates.find(d => d.id === detail.date);
  const entries = holds ? brief.holds : day?.entries ?? [];
  // A day with no landings is different from a project that vanished.
  const projects = new Map(brief.groups.map(g => [g.key, { name: projectName(g), n: 0 }]));
  for (const { group } of entries) projects.get(group.key).n++;
  const missing = detail.project && !projects.has(detail.project);
  const scoped = entries.filter(({ group }) => !detail.project || detail.project === group.key);
  const list = scoped.filter(({ row, group }) => matchesWork(row, detail.find, projectName(group)));
  const ids = new Set(list.map(({ row }) => row.unit.id));
  return { day, holds, entries, list, missing, projects, scoped, repeated: ids.size !== list.length };
}
