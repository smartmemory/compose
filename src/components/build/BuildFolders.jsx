import React, { useCallback, useRef, useState } from 'react';
import { cn } from '@/lib/utils.js';
import {
  cleanupWords, conflictWords, factsOf, hookWords, integratedWords, integrateWork, isKept, isOpenWork, nextStep, openItemWords, openWorkWords, resultWords, shortCommit,
  sizeWords, slotWords, stopSlotWait, unprotectedWords, workOf, workState,
} from '../../lib/buildWork.js';
import { openLocalFile } from '../../lib/openLocalFile.js';
import { refreshBuildWork, useBuildWork } from '../../lib/useBuildWork.js';
import PairLink from '../shared/PairLink.jsx';
import RelativeTime from '../vision/shared/RelativeTime.jsx';
import SavedWorkReview from './SavedWorkReview.jsx';

const TONES = {
  busy: 'bg-blue-500/15 border-blue-500/40', wait: 'bg-amber-500/20 border-amber-500/50',
  merged: 'bg-emerald-500/15 border-emerald-500/40', gone: 'bg-slate-500/15 border-slate-500/30',
};

function StateChip({ work }) {
  const { word, tone } = workState(work);
  return <span className={cn('rounded border px-1.5 py-0.5 text-[11px] text-foreground', TONES[tone])}>{word}</span>;
}

/** Folder, commits, checks and clean-up of the attempt a build record is about. Nothing when that attempt had no copy. */
export function BuildCopy({ build, className }) {
  const { work } = useBuildWork({ after: build?.status ?? null });
  const copy = workOf(build, work);
  return copy ? <CopyLine copy={copy} className={className} /> : null;
}

export function CopyLine({ copy, className }) {
  return (
    <div className={cn('text-xs text-muted-foreground [overflow-wrap:anywhere]', className)} data-testid="build-copy">
      <StateChip work={copy} />{' '}
      <span>{[...factsOf(copy), cleanupWords(copy)].filter(Boolean).join(' · ').replace(/\.$/, '')}</span>
      {slotWords(copy) && <p className="mt-1 text-foreground">{slotWords(copy)}</p>}
      {isKept(copy) && copy.reason && <p className="mt-1">{copy.reason}</p>}
      {openItemWords(copy) && <p className="mt-1 text-foreground">{openItemWords(copy)}</p>}
      {unprotectedWords(copy) && <p className="mt-1 text-foreground">{unprotectedWords(copy)}</p>}
      {hookWords(copy) && <p className="mt-1">{hookWords(copy)}</p>}
      {copy.folder && <p className="mt-1">Copy: {copy.path}</p>}
    </div>
  );
}

/** One line for a page that is about something else, or nothing when no copy is open. */
export function BuildFoldersSummary({ onOpen }) {
  const { work, sizes, error } = useBuildWork({ sizes: true });
  const kept = work.filter(isKept);
  if (!kept.length) return error ? <p className="text-xs text-muted-foreground">{error}</p> : null;
  const words = openWorkWords(work, sizes);
  return onOpen
    ? <button type="button" onClick={onOpen} data-testid="build-folders-summary" className="min-h-6 text-left text-xs text-foreground underline decoration-amber-500 underline-offset-2">{words}. See them in Past builds.</button>
    : <p className="text-xs text-foreground" data-testid="build-folders-summary">{words}.</p>;
}

/** More would push the history off the page. What a person can finish now comes first, builds at work last. */
const ROWS_SHOWN = 5;
const urgency = (work) => (!isKept(work) ? 0 : work.refused.integrate === null ? 2 : 1);
const BUTTON = 'inline-flex items-center justify-center rounded border px-2 text-xs disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400';

