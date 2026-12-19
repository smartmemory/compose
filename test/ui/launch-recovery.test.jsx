// Temporary launch ledger, real local HTTP. No launcher or live provider.
import React from 'react';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createRequire } from 'node:module';
import { claimStart, finishStart, launchReceipts } from '../../lib/roadmap-launch-receipts.js';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';
import { useLaunchRecovery } from '../../src/components/LaunchRecovery.jsx';
import LaunchUnitsPanel from '../../src/components/cockpit/LaunchUnitsPanel.jsx';

// Load server modules natively so contract paths resolve to files under jsdom.
const { attachLaunchScopeRoutes, launchConfig } = createRequire(join(process.cwd(),'package.json'))('./server/launch-scope-routes.js');

it('recovers a tab after a lost answer and checks only the original request, even without a queue', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'test_compose_recovery_')));
  const original = globalThis.fetch;
  const previous = getWorkspaceId();
  const workspace = 'test-recovery';
  const item = {workspace, request:'test-1', feature:'A', unit:'UNIT', digest:'approval-private'};
  const reads = [];
  let server;
  try {
    const app = express();
    app.use((req, res, next) => {
      reads.push([req.method,req.url]);
      req.workspace={id:workspace,root};
      next();
    });
    const env = {HOME:root};
    mkdirSync(join(root,'ops'));
    attachLaunchScopeRoutes(app, {env, cfg:launchConfig(env,{queuesDir:join(root,'ops','queues')})});
    server = await new Promise(resolve => {
      const listener = app.listen(0,'127.0.0.1',()=>resolve(listener));
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    globalThis.fetch = (url,options) => original(new URL(url,origin).href,options);
    setWorkspaceId(workspace);
    const hook=renderHook(()=>useLaunchRecovery(workspace,'A'));
    act(()=>{ hook.result.current.remember(item); });
    expect(hook.result.current.held('UNIT')).toBe(true);
    expect(JSON.stringify(sessionStorage)).not.toContain('approval-private');
    hook.unmount();
    setWorkspaceId('other');
    const other=renderHook(()=>useLaunchRecovery('other'));
    expect(other.result.current.rows).toEqual([]);
    other.unmount();
    setWorkspaceId(workspace);
    render(<LaunchUnitsPanel />);
    expect(await screen.findByText(/No verified receipt yet/)).toBeTruthy();
    claimStart(root,item);
    fireEvent.click(screen.getByText('Check original request'));
    expect(await screen.findByText(/Request recorded/)).toBeTruthy();
    expect(screen.queryByText('Dismiss receipt')).toBeNull();
    finishStart(root,item.request,{state:'accepted',job:'real-label',session:'session'});
    fireEvent.click(screen.getByText('Check original request'));
    expect(await screen.findByText(/Launcher accepted real-label/)).toBeTruthy();
    expect(screen.getByText(/attempt still unverified/)).toBeTruthy();
    expect(reads.every(([method])=>method==='GET')).toBe(true);
    expect(reads.filter(([,url])=>url.endsWith('status?request=test-1'))).toHaveLength(3);
    fireEvent.click(screen.getByText('Dismiss receipt'));
    expect(screen.queryByRole('region',{name:'Launch receipts'})).toBeNull();
    expect(launchReceipts(root)).toHaveLength(1);
  } finally {
    cleanup();
    setWorkspaceId(previous);
    sessionStorage.removeItem('compose.launch.check.v1.'+JSON.stringify([workspace,item.request]));
    globalThis.fetch=original;
    if (server) await new Promise(resolve=>server.close(resolve));
    rmSync(root,{recursive:true,force:true});
  }
}, 15000);
