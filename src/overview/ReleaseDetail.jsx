// COMP-V21-3. Inside one package record of the Releases lookup: each destination on its own, and what is proved to be inside.
import React, { useState } from 'react';
import { checksOf, destinationName, outdated, saidSteps, STEPS, wentBackAt } from '../../lib/release-destinations.js';
import { approvalWords, otherFilesWords, otherReleaseFiles, partsWords, verifiedReleaseItems } from '../../lib/release-items.js';
import { checkWords, restoredWords, resultWords, stepWords, thereWords, troubleWords, unseenWords, wentBackWords } from '../lib/releaseWords.js';

export { AT_DESTINATION } from '../../lib/release-destinations.js';

/** The date of the evidence that decided: for a failed step, never that of a success somewhere else, nor of a deployment before. */
export function recordedAt(step) {
  if (!step || step.state === 'not_recorded') return null;
  const at = step.entries.find(entry => entry.basis === 'evidence' && (step.state === 'failed' ? entry.result === 'failed' : !entry.earlier))?.at;
  return dayOf(at);
}

function dayOf(at) {
  return Number.isFinite(Date.parse(at)) ? new Date(at).toLocaleDateString('en-US', {
    day: 'numeric', month: 'short', year: 'numeric',
  }) : null;
}

function Attempt({ step, entry, packaged }) {
  const { at, by, basis, about, note, receipt } = entry;
  const named = [receipt?.commit && 'commit ' + receipt.commit.slice(0, 7), packaged && about === 'commit' && 'names the commit, not this package',
    basis === 'claim' && 'no receipt'].filter(Boolean).join(' · ');
  return <li>
    <small>{[stepWords(step), resultWords(step, entry), dayOf(at) ?? 'time unknown', by ?? 'nobody named'].join(' · ')}</small>
    {step === 'rolled_back' && entry.result === 'passed' && <small>{wentBackWords(entry)}</small>}
    {named && <small>{named}</small>}
    {(receipt?.address || receipt?.line) && <small>{receipt.address ?? receipt.line}</small>}
    {note && <small>{note}</small>}
  </li>;
}

function Destination({ destination, packaged }) {
  const [open, show] = useState(false);
  const name = destinationName(destination), steps = saidSteps(destination);
  const attempts = steps.flatMap(s => s.entries.map(entry => ({ step: s.step, entry })));
  return <>
    {steps.map(step => <div className="release-line" key={step.step}>
      <span>{stepWords(step.step)} at {name}</span>
      <b data-tone={step.state === 'failed' ? 'check' : undefined}>{thereWords(step, packaged)}</b>
    </div>)}
    <Tried destination={destination} packaged={packaged} />
    {!!attempts.length && <button type="button" className="ghost" aria-expanded={open} onClick={() => show(!open)}>
      {open ? 'Hide' : 'Show'} attempts at {name}
    </button>}
    {open && <ul aria-label={'Attempts at ' + name}>{attempts.map(({ step, entry }, i) =>
      <Attempt key={i} step={step} entry={entry} packaged={packaged} />)}</ul>}
  </>;
}

/** What was tried there, and whether going back brought the service back. Said without opening the attempts. */
function Tried({ destination, packaged }) {
  const checks = checksOf(destination, packaged), back = wentBackAt(destination);
  return <>
    {!!checks.length && <small>{checks.map((c, i) => <React.Fragment key={String(c.check)}>
      {i > 0 && ' · '}<span data-tone={c.state === 'failed' ? 'check' : undefined}>{checkWords(c)}</span></React.Fragment>)}</small>}
    {back && <small>{wentBackWords(back)}</small>}
    {back && <small className={back.recheck?.state === 'passed' ? undefined : 'caution'}>{restoredWords(back)}</small>}
  </>;
}

/** What went wrong with this package and where, beside its name: a closed line that only says In use would hide it. */
export function Trouble({ row }) {
  const words = (row.destinations ?? []).flatMap(d => troubleWords(d, Boolean(row.fingerprint)));
  return words.length ? <small className="caution">{words.join(' · ')}</small> : null;
}

/** A step nobody recorded is named, so its absence is never read as done. An older reading may not know a step at all. */
export function Missing({ row }) {
  const known = new Set(row.steps.filter(s => s.state !== 'not_recorded' || outdated(s)).map(s => s.step));
  const missing = STEPS.filter(step => !known.has(step));
  return missing.length ? <small>Not recorded: {missing.map(stepWords).join(', ')}.</small> : null;
}

export function Destinations({ row }) {
  if (!row.destinations?.length) return null;
  const unseen = unseenWords(row.destinations.flatMap(d => checksOf(d, Boolean(row.fingerprint))));
  return <>
    {row.destinations.map(d => <Destination key={d.environment ?? ''} destination={d} packaged={Boolean(row.fingerprint)} />)}
    {unseen && <small>{unseen}</small>}
  </>;
}

/** The one roadmap row of the same project and code. Two rows, or a broken one, name nothing. */
function rowOf(item, roadmap) {
  const found = (roadmap?.features ?? []).filter(row => !row.ambiguous && !row.invalidRecord &&
    (row.project ?? roadmap.project) === item.project &&
    (row.code === item.feature || row.id === item.feature || row.id === item.project + ':' + item.feature));
  return found.length === 1 ? found[0] : null;
}

/** Openly beside the proved changes. They hold nothing back. */
function OtherFiles({ others }) {
  if (!others?.total) return others && <small>{otherFilesWords(others)}.</small>;
  const more = others.total - others.names.length;
  return <details><summary><small>{otherFilesWords(others)}</small></summary>
    <ul aria-label="Files no listed review covers">{others.names.map(name => <li key={name}><code>{name}</code></li>)}</ul>
    {more > 0 && <small>{more} more, not named in the record.</small>}</details>;
}

export function Contents({ row, roadmap, product, workspaceId }) {
  if (!row.fingerprint) return null;
  const items = verifiedReleaseItems(row, workspaceId);
  const saved = row.steps.find(s => s.step === 'packed')?.entries.some(e => e.receipt?.itemization);
  if (!items.length) return saved
    ? <small className="caution">The saved list of changes does not match this package record. Nothing in it counts as proved.</small>
    : <small>Contents unknown. No change is proved to be in this package.</small>;
  const matched = items.map(item => ({ item, plan: rowOf(item, roadmap) }));
  const listed = matched.filter(({ plan }) => !product || plan?.product === product);
  const left = matched.length - listed.length;
  return <>
    <small>Proved in this package</small>
    <ul aria-label="Changes proved in this package">{listed.map(({ item, plan }) =>
      <li key={[item.project, item.feature, item.repository, item.reviewed, item.checksum].join(':')}>
        <span title={item.feature}>{plan?.title || item.feature}</span>
        <small>{item.project} · {item.repository} · filed revision {item.revision.slice(0, 7)} · reviewed {item.reviewed.slice(0, 7)} · landed {item.landed.slice(0, 7)} · {partsWords(item.parts)}</small>
        {item.approval && <small className="caution">{approvalWords(item.approval)}</small>}
      </li>)}</ul>
    {!!left && <small>{left} proved {left === 1 ? 'change is' : 'changes are'} of another product or not matched in this roadmap.</small>}
    <OtherFiles others={otherReleaseFiles(row, workspaceId)}/>
    <small>Other changes are unknown. This says nothing about any destination.</small>
  </>;
}
