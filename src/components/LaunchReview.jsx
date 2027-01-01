import React from 'react';

const inUse = ({ used, max }, what) => ` ${used} of ${max} places for ${what} ${used === 1 ? 'is' : 'are'} in use.`;

/** Where it will run and which limits count, before anything starts. A number nobody read is left out. */
function Where({ machine, limits }) {
  const wave = limits?.wave;
  return <p data-testid="launch-where">Runs on this computer ({machine}).
    {limits && inUse(limits, 'jobs')}
    {wave && Number.isInteger(wave.running) && inUse({ used: wave.running, max: wave.max }, 'wave steps')}
    {' '}The launcher checks the seat&apos;s allowance and the day budget at the start and says so if one is used up.</p>;
}

/** The reading the host's reservation was checked against. An estimate up to the next reading, never a promise. */
function Capacity({ capacity }) {
  const { evaluatedAt, slots, used, requested, nextCharge, afterNext, manualReserve, overshootPossible } = capacity;
  return <div data-testid="launch-capacity" className="rounded border border-border p-2">
    <span className="block font-semibold">Capacity at preview</span>
    <p>{used} of {slots} places taken. This start asks for {requested}.</p>
    <p>Estimate for the next reading, from the reading of <time dateTime={evaluatedAt}>{new Date(evaluatedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</time>:
      {' '}{afterNext} quota points left after an expected use of {nextCharge}. Manual reserve: {manualReserve} points.</p>
    {overshootPossible && <p>Work already running can still go past the reserve after this start.</p>}
  </div>;
}

export default function LaunchReview({ words, recorded = false }) {
  const { review, revision, briefSha256, prerequisites } = words ?? {};
  if (!review && !briefSha256) return null;
  return <div className="space-y-1 text-xs break-words">
    {!recorded && words.machine && <Where machine={words.machine} limits={words.limits} />}
    {!recorded && words.capacity && <Capacity capacity={words.capacity} />}
    {review && <>
      {review.overlaps.length > 0 && <div className="rounded border border-amber-500 p-2">
        <strong>Shared work at preview · advisory</strong>
        {review.overlaps.map(({ id, shared }) => <p key={id}>{id} · {shared.join(', ')}</p>)}
      </div>}
      <details>
        <summary>{recorded ? 'Reviewed plan' : 'Plan'} · {review.prerequisites.length} prerequisites ·{' '}
          {review.people.length} people · {review.files.length} files</summary>
        {review.prerequisites.map(({ id, status }) => <p key={id}>{id} · {status}</p>)}
        {!!review.people.length && <p>People · {review.people.join(', ')}</p>}
        {!!review.files.length && <p>Files · {review.files.join(', ')}</p>}
        <p className="break-all">Roadmap revision · <code>{revision}</code></p>
      </details>
    </>}
    {!review && prerequisites && <p>{prerequisites.length} prerequisites
      {prerequisites.length > 0 && ' · ' + prerequisites.map(p => p.id + ' ' + p.status).join(', ')}</p>}
    {!recorded && briefSha256 && <details className="break-all">
      <summary>Brief version · {briefSha256.slice(0, 12)}</summary>
      <code>SHA-256 {briefSha256}</code>
      <p>Changes before launch require a new preview.</p>
    </details>}
  </div>;
}
