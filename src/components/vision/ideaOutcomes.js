import { indexRoadmap } from '../../../lib/fluid/idea-reconciliation.js';
import { ideaState } from './ideaMetrics.js';
import { featureHref } from './ideaLinks.js';

const reasons = {
  missing: 'Missing from roadmap',
  ambiguous: 'Multiple matches',
  reference: 'Reference only',
  disputed: 'Check ownership or status',
  'source differs': 'Links to another idea',
};

// Match only the owning workspace. Never search combined peers by short code.
export function ideaOutcomes(ideas, roadmap, data) {
  if (!roadmap?.workspace || roadmap.workspace !== data?.workspace ||
      !!roadmap.portfolio !== !!data.portfolio || !Array.isArray(data.features)) return null;
  const lookup = indexRoadmap(data);
  return ideas.filter(idea => ideaState(idea) === 'Promoted').map(idea => {
    const { promotedTo: code, promotedProject: project } = idea;
    const row = { idea, target: project && code ? project + ':' + code : code };
    if (!code) return { ...row, reason: 'No recorded link' };
    if (roadmap.portfolio && !project) return { ...row, reason: 'Project unverified' };
    const match = lookup(row.target, idea.id);
    if (match.state !== 'found') return { ...row, reason: reasons[match.state] };
    const prefix = project ? project + ':' : '';
    if (!match.id.startsWith(prefix)) return { ...row, reason: 'Project differs' };
    const href = featureHref(roadmap, match.id.slice(prefix.length), project);
    return { ...row, href, target: match.id, status: match.status,
      reason: match.linked ? null : 'No link back' };
  });
}
