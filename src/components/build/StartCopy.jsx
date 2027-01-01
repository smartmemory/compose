import React, { useEffect, useState } from 'react';
import { countWords, fetchWorkStart, shortCommit } from '../../lib/buildWork.js';

const DRAFTS_SHOWN = 8;

/** What a start would use now. `null` while it is read, `{state: 'unknown'}` when it could not be. Asked again for each question. */
export function useWorkStart(question) {
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    setAnswer(null);
    if (!question) return undefined;
    let current = true;
    fetchWorkStart(question.mode).then(
      (said) => { if (current) setAnswer(said); },
      (error) => {
        console.warn('[build] what a start would use could not be read:', error.message);
        if (current) setAnswer({ state: 'unknown' });
      },
    );
    return () => { current = false; };
  }, [question]);
  return answer;
}

/** The files that stay behind: how many, and which when somebody wants to know. */
function LeftBehind({ drafts, settings }) {
  const more = drafts ? drafts.count - Math.min(DRAFTS_SHOWN, drafts.files.length) : 0;
  return (
    <>
      {!drafts ? null : drafts.count === 0
        ? <span className="block">Every change in the project is committed, so nothing stays behind.</span>
        : (
          <span className="block">
            <strong className="font-medium text-foreground">Not in the copy: {countWords(drafts.count, 'file')} with changes that are not committed.</strong>{' '}
            They stay where they are. Commit them first if the build needs them.
            <span className="mt-1 block font-mono text-xs">
              {drafts.files.slice(0, DRAFTS_SHOWN).map((name) => <span key={name} className="block">{name}</span>)}
              {more > 0 && <span className="block font-sans">and {more} more</span>}
            </span>
          </span>
        )}
      {settings.length > 0 && <span className="block">Local settings are not copied: {settings.join(', ')}. A check that needs them can fail.</span>}
    </>
  );
}

/**
 * What the start does with the project, before anybody agrees to it. The inline variant also stands inside the text of a question.
 * `start` from useWorkStart, `code` the item, `goesOn` when an earlier run is continued, `each` when several items are built.
 */
export function StartCopy({ start, code = null, goesOn = false, each = false, compact = false }) {
  if (!start) return <span role="status" className="block text-muted-foreground">Reading what the build would use…</span>;
  if (start.state === 'held') return <span role="alert" className="block text-destructive" data-testid="start-copy">{start.why}</span>;
  if (start.state === 'unknown') {
    return <span role="status" className="block text-muted-foreground" data-testid="start-copy">What the build would use could not be read just now. The build works in its own copy of the project. The start checks everything itself once more.</span>;
  }
  const kept = start.kept.filter((row) => row.code === code);
  const continues = goesOn && kept.length > 0;
  const description = (
    <>
      <span className="block">
        {continues ? 'The build goes on in the copy it already has.'
          : (each ? 'Each build works in its own copy of ' : 'The build works in its own copy of ') + start.name + ', made from the last commit of '}
        {!continues && <><strong className="font-medium text-foreground">{start.branch}</strong> ({shortCommit(start.base)} {start.subject}).</>}{' '}
        Your own files do not change while it runs.
      </span>
      <span className="block">
        When the run has ended and its checks passed, the result is merged into <strong className="font-medium text-foreground">{start.branch}</strong> and the copy is deleted.
        If something stands in the way, the copy stays and Past builds says why.
      </span>
    </>
  );
  const shared = (
      <span className="block">Ports, databases and other services are shared. A server that already runs shows your own files, not the copy.</span>
  );
  const previous = (
    <>
      {!continues && kept.length > 0 && (
        <span className="block">{countWords(kept.length, 'earlier build')} of {code} {kept.length === 1 ? 'is' : 'are'} kept and not merged. This start does not contain that work. You find it in Past builds.</span>
      )}
    </>
  );
  if (compact && !continues) {
    const clean = start.drafts?.count === 0 && !start.settings.length;
    return (
      <div className="space-y-2 text-sm text-muted-foreground" data-testid="start-copy">
        <div>
          <strong className="font-medium text-foreground">Private copy · {start.name}</strong>
          <span className="block"><code>{shortCommit(start.base)}</code> · {start.subject}</span>
          <span className="block">Merge into <strong className="text-foreground">{start.branch}</strong> after checks · Services shared</span>
        </div>
        {!clean && <LeftBehind drafts={start.drafts} settings={start.settings} />}
        {previous}
        <details>
          <summary className="cursor-pointer font-medium text-foreground">How the copy works</summary>
          <div className="mt-2 space-y-2">
            {description}
            {clean && <LeftBehind drafts={start.drafts} settings={start.settings} />}
            {shared}
          </div>
        </details>
      </div>
    );
  }
  return (
    <span className="block space-y-2 text-muted-foreground" data-testid="start-copy">
      {description}
      {!continues && <LeftBehind drafts={start.drafts} settings={start.settings} />}
      {previous}
      {shared}
    </span>
  );
}
