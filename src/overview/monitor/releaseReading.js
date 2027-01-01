// Version labels index two independent kinds of evidence. Never join a
// feature to a package by title, version, completion date or commit time.
export { readPackages } from '../../../lib/release-destinations.js';
import { releaseLabel } from '../../../lib/release-label.js';
import { disputed, saidOf, statusWord } from '../../components/roadmap/reader/model.js';
import { summaryTitle } from '../../components/roadmap/reader/shortlist.js';
import { directory } from './productDirectory.js';

const numeric = new Intl.Collator('en-US', { numeric: true });
const newest = (a, b) => numeric.compare(b, a);
const sameScope = (a, b) => a.product === b.product && a.project === b.project;

// Only a named initiative can group its direct children. An arbitrary
// feature called "Upgrade to 2.1" is neither a tag nor a parent release.
function namedSeries(row, names) {
  if (row.itemLevel !== 'initiative' || row.ambiguous || row.invalidRecord) return null;
  const title = summaryTitle(row.title).split(/\s+[·—–]\s+/)[0].trim();
  const split = title.lastIndexOf(' ');
  if (split >= 0 && !names.some(name => name && name.toLowerCase() === title.slice(0, split).toLowerCase())) return null;
  return releaseLabel(title.slice(split + 1));
}

export function changeState(row) {
  if (disputed(row) || row.uncertain || row.tableConflict || (row.recordStatus && row.recordStatus !== row.status)) return { word: 'Check source', tone: 'check' };
  const status = saidOf(row);
  const tone = ['COMPLETE', 'DONE', 'SHIPPED', 'LANDED'].includes(status) ? 'done'
    : status === 'IN_PROGRESS' ? 'active' : ['FAILED', 'BLOCKED', 'REJECTED'].includes(status) ? 'check' : 'other';
  return { word: statusWord(status), tone };
}

export function roadmapGroups(roadmap) {
  const products = directory(roadmap?.portfolio?.products);
  const projects = directory(roadmap?.portfolio?.projects);
  const rows = roadmap?.features ?? [];
  const groups = new Map();
  const parents = new Map();
  const scope = row => [...new Set([products.display(row.product), projects.display(row.project)].filter(Boolean))];
  for (const row of rows) {
    if (row.archived || row.itemLevel !== 'initiative') continue;
    const version = namedSeries(row, ['release', row.project, row.product, ...scope(row), roadmap.project]);
    if (version) parents.set(row.id, { row, version });
  }
  function include(row, version, parent) {
    const key = JSON.stringify([row.product, row.project, version.key]);
    if (!groups.has(key)) groups.set(key, {
      key, version, product: row.product, productName: products.display(row.product),
      scope: scope(row).join(' · ') || roadmap.project, rows: new Map(), titles: new Map(), tagged: false,
    });
    const group = groups.get(key);
    // A version-named initiative can carry the same label as its children.
    // Count the work once, even when its parent is also tagged.
    if (parent) group.rows.delete(parent.id);
    if (parent) group.titles.set(parent.id, summaryTitle(parent.title));
    else group.tagged = true;
    if (!group.rows.has(row.id) && !group.titles.has(row.id)) group.rows.set(row.id, {
      id: row.id, title: summaryTitle(row.title) || row.id, ...changeState(row),
    });
  }
  for (const row of rows) {
    if (row.archived) continue;
    const parent = parents.get(row.itemParent);
    if (parent && sameScope(parent.row, row)) include(row, parent.version, parent.row);
    for (const tag of row.versionTags ?? []) {
      const version = releaseLabel(tag);
      if (version && !row.ambiguous && !row.invalidRecord) include(row, version);
    }
  }
  return [...groups.values()].map(group => ({
    ...group, rows: [...group.rows.values()], titles: [...group.titles.values()],
  })).sort((a, b) => numeric.compare(a.scope || '', b.scope || '') || newest(a.version.key, b.version.key));
}

export function includesVersion(label, filter) {
  return !filter || (!!label && [label.major, label.minor, label.exact].includes(filter));
}

export function versionOptions(groups, packages) {
  const branches = new Map();
  function add(label) {
    if (!label) return;
    const { major, minor, exact } = label;
    if (!branches.has(major)) branches.set(major, new Map());
    if (!minor) return;
    const line = branches.get(major);
    if (!line.has(minor)) line.set(minor, new Set());
    if (exact) line.get(minor).add(exact);
  }
  groups.forEach(group => add(group.version));
  for (const pkg of packages) for (const row of pkg.versions) add(releaseLabel(row.version));
  const sorted = map => [...map.keys()].sort(newest);
  return sorted(branches).flatMap(major => {
    const lines = branches.get(major);
    return [major, ...sorted(lines).flatMap(minor => [minor, ...sorted(lines.get(minor))])];
  });
}
