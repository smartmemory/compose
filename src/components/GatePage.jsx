/**
 * GatePage.jsx: the page of one fixed address of an approval: a version of its file, or one difference
 * (COMP-ROOM-REVIEW 093). It shows the text that address names, whatever happened to the file since, and it decides nothing.
 */
import React from 'react';
import { ChangeView, useRead } from './shared/GateChange.jsx';
import { changeUrl, gatePageName, versionUrl } from '../lib/gateChange.js';

export default function GatePage({ page }) {
  const difference = page.part === 'difference';
  const { body, error, again } = useRead(difference ? changeUrl(page.gateId, page.version) : versionUrl(page.gateId, page.version));
  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-4 text-sm" data-testid="gate-page">
      <h1 className="mb-1 text-base font-medium" style={{ overflowWrap: 'anywhere' }}>{gatePageName(page)}</h1>
      <p className="mb-3 text-muted-foreground">This page keeps its text. It stays the same when the file changes.</p>
      {!body && !error && <p role="status">Loading…</p>}
      {error && <p role="alert">{error} <button type="button" className="underline" onClick={again}>Try again</button></p>}
      {body && difference && <ChangeView change={body} whole />}
      {body && !difference && (
        <pre className="whitespace-pre-wrap rounded border border-border bg-muted/30 p-3 font-mono text-xs" style={{ overflowWrap: 'anywhere' }}>{body.text}</pre>
      )}
    </main>
  );
}
