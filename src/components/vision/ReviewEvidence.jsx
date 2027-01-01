/**
 * ReviewEvidence: what is under review and what landed (COMP-ROOM-REVIEW 061, 101, B-VA). For the feature in focus, or
 * for all open work with the most severe finding first. Backed by GET /api/review-evidence. Read only. What cannot be
 * read says "unavailable", and what nobody recorded says so. Neither is ever shown as "0 findings".
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge.jsx';
import { wsFetch } from '../../lib/wsFetch.js';
import EntityLink from '../shared/EntityLink.jsx';
import { countOf, landingWords, whenWords } from '../../lib/reviewWords.js';
import { Landing, Missing, Part, Repositories, Reviews, Severity, Tests } from './review/VersionParts.jsx';
import VersionCompare from './review/VersionCompare.jsx';

// ---------------------------------------------------------------- 1. reading
/** null while asking, { answer }, { projects } that share the name, or { failed: true } after. Asked again when the window gets the focus back. */
function useReviewEvidence(featureCode) {
  const [state, setState] = useState(null);
  const asked = useRef(0);
  const read = useCallback(async () => {
    const mine = ++asked.current;
    let next;
    try {
      const res = await wsFetch('/api/review-evidence' + (featureCode ? `?featureCode=${encodeURIComponent(featureCode)}` : ''));
      const answer = await res.json();
      const projects = Array.isArray(answer?.projects) ? answer.projects : null;
      if (!projects && (!res.ok || !Array.isArray(answer?.items))) throw new Error(answer?.error || `HTTP ${res.status}`);
      next = projects ? { featureCode, projects } : { featureCode, answer };
    } catch (error) {
      console.warn('[ReviewEvidence] the review record could not be read:', error.message);
      next = { featureCode, failed: true };
    }
    if (mine === asked.current) setState(next);
  }, [featureCode]);
  useEffect(() => {
    read();
    window.addEventListener('focus', read);
    return () => { asked.current++; window.removeEventListener('focus', read); };
  }, [read]);
  return [state?.featureCode === featureCode ? state : null, read];
}

// ---------------------------------------------------------------- 2. one work
function Compare({ item }) {
  const [open, setOpen] = useState(false);
  if (item.versions.length < 2) return <p className="text-muted-foreground">Only one version was handed in so far.</p>;
  if (!open) return <button type="button" className="rounded border border-border px-2 py-1" onClick={() => setOpen(true)}>Compare two versions</button>;
  return <VersionCompare work={item.work} versions={item.versions} />;
}

function WorkEvidence({ item }) {
  const { version } = item;
  if (!version) return <p className="text-muted-foreground">No version was handed in for review yet. What changed so far is not known here.</p>;
  return (
    <>
      <p className="text-muted-foreground">
        Handed in {whenWords(version.handedInAt)} · author {version.authors?.join(', ') || 'unknown'}
      </p>
      <Part title="Changes"><Repositories repositories={version.repositories} /></Part>
      <Part title="Findings" testid="review-findings"><Reviews reviews={item.reviews} /></Part>
      <Part title="Tests that ran" testid="review-tests"><Tests tests={version.tests} required={item.requiredTests} /></Part>
      {(!item.landed || item.missing.length > 0) && <Part title={item.landed ? 'Required, without a passing run' : 'Still missing'} testid="review-missing-list"><Missing missing={item.missing} /></Part>}
      <Part title="Versions"><Compare item={item} /></Part>
      <Part title="Landed" testid="review-landing"><Landing version={version} /></Part>
    </>
  );
}

function landedWords({ version, missing }) {
  const words = landingWords(version.landing.state);
  return missing.length ? `${words}, ${countOf(missing.length, 'required test')} without a passing run` : words;
}

function Summary({ item }) {
  const { version } = item;
  return (
    <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1">
      {item.severity && <Severity level={item.severity} />}
      <span className="min-w-0 break-words text-sm font-medium">{item.title}</span>
      {item.features.map(code => <EntityLink key={code} kind="feature" id={code} className="text-[10px]" />)}
      {version && <Badge variant="outline" className="text-[10px]">Version {version.number}</Badge>}
      {version && <span className="text-muted-foreground">
        {item.landed ? landedWords(item) : item.missing.length ? `${countOf(item.missing.length, 'check')} missing` : 'nothing missing'}
      </span>}
    </summary>
  );
}

function Work({ item, startOpen }) {
  return (
    <li>
      <details open={startOpen} className="rounded border border-border p-2" data-testid="review-work">
        <Summary item={item} />
        <div className="mt-2"><WorkEvidence item={item} /></div>
      </details>
    </li>
  );
}

// ---------------------------------------------------------------- 3. the panel
/** Only Compose's own work record was read (lib/review-view.js). Another record can know of a landing, so this never speaks for it. */
function emptyWords({ recorded }, featureCode) {
  if (!recorded) return 'Compose has no work record of its own for this project, so which versions are under review is unknown here. A landing recorded elsewhere stands on Monitor and Day.';
  return featureCode
    ? `Compose's own work record has nothing for ${featureCode}, so its reviews are unknown here. A landing recorded elsewhere stands on Monitor and Day.`
    : 'No version is recorded as handed in for review.';
}

function Body({ state, featureCode }) {
  if (!state) return <p role="status" className="text-muted-foreground">Reading what is under review…</p>;
  if (state.failed) return <p className="text-destructive">Reviews and landings are unavailable. Nothing is known about findings right now.</p>;
  if (state.projects) return <p className="text-muted-foreground">Several projects have an item with this name: {state.projects.join(', ')}. It is not clear whose reviews to show.</p>;
  const { answer } = state;
  if (!answer.items.length) return <p className="text-muted-foreground">{emptyWords(answer, featureCode)}</p>;
  return (
    <>
      <ul className="space-y-2">{answer.items.map((item, i) => <Work key={item.work} item={item} startOpen={i === 0} />)}</ul>
      {answer.more > 0 && <p className="mt-2 text-muted-foreground">{answer.more} more are not listed. Focus a feature to see its work.</p>}
    </>
  );
}

export default function ReviewEvidence({ featureCode = null }) {
  const [state, read] = useReviewEvidence(featureCode);
  return (
    <section className="border-b border-border px-3 py-2 text-xs" data-testid="review-evidence" aria-label="Work under review">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-sm font-semibold">Work under review</h3>
        <span className="text-muted-foreground">{featureCode ?? 'All work, most severe first'}</span>
        <button type="button" className="ml-auto text-[11px] text-muted-foreground hover:text-foreground" onClick={read}
          title="Read again" aria-label="Read the work under review again">↻</button>
      </div>
      <Body state={state} featureCode={featureCode} />
    </section>
  );
}
