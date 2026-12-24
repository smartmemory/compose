import React, { useId } from 'react';

// What a retry runs again, as the service worked it out (contracts/build-retry-preview.schema.json).
// Nothing is worked out here: an empty list says so, null says "Unknown".
export function RetryPreview({ preview }) {
  const { why, runAgain, conditional, notRun, kept, invalidated, joins, reopens, notes } = preview;
  return (
    <div className="space-y-3" data-testid="retry-preview">
      <p>{why}</p>
      <Part title="Runs again" steps={runAgain} none="No step runs again." />
      {conditional.length > 0 && <Part title="Runs only if needed" steps={conditional} />}
      <Part title="Kept, does not run again" steps={kept} none="Nothing is kept." />
      <Part title="Results that no longer count" steps={invalidated} none="None." />
      {joins.map(join => <Join key={join.label} join={join} />)}
      {notRun.length > 0 && <Part title="Does not run" steps={notRun} />}
      {reopens.map(entry => (
        <p key={entry.label}>If {entry.label} sends the work back, these run again too: {entry.steps.join(', ')}.</p>
      ))}
      {notes.map(note => <p key={note} className="text-muted-foreground">{note}</p>)}
    </div>
  );
}

function Section({ title, children }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

function Part({ title, steps, none }) {
  return (
    <Section title={title}>
      {!steps ? <p>Unknown. The record of the earlier run cannot be read.</p>
        : steps.length === 0 ? <p>{none}</p>
        : (
          <ul className="mt-0.5 space-y-0.5">
            {steps.map((step, index) => {
              const more = [step.note, step.when, step.why].filter(Boolean).join(', ');
              return <li key={index}><span>{step.label}</span>{more && <span className="text-muted-foreground"> · {more}</span>}</li>;
            })}
          </ul>
        )}
    </Section>
  );
}

function Join({ join }) {
  const rows = [['Has', join.has], ['Still needs', join.needs], ['Goes on without', join.without]].filter(([, steps]) => steps.length > 0);
  return (
    <Section title={`${join.label} brings several steps together`}>
      <dl className="mt-0.5 space-y-0.5">
        {rows.map(([name, steps]) => (
          <div key={name}><dt className="inline text-muted-foreground">{name}: </dt><dd className="inline">{steps.join(', ')}</dd></div>
        ))}
      </dl>
    </Section>
  );
}
