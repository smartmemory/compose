import { test } from 'node:test';
import assert from 'node:assert/strict';

import { documentTitle, firstRealText } from '../lib/written-task.js';
import { namedDocument } from '../lib/design-version.js';

test('the first real text of a document, without comments, labels, headings and front matter', () => {
  for (const [content, text] of [
    ['# T\nThe export drops a row.\nMore.', 'The export drops a row.'],
    ['<!-- a -->The export drops a row.', 'The export drops a row.'],
    ['<!-- a\nb\n--> \nReal', 'Real'],
    ['Real\n<!-- never closed', 'Real'],
    ['<!-- never closed\nText', null],
    ['**Status:** PLANNED', null], ['**Status**: PLANNED', null], ['- **Status:** PLANNED', null], ['Status: IN_PROGRESS', null],
    ['Status: the pill shows the wrong colour', 'Status: the pill shows the wrong colour'],
    ['**Owner:** x\n**Depends on:** Y-1\nReal', 'Real'],
    ['**Problem:** the export drops a row', 'the export drops a row'],
    ['**Problem:**\n\nThe export drops a row', 'The export drops a row'],
    ['**The export** drops a row', '**The export** drops a row'],
    ['---\r\ntitle: a\r\n---\r\n\r\nReal\r\n', 'Real'],
    ['---\n\nReal\n', 'Real'],
    ['## Steps to reproduce\n\n1.\n2.\n', null], ['1. Open the page', '1. Open the page'],
    ['#12 is back', '#12 is back'],
    ['# T\n\n*Design of RD-4, complete since 2026-12-26, design version 3, project version c7f6bda with uncommitted changes.*\n\nShow the price first.', 'Show the price first.'],
    ['*Design of the product, complete, design version unknown, project version unknown.*\n\nWe sell bikes.', 'We sell bikes.'],
    ['# T\n\n*Design of RD-4, complete since 2026-12-26, version not recorded.*\n', null],
    ['*Design of the start page, complete with colours.*', '*Design of the start page, complete with colours.*'],
    ['', null], [undefined, null],
  ]) assert.equal(firstRealText(content), text, JSON.stringify(content));
});

test('the line that names a completed design is known in every form the design page writes', () => {
  const from = { design: 2, work: { commit: 'c7f6bdaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', uncommitted: true } };
  for (const session of [
    { featureCode: 'RD-4', completedAt: '2026-12-26T01:00:00Z', completedFrom: from }, { featureCode: 'RD-4', completedFrom: from },
    { completedAt: '2026-12-26T01:00:00Z' }, { completedFrom: { design: 1, work: null } }, { featureCode: 'RD-4', completedFrom: {} },
  ]) for (const text of ['# T\n\nShow the price first.', 'Show the price first.']) {
    const file = namedDocument(text, { ...session, status: 'complete' });
    assert.equal(firstRealText(file), 'Show the price first.', file);
  }
});

test('the title a document gives, never the placeholder of a template', () => {
  for (const [content, title] of [
    ['# X-1: The pill is grey\n## Steps', 'The pill is grey'], ['# The pill is grey', 'The pill is grey'], ['# X-1', null],
    ['<!-- # no -->\n# Yes', 'Yes'], ['# X-1: <symptom in one sentence>', null], ['# <Feature Name>: Design', null], ['Text only', null],
  ]) assert.equal(documentTitle(content, 'X-1'), title, content);
});
