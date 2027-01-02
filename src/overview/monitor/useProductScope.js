// Resolve the product once for both the project summary and detailed charts.
// A failed or ambiguous selection must never widen Activity to the workspace.
import { useMemo } from 'react';
import { noRoadmapYet } from '../../lib/roadmapStart.js';
import { productFilter, roadmapGaps } from './productDirectory.js';
import { portfolio, scopeGroups } from './portfolio.js';

export function useProductScope({ read, roadmap, selection, workspaceId, period }) {
  const { features, portfolio: registry, error, status } = roadmap ?? {};
  const groups = useMemo(() => portfolio(read, features, workspaceId, registry, period),
    [read, features, workspaceId, registry, period]);
  const filter = useMemo(() => productFilter(groups, registry?.products, selection.product),
    [groups, registry, selection.product]);
  const gaps = useMemo(() => features ? roadmapGaps(registry, features) : [], [registry, features]);
  // Before the first links arrive, records stand under the wrong product. A later refresh keeps the last features.
  const loading = !features && status === 'reading';
  const pending = loading && !!selection.product;
  const unavailable = !features && status === 'unread' && !noRoadmapYet(error);
  const blocked = pending || !!filter.ambiguous || !!(unavailable && selection.product);
  const product = filter.ambiguous ? selection.product : filter.id;
  const state = selection.status;
  const visible = useMemo(() => blocked ? [] : scopeGroups(groups, { product, status: state }),
    [groups, product, state, blocked]);
  // Activity needs the same resolved links even when all products are visible.
  const records = useMemo(() => visible.flatMap(g => g.rows), [visible]);
  return { groups, visible, records, gaps, filter, loading, pending, unavailable, blocked, product };
}
