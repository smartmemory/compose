/**
 * ReleaseRecord: what happened to each exact version, and which one can be gone back to (COMP-ROOM-REVIEW, B-RV; A11 G1, G2).
 * Backed by GET /api/release-record. It only shows: nothing here publishes, deploys or rolls back.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge.jsx';
import { wsFetch } from '../../lib/wsFetch.js';
import { whenWords } from '../../lib/reviewWords.js';
import { goBackWords, receiptRows, stateWords, stepWords, versionLine, versionWords } from '../../lib/releaseWords.js';

const muted = 'text-muted-foreground';
const DOT = { recorded: 'bg-emerald-500', failed: 'bg-destructive', claimed: 'border border-amber-400', only_here: 'bg-amber-400', not_recorded: 'border border-border' };

// ---------------------------------------------------------------- 1. reading
/** null while asking, { answer } or { failed } with the reason after. Asked again when the window gets the focus back. */
function useReleaseRecord() {
  const [state, setState] = useState(null);
  const asked = useRef(0);
  const read = useCallback(async () => {
    const mine = ++asked.current;
    let next;
    try {
      const res = await wsFetch('/api/release-record');
      const answer = await res.json();
      if (!res.ok || !Array.isArray(answer?.packages)) throw new Error(answer?.error || `HTTP ${res.status}`);
      next = { answer };
    } catch (error) {
      console.warn('[ReleaseRecord] the release record could not be read:', error.message);
      next = { failed: true };
    }
    if (mine === asked.current) setState(next);
  }, []);
  useEffect(() => {
    read();
    window.addEventListener('focus', read);
    return () => { asked.current++; window.removeEventListener('focus', read); };
  }, [read]);
  return [state, read];
}

// ---------------------------------------------------------------- 2. one step
function Receipt({ entry }) {
  const rows = receiptRows(entry.receipt);
  if (!rows.length) return <p className={muted}>{entry.basis === 'claim' ? 'There is no receipt for this.' : entry.by === 'Git' ? 'Read from Git now.' : 'No more is recorded.'}</p>;
  return (
    <details data-testid="release-receipt">
      <summary className="cursor-pointer underline">Open receipt</summary>
      <dl className="mt-1 grid gap-x-3 gap-y-1 sm:grid-cols-[8rem_1fr]">
        {rows.map(([name, value]) => <React.Fragment key={name}><dt className={muted}>{name}</dt><dd className="min-w-0 break-all font-mono">{value}</dd></React.Fragment>)}
      </dl>
    </details>
  );
}

const RESULT = { reviewed: ['No open findings', 'Findings open'], checks: ['Passed', 'Failed'], read_back: ['Answered as expected', 'Not the expected version'] };
const resultWords = (step, { result, basis }) => (basis === 'claim' ? `Claimed: ${result === 'failed' ? 'failed' : 'done'}` : (RESULT[step] ?? ['Done', 'Failed'])[result === 'failed' ? 1 : 0]);

function Entry({ step, entry, packaged }) {
  const { result, at, by, environment, local, note, to, about } = entry;
  return (
    <li className="border-t border-border py-2 first:border-t-0" data-testid="release-entry">
      <p><span className={result === 'failed' ? 'font-medium text-destructive' : 'font-medium'}>{resultWords(step, entry)}</span>
        <span className={muted}> · {at ? whenWords(at) : 'time unknown'} · {by ?? 'nobody named'}{environment ? ` · ${environment}` : ''}</span></p>
      {to && <p>Went back to {versionLine({ ...to, fingerprint: null }).replace(', no package recorded', '')}.</p>}
      {local && step === 'deployed' && <p className="text-amber-400">On this computer only. Not a real deployment.</p>}
      {packaged && about === 'commit' && ['deployed', 'installed', 'served', 'read_back', 'rolled_back'].includes(step) && <p className={muted}>This names the commit, not this package.</p>}
      {note && <p className={`break-words ${muted}`}>{note}</p>}
      <Receipt entry={entry} />
    </li>
  );
}

