import React from 'react';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { mkdtempSync,rmSync,realpathSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { WorkspaceLessons } from '../../src/components/cockpit/process/LessonHistory.jsx';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

it('inspects a real offer and its sources, filters later runs and clears mismatched history', async () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(),'test_lesson_ui_')));
  const original = globalThis.fetch;
  let server;
  try {
    const ids = JSON.parse(execFileSync(process.execPath,['test/helpers/lesson-runs.mjs',parent],{encoding:'utf8'}));
    vi.stubEnv('STRATUM_STATE_ROOT',join(parent,'flows'));
    vi.stubEnv('STRATUM_GUARDS_DIR',join(parent,'guards'));
    const { attachLessonEvidence } = createRequire(join(process.cwd(),'package.json'))('./server/lesson-evidence.js');
    const app = express();
    app.use((req,res,next) => {req.workspace={root:join(parent,'test-history'),id:'test-history'};next();});
    attachLessonEvidence(app);
    server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const origin = 'http://127.0.0.1:'+server.address().port;
    globalThis.fetch = (url,options) => original(new URL(url,origin).href,options);
    setWorkspaceId('test-history');
    render(<WorkspaceLessons name="Example" id="test-history"/>);
    fireEvent.click(screen.getByText('Load lesson history'));
    fireEvent.click(await screen.findByText(/Active receipt/,{}, {timeout:10000}));
    fireEvent.click(screen.getByText('Source observations'));
    expect(screen.getByText(ids.source)).toBeTruthy();
    expect(screen.getByText(ids.success)).toBeTruthy();
    expect(screen.getByText(ids.failure)).toBeTruthy();
    expect(screen.getByText(ids.pending)).toBeTruthy();
    fireEvent.click(screen.getByText('Failure recurred · 1'));
    expect(screen.queryByText(ids.success)).toBeNull();
    expect(screen.getByText(ids.failure)).toBeTruthy();
    setWorkspaceId('other');
    fireEvent.click(screen.getByText('Refresh history'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText(ids.failure)).toBeNull();
  } finally {
    cleanup();
    setWorkspaceId(null);
    vi.unstubAllEnvs();
    globalThis.fetch = original;
    server?.closeAllConnections();
    server?.close();
    rmSync(parent,{recursive:true,force:true});
  }
},20000);
