/** Two versions of one work side by side, each with its own commits, files and evidence (COMP-ROOM-REVIEW 101). */
import React, { useEffect, useState } from 'react';
import { wsFetch } from '../../../lib/wsFetch.js';
import { Files, Part, Repositories, Reviews, Tests } from './VersionParts.jsx';
import { shortCommit, whenWords } from '../../../lib/reviewWords.js';

const label = version => `Version ${version.number} · ${Object.values(version.commits).map(shortCommit).join(', ')}`;

function Pick({ name, value, versions, onPick }) {
  return (
    <label className="flex min-w-0 items-center gap-1">
      {name}
      <select value={value} onChange={e => onPick(Number(e.target.value))}
        className="h-6 min-w-0 max-w-full rounded border border-border bg-muted px-1.5 text-xs text-foreground">
        {versions.map(version => <option key={version.number} value={version.number}>{label(version)}</option>)}
      </select>
    </label>
  );
}

function Side({ side }) {
  return (
    <div className="min-w-0 rounded border border-border p-2" data-testid={`compare-version-${side.number}`}>
      <h4 className="font-medium">Version {side.number}</h4>
      <p className="text-muted-foreground">Handed in {whenWords(side.handedInAt)} · author {side.authors?.join(', ') || 'unknown'}</p>
      <Part title="Changes"><Repositories repositories={side.repositories} /></Part>
      <Part title="Findings"><Reviews reviews={side.reviews} none="No review was made for this version." /></Part>
      <Part title="Tests that ran"><Tests tests={side.tests} /></Part>
    </div>
  );
}

function useComparison(work, from, to) {
  const key = `${work}:${from}:${to}`;
  const [answer, setAnswer] = useState(null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const res = await wsFetch(`/api/review-evidence/compare?work=${encodeURIComponent(work)}&from=${from}&to=${to}`);
        const body = await res.json();
        if (!res.ok || !body?.from || !body?.to) throw new Error(body?.error || `HTTP ${res.status}`);
        if (live) setAnswer({ key, body });
      } catch (error) {
        console.warn('[VersionCompare] the versions could not be compared:', error.message);
        if (live) setAnswer({ key, failed: true });
      }
    };
    read();
    return () => { live = false; };
  }, [work, from, to, key]);
  return answer?.key === key ? answer : null;
}

export default function VersionCompare({ work, versions }) {
  const [from, setFrom] = useState(versions.at(-2).number);
  const [to, setTo] = useState(versions.at(-1).number);
  const answer = useComparison(work, from, to);
  return (
    <div data-testid="version-compare">
      <div className="flex flex-wrap gap-2">
        <Pick name="From" value={from} versions={versions} onPick={setFrom} />
        <Pick name="To" value={to} versions={versions} onPick={setTo} />
      </div>
      {!answer && <p role="status" className="mt-2 text-muted-foreground">Comparing…</p>}
      {answer?.failed && <p className="mt-2 text-destructive">The comparison is unavailable.</p>}
      {answer?.body && (
        <>
          <Part title={`Files that differ between version ${from} and version ${to}`}>
            {answer.body.between.map(({ name, files }) => <div key={name}><span className="font-medium">{name}</span><Files files={files} /></div>)}
          </Part>
          <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
            <Side side={answer.body.from} />
            <Side side={answer.body.to} />
          </div>
        </>
      )}
    </div>
  );
}
