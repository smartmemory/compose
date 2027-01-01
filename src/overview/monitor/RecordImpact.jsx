import React, { useMemo } from 'react';
import { ArrowRight, GitFork } from 'lucide-react';
import { directDependents } from './impact.js';
import './recordImpact.css';

const name = row => row.title || row.code || row.id;

// A compact reading for the question itself. Keep long plan descriptions in the record.
export function ImpactSummary({ paths }) {
  const [{ target, others }] = paths;
  const short = row => name(row).length <= 72 ? name(row) : row.code || row.id;
  return <small className="mon-impact-summary">
    Needed for <strong>{short(target)}</strong>
    {paths.length > 1 ? ' and ' + (paths.length - 1) + ' more' :
      others.length === 1 ? ' · Also needs ' + short(others[0]) :
        others.length > 1 && ' · ' + others.length + ' other prerequisites'}
  </small>;
}

function Target({ target, others, visit, focus }) {
  return <div className="mon-dependency">
    <div>
      <strong>{name(target)}</strong>
      <small>{target.id}</small>
      {!!others.length && <span>Also needs {others.slice(0, 2).map(name).join(' and ')}
        {others.length > 2 && ` + ${others.length - 2} more`}</span>}
    </div>
    <button type="button" data-focus={focus + target.id} aria-label={`View path to ${name(target)} · ${target.id}`}
      onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        visit(target.id);
      }}>
      View path <ArrowRight aria-hidden="true" />
    </button>
  </div>;
}

// Only inspect the plan for an open, explicitly linked record. The question
// and the team’s other holds have their own evidence and remain independent.
export function RecordImpact({ features, feature, visit, focus }) {
  const paths = useMemo(() => directDependents(features, feature), [features, feature]);
  if (!paths.length) return null;
  const show = path => <Target key={path.target.id} {...path} visit={visit} focus={focus} />;
  return <section className="mon-impact" aria-label="Direct roadmap dependencies">
    <div className="mon-needed"><GitFork size={14} aria-hidden="true" />Needed for</div>
    {paths.slice(0, 2).map(show)}
    {paths.length > 2 && <details>
      <summary>{paths.length - 2} more {paths.length === 3 ? 'target' : 'targets'}</summary>
      {paths.slice(2).map(show)}
    </details>}
  </section>;
}
