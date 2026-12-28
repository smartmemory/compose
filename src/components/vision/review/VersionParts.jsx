/**
 * The parts of one version under review (COMP-ROOM-REVIEW 061, 101): commits, files, findings, tests, what is missing
 * and what landed. Every part says "unknown" or "Not verified" where the record or Git gives no answer.
 */
import React, { useState } from 'react';
import { Badge } from '@/components/ui/badge.jsx';
import { countOf, landingWords, reportedWords, repositoryWords, shortCommit, verdictWords, whenWords } from '../../../lib/reviewWords.js';

const FILES_SHOWN = 20;
const SEVERITY = { HIGH: 'destructive', MEDIUM: 'secondary', LOW: 'outline' };
const muted = 'text-muted-foreground';

export function Part({ title, children, testid }) {
  return (
    <section className="mt-3" data-testid={testid}>
      <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h4>
      {children}
    </section>
  );
}

export const Severity = ({ level }) => <Badge variant={SEVERITY[level] ?? 'outline'} className="shrink-0 text-[10px]">{level}</Badge>;

// ---------------------------------------------------------------- 1. commits and files
export function Commit({ value }) {
  return (
    <span className="whitespace-nowrap">
      <code title={value.commit} className="font-mono">{shortCommit(value.commit)}</code>
      {!value.verified && <span className="ml-1 text-amber-400">Not verified</span>}
    </span>
  );
}

export function Files({ files }) {
  const [all, showAll] = useState(false);
  if (!files) return <p className={muted}>Changed files unknown: Git cannot compare these commits.</p>;
  if (!files.total) return <p className={muted}>No file differs.</p>;
  const rows = all ? files.rows : files.rows.slice(0, FILES_SHOWN);
  return (
    <>
      <p className={muted}>{countOf(files.total, 'changed file')}</p>
      <ul className="font-mono">
        {rows.map(row => (
          <li key={row.path} className="break-all">
            <span className={muted}>{row.change}</span> {row.path}{row.from && <span className={muted}> (was {row.from})</span>}
          </li>
        ))}
      </ul>
      {rows.length < files.rows.length && (
        <button type="button" className="underline" onClick={() => showAll(true)}>Show {files.rows.length - rows.length} more</button>
      )}
      {files.total > files.rows.length && rows.length === files.rows.length && (
        <p className={muted}>{files.total - files.rows.length} more are not listed here.</p>
      )}
    </>
  );
}

export function Repositories({ repositories }) {
  return repositories.map(({ name, base, head, files, newer }) => (
    <div key={name} className="mt-1 first:mt-0" data-testid="review-repository">
      <p><span className="font-medium">{name}</span>: base <Commit value={base} />, head <Commit value={head} /></p>
      <Files files={files} />
      {newer && (
        <p className="text-amber-400">
          Newer work is on {newer.branch} ({shortCommit(newer.commit)}{newer.commits ? `, ${countOf(newer.commits, 'commit')}` : ''}). It was not handed in, so nothing here is about it.
        </p>
      )}
    </div>
  ));
}

// ---------------------------------------------------------------- 2. findings
const madeFor = review => {
  const commits = Object.values(review.commits).map(shortCommit).join(', ');
  return review.version === null ? `other commits (${commits})` : `version ${review.version} (${commits})`;
};

function Review({ review }) {
  const old = !review.current;
  return (
    <li className="mt-2 first:mt-0" data-testid="review-result" data-current={review.current}>
      <p>
        {old && <Badge variant="outline" className="mr-1 text-[10px]">Older version</Badge>}
        {review.by}{review.model ? ` (${review.model})` : ''} on {madeFor(review)}: {verdictWords(review.verdict)}
        <span className={muted}> · {whenWords(review.at)}</span>
      </p>
      {old && !review.covers && <p className={muted}>This says nothing about the current version.</p>}
      {old && review.covers && <p className={muted}>It still counts for the current version, because the change is the same or the difference was accepted.</p>}
      {review.replaced && <p className={muted}>A later review by the same reviewer replaced it.</p>}
      {review.rejected && <p className="text-amber-400">It failed its checks and does not count.</p>}
      <ul>
        {review.findings.map(finding => (
          <li key={finding.id} className="mt-1 flex items-start gap-2" data-testid="review-finding">
            <Severity level={finding.severity} />
            <span className="min-w-0 break-words">
              {finding.words ?? `${finding.id}: no description on record`}
              <span className={muted}> · {finding.state === 'accepted' ? 'accepted' : old ? 'open when it was reviewed' : 'open'}</span>
            </span>
          </li>
        ))}
      </ul>
    </li>
  );
}

export function Reviews({ reviews, none = 'No review is recorded, so nothing is known about findings.' }) {
  if (!reviews.length) return <p className={muted}>{none}</p>;
  return <ul>{reviews.map((review, i) => <Review key={i} review={review} />)}</ul>;
}

// ---------------------------------------------------------------- 3. tests and what is missing
export function Tests({ tests, required }) {
  return (
    <>
      {!tests.length && <p className={muted}>No test run is recorded for this version.</p>}
      <ul>
        {tests.map((test, i) => (
          <li key={i} data-testid="review-test">
            {test.name}: <span className={test.passed ? 'text-success' : 'text-destructive'}>{test.passed ? 'passed' : 'failed'}</span>
            <span className={muted}> · {whenWords(test.at)}</span>
          </li>
        ))}
      </ul>
      {required === null && <p className="text-amber-400">The list of required tests cannot be read.</p>}
      {required?.length === 0 && <p className={muted}>This project names no required tests, so none can be listed as missing.</p>}
    </>
  );
}

export function Missing({ missing }) {
  if (!missing.length) return <p className={muted}>Nothing this project asks for is missing.</p>;
  return (
    <ul>
      {missing.map(({ code, name, reason }) => (
        <li key={code + name} data-testid="review-missing"><span className="font-medium">{name}</span><span className={muted}>: {reason}</span></li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- 4. landing
function Attempt({ attempt }) {
  return (
    <li className="mt-1" data-testid="review-attempt">
      Attempt {attempt.number}: {landingWords(attempt.state).toLowerCase()}<span className={muted}> · asked for by {attempt.by}, {whenWords(attempt.at)}</span>
      <ul className="pl-3">
        {attempt.repositories.map(({ name, state, branch, commit }) => (
          <li key={name} className={muted}>
            {name}: {repositoryWords(state)}{branch ? `, ${branch}` : ''}{state === 'succeeded' && (commit ? `, commit ${shortCommit(commit)}` : ', commit unknown')}
          </li>
        ))}
        {attempt.reported.map((report, i) => (
          <li key={i} className={muted}>{report.repository}: another tool reported {reportedWords(report.state)}. That is not confirmed.</li>
        ))}
      </ul>
    </li>
  );
}

export function Landing({ version }) {
  return (
    <>
      <p className="font-medium">{landingWords(version.landing.state)}</p>
      <ul>{version.attempts.map(attempt => <Attempt key={attempt.number} attempt={attempt} />)}</ul>
      <p className={muted}>Landed means the commit is on its branch. It does not say that it is deployed.</p>
    </>
  );
}