function FolderRow({ work, sizes, phone, onSaid, onReview }) {
  const [merging, setMerging] = useState(false);
  const [refused, setRefused] = useState(null);
  const [copied, setCopied] = useState(false);
  const sent = useRef(false);
  const button = cn(BUTTON, phone ? 'min-h-11 px-3' : 'min-h-7');
  const name = work.code ?? work.file;
  const kept = isKept(work);
  const approve = work.hold?.kind === 'approval' ? work.hold.commit : null;
  const withoutTests = approve && work.hold.withoutTests;
  const inspect = work.inspectBeforeAction; // an older server cannot compare what was inspected, so its page acts at once as before
  const approvalLabel = inspect ? (withoutTests ? 'Review merge without tests' : 'Review merge') : 'Approve ' + shortCommit(approve) + ' and merge' + (withoutTests ? ' without tests' : '');
  const canMerge = kept && work.refused.integrate === null;
  const conflict = kept && conflictWords(work);

  async function integrate(approved) {
    if (sent.current) return;
    sent.current = true;
    setMerging(true);
    setRefused(null);
    try {
      onSaid(integratedWords(await integrateWork(work, approved), work));
    } catch (error) {
      setRefused(error);
    } finally {
      await refreshBuildWork();
      sent.current = false;
      setMerging(false);
    }
  }
  async function stopWaiting() {
    setRefused(null);
    try { await stopSlotWait(work); } catch (error) { setRefused(error); } finally { await refreshBuildWork(); }
  }
  async function open() {
    setRefused(null);
    const answer = await openLocalFile(work.path);
    if (answer.status !== 'accepted') setRefused(new Error('The folder could not be opened: ' + answer.reason + '. Its place is shown above.'));
  }
  const copy = () => navigator.clipboard?.writeText(work.path).then(() => setCopied(true), () => setCopied(false));

  return (
    <li className="space-y-1.5 border-t border-border py-3 text-xs [overflow-wrap:anywhere]" aria-label={name + ', ' + workState(work).word} data-testid="build-folder" data-work={work.id ?? work.file}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h4 className="font-mono text-[13px] font-medium text-foreground">{name}</h4>
        <StateChip work={work} />
        {work.mode === 'bug' && <span className="rounded bg-rose-500/15 px-1 text-[11px] text-rose-400">bug</span>}
        <span className="ml-auto text-muted-foreground">
          {work.createdAt && <RelativeTime date={work.createdAt} />}
          {work.folder && sizes && <> · {sizeWords(sizes.sizes[work.id])}</>}
        </span>
      </div>
      {(resultWords(work) || cleanupWords(work)) && <p>{[resultWords(work), cleanupWords(work)].filter(Boolean).join(' ')}</p>}
      {slotWords(work) && <p className="text-foreground">{slotWords(work)}</p>}
      {work.reason && kept && <p className="text-foreground"><span className="text-muted-foreground">Why it is kept: </span>{work.reason}</p>}
      {conflict && <p>{conflict}</p>}
      {openItemWords(work) && <p className="text-foreground">{openItemWords(work)}</p>}
      {unprotectedWords(work) && <p className="text-foreground">{unprotectedWords(work)}</p>}
      {hookWords(work) && <p>{hookWords(work)}</p>}
      <p><span className="text-muted-foreground">Next: </span>{nextStep(work)}</p>
      <p className="text-muted-foreground">{factsOf(work).join(' · ')}</p>
      {work.path && <p className="select-all font-mono text-[11px] text-muted-foreground">{work.path}</p>}
      {canMerge && <p className="text-muted-foreground" id={'merge-' + work.id}>{approve ? 'This' : 'A retry'} merges the saved result. No agent runs and no model is called. The checks of the project may run again.</p>}
      {work.phase !== 'unreadable' && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {canMerge && (!approve || withoutTests) && (
            <button type="button" onClick={inspect ? (event) => onReview(work, event.currentTarget, { merge: true }) : () => integrate(null)} disabled={merging} aria-describedby={'merge-' + work.id} aria-label={(inspect ? 'Review merge of ' : 'Retry integration of ') + name}
              className={cn(button, 'border-accent bg-accent/10 text-foreground')}>
              {merging ? 'Merging…' : inspect ? 'Review merge' : 'Retry integration'}
            </button>
          )}
          {canMerge && approve && (
            <button type="button" onClick={inspect ? (event) => onReview(work, event.currentTarget, { merge: true, approve }) : () => integrate(approve)} disabled={merging} aria-describedby={'merge-' + work.id} aria-label={approvalLabel + ' ' + name}
              className={cn(button, withoutTests ? 'border-amber-500 text-foreground' : 'border-accent bg-accent/10 text-foreground')}>
              {merging && !withoutTests ? 'Merging…' : approvalLabel}
            </button>
          )}
          {work.testSlot?.stop && (
            <button type="button" onClick={stopWaiting} aria-label={'Stop waiting for a test slot for ' + name} className={cn(button, 'border-border text-foreground')}>Stop waiting</button>
          )}
          {work.folder && !phone && <button type="button" onClick={open} aria-label={'Open the copy of ' + name} className={cn(button, 'border-border')}>Open</button>}
          {work.folder && <button type="button" onClick={copy} aria-label={'Copy the path of ' + name} className={cn(button, 'border-border')}>{copied ? 'Path copied' : 'Copy path'}</button>}
          {kept && work.refused.discard === null && (
            <button type="button" onClick={(event) => onReview(work, event.currentTarget)} disabled={merging} aria-label={'Discard the build of ' + name}
              className={cn(button, 'ml-auto border-border text-destructive')}>Discard…</button>
          )}
        </div>
      )}
      {refused && (
        <p role="alert" className="text-destructive">{refused.message}{refused.notPaired && <> <PairLink /></>}</p>
      )}
    </li>
  );
}