function Steps({ version }) {
  const [open, setOpen] = useState(null);
  const chosen = version.steps.find(s => s.step === open);
  return (
    <>
      <ol className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-5" aria-label="Steps of this version">
        {version.steps.map(s => (
          <li key={s.step}>
            <button type="button" disabled={!s.entries.length} aria-expanded={s.entries.length ? open === s.step : undefined} data-testid={`release-step-${s.step}`}
              onClick={() => setOpen(open === s.step ? null : s.step)}
              className={`flex h-full w-full items-start gap-2 rounded border p-2 text-left ${open === s.step ? 'border-foreground' : 'border-border'}`}>
              <span aria-hidden="true" className={`mt-1 h-2 w-2 shrink-0 rounded-full ${DOT[s.state] ?? DOT.not_recorded}`} />
              <span className="min-w-0"><span className="block font-medium">{stepWords(s.step)}</span>
                <span className={`block ${s.state === 'failed' ? 'text-destructive' : muted}`}>{stateWords(s)}</span></span>
            </button>
          </li>
        ))}
      </ol>
      {chosen && <ul className="mt-2 rounded border border-border px-2" aria-label={stepWords(chosen.step)}>
        {chosen.entries.map((entry, i) => <Entry key={i} step={chosen.step} entry={entry} packaged={Boolean(version.fingerprint)} />)}
      </ul>}
    </>
  );
}

// ---------------------------------------------------------------- 3. versions
function Version({ version, first, candidate, inUse }) {
  const words = versionWords(version);
  const goneBackFrom = !version.running && !inUse && version.steps.some(s => s.step === 'rolled_back' && s.entries.some(e => e.result === 'passed'));
  return (
    <li>
      <details open={first} className="rounded border border-border p-2" data-testid="release-version">
        <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium">{words.number}</span>
          <span className={muted}><span title={version.commit ?? undefined}>{words.commit}</span> · <span title={version.fingerprint ?? undefined}>{words.package}</span></span>
          {candidate && <Badge variant="outline" className="text-[10px]">{goneBackFrom ? 'Newest version, gone back from' : 'Current candidate'}</Badge>}
          {inUse && !version.running && <Badge variant="secondary" className="text-[10px]">In use</Badge>}
          {version.running && <Badge variant="secondary" className="text-[10px]">Running now</Badge>}
        </summary>
        <div className="mt-2"><Steps version={version} /></div>
      </details>
    </li>
  );
}

function GoBack({ target }) {
  if (!target) return <p className={muted} data-testid="release-go-back">Version to go back to: not known. No earlier version is recorded as working where the current one runs.</p>;
  return <p data-testid="release-go-back">Version to go back to: <strong>{versionLine({ ...target, fingerprint: null }).replace(', no package recorded', '')}</strong>. <span className={muted}>{goBackWords(target)}</span></p>;
}

function Package({ entry, titled }) {
  return (
    <section className="mt-3 first:mt-0" data-testid="release-package">
      {titled && <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{entry.name ?? 'Name of the package unknown'}</h4>}
      <ul className="space-y-2">{entry.versions.map((version, i) => <Version key={version.id} version={version} first={i === 0} candidate={version.id === entry.candidate} inUse={version.id === entry.inUse} />)}</ul>
      {entry.more > 0 && <p className={`mt-2 ${muted}`}>{entry.more} older not listed.</p>}
      <div className="mt-2"><GoBack target={entry.goBackTo} /></div>
    </section>
  );
}

// ---------------------------------------------------------------- 4. the panel
function Running({ running }) {
  if (!running) return <p className={muted} data-testid="release-running">Which version of Compose answers here is unknown.</p>;
  if (running.source === 'package') return <p data-testid="release-running">Compose answers here as {versionLine(running)}.</p>;
  const { number, commit } = versionWords(running);
  return <p data-testid="release-running">Compose answers here as {number}, {commit}. It runs from its source folder, not from a package, so this start is in no release record.</p>;
}

function Body({ state }) {
  if (!state) return <p role="status" className={muted}>Reading the release record…</p>;
  if (state.failed) return <p className="text-destructive">The release record is unavailable. Nothing is known about releases right now.</p>;
  const { packages, running } = state.answer;
  return (
    <div className="space-y-2">
      <Running running={running} />
      {packages.length ? packages.map(entry => <Package key={entry.name} entry={entry} titled={Boolean(entry.name)} />) : <p className={muted}>No version is recorded yet.</p>}
      <p className={muted}>A release is complete only after the deployed version was read back.</p>
    </div>
  );
}

export default function ReleaseRecord() {
  const [state, read] = useReleaseRecord();
  return (
    <section className="border-b border-border px-3 py-2 text-xs" data-testid="release-record" aria-label="Release record">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">Release record</h3>
        <button type="button" className="ml-auto text-[11px] text-muted-foreground hover:text-foreground" onClick={read}
          title="Read again" aria-label="Read the release record again">↻</button>
      </div>
      <Body state={state} />
    </section>
  );
}
