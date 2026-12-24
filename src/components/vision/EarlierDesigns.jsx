import React from 'react';

/**
 * EarlierDesigns — the completed designs a newer one took the place of, readable but not editable.
 *
 * Shown on the start page of the design view and above a running conversation, so a person who starts a new
 * design still finds what was decided before, and why.
 *
 * Props:
 *   designs        completed designs, newest first
 *   renderMessage  (message, index) => node, the same bubble the conversation uses
 */

const dayOf = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
};

function titleOf(design) {
  const name = design.scope === 'feature' && design.featureCode ? `Design of ${design.featureCode}` : 'Product design';
  const day = dayOf(design.completedAt || design.createdAt);
  return day ? `${name}, ${day}` : name;
}

function Decision({ decision }) {
  const option = decision.selectedOption || {};
  return (
    <li className="space-y-0.5">
      <div className="text-muted-foreground">{decision.question}</div>
      <div className={decision.superseded ? 'line-through text-muted-foreground' : 'font-medium text-foreground'}>
        {option.title || option.id}
      </div>
      {decision.superseded && <div className="text-muted-foreground">Changed later</div>}
      {Array.isArray(option.bullets) && option.bullets.length > 0 && (
        <ul className="list-disc pl-4 text-muted-foreground">
          {option.bullets.map((bullet, i) => <li key={i}>{bullet}</li>)}
        </ul>
      )}
      {decision.comment && <div className="text-foreground">Reason: {decision.comment}</div>}
    </li>
  );
}

function EarlierDesign({ design, renderMessage }) {
  return (
    <details className="rounded border border-border px-3 py-2" data-testid="earlier-design">
      <summary className="cursor-pointer text-foreground">
        {titleOf(design)}, {design.decisions.length} {design.decisions.length === 1 ? 'decision' : 'decisions'}
      </summary>
      <div className="pt-2 space-y-3">
        {design.decisions.length > 0
          ? <ul className="space-y-2">{design.decisions.map((decision, i) => <Decision key={i} decision={decision} />)}</ul>
          : <p className="text-muted-foreground">No decision was made in this design.</p>}
        {design.document && (
          <details>
            <summary className="cursor-pointer text-muted-foreground">Document</summary>
            <div className="pt-2 whitespace-pre-wrap text-foreground">{design.document}</div>
          </details>
        )}
        {design.messages.length > 0 && (
          <details>
            <summary className="cursor-pointer text-muted-foreground">Conversation</summary>
            <div className="pt-2 space-y-3">{design.messages.map(renderMessage)}</div>
          </details>
        )}
      </div>
    </details>
  );
}

export default function EarlierDesigns({ designs, renderMessage, className = '' }) {
  if (!designs?.length) return null;
  return (
    <details className={`text-[11px] text-left ${className}`} data-testid="earlier-designs">
      <summary className="cursor-pointer font-medium text-foreground">Earlier designs ({designs.length})</summary>
      <div className="mt-2 space-y-2 max-h-[45vh] overflow-y-auto">
        {designs.map(design => <EarlierDesign key={design.id} design={design} renderMessage={renderMessage} />)}
      </div>
    </details>
  );
}