/**
 * The copies that still take room or need a person: place, size, age, reason and next step, with Open, a merge and Discard. Both start with a review of the copy.
 * Nothing is shown when there is none. `after` reads the list again when it changes.
 */
export default function BuildFolders({ phone = false, after = null, search = '', className }) {
  const { work, sizes, known, error } = useBuildWork({ sizes: true, after });
  const [said, setSaid] = useState(null);
  const [review, setReview] = useState(null);
  const heading = useRef(null);
  const trigger = useRef(null);
  const open = work.filter(isOpenWork);
  const wanted = search.trim().toLowerCase();
  const shown = open.filter((row) => (row.code ?? row.file ?? '').toLowerCase().includes(wanted))
    .sort((a, b) => urgency(b) - urgency(a));
  const [all, setAll] = useState(false);
  const more = shown.length - ROWS_SHOWN;

  // The row of a finished action is gone, and its button with the focus. The heading keeps the place for keyboard and reader.
  const tell = useCallback((words) => { setSaid(words); heading.current?.focus(); }, []);
  const askReview = useCallback((row, button, { merge = false, approve = null } = {}) => {
    trigger.current = button;
    setSaid(null);
    setReview({ work: row, merge, approve });
  }, []);
  const closeReview = useCallback(() => {
    setReview(null);
    setTimeout(() => (trigger.current?.isConnected ? trigger.current : heading.current)?.focus());
  }, []);
  const reviewed = useCallback(({ ok, answer }) => {
    refreshBuildWork();
    if (!ok) return;
    setSaid(review.merge ? integratedWords(answer, review.work) : 'The copy of ' + review.work.code + ' is deleted. Nothing of it was merged.');
    setReview(null);
    setTimeout(() => heading.current?.focus());
  }, [review]);

  if (!open.length && !said && !error && !review) return null;
  return (
    <section aria-label="Build copies" data-testid="build-folders" className={cn('text-foreground', className)}>
      <h3 ref={heading} tabIndex={-1} className="text-xs font-semibold outline-none">Build copies</h3>
      {open.length > 0 && <p className="text-xs text-muted-foreground" data-testid="build-folders-total">{openWorkWords(work, sizes)}{shown.length < open.length && ' · ' + shown.length + ' match the search'}</p>}
      <p aria-live="polite" className="text-xs text-foreground" data-testid="build-folders-said">{said}</p>
      {/* A background reading, tried again by itself: said, but not an interruption. */}
      {error && <p aria-live="polite" className="text-xs text-destructive" data-testid="build-folders-error">{error}{known && ' This is the last state that was read.'}{' '}
        <button type="button" className="underline" onClick={() => refreshBuildWork()}>Read again</button></p>}
      <ul className="mt-2">
        {(all ? shown : shown.slice(0, ROWS_SHOWN)).map((row) => <FolderRow key={row.id ?? row.file} work={row} sizes={sizes} phone={phone} onSaid={tell} onReview={askReview} />)}
      </ul>
      {more > 0 && (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={cn(BUTTON, phone ? 'min-h-11 px-3' : 'min-h-7', 'border-border')}>
          {all ? 'Show fewer' : 'Show ' + more + ' more'}
        </button>
      )}
      {review && <SavedWorkReview {...review} live={work.find((row) => row.id === review.work.id)} onClose={closeReview} onDone={reviewed} />}
    </section>
  );
}
