// Temporary launch ledger, real local HTTP. No launcher or live provider.
import React from 'react';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { createRequire } from 'node:module';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';
import { LaunchRecovery, useLaunchRecovery } from '../../src/components/LaunchRecovery.jsx';
import LaunchUnitsPanel from '../../src/components/cockpit/LaunchUnitsPanel.jsx';

// Load server modules natively so contract paths resolve to files under jsdom.
const load = createRequire(join(process.cwd(), 'package.json'));
const { claimStart, finishStart, launchReceipts } = load('./lib/roadmap-launch-receipts.js');
const { attachLaunchScopeRoutes, launchConfig } = load('./server/launch-scope-routes.js');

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
    sessionStorage.setItem('compose.launch.check.v1.bad','{');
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
    // A request the server has no receipt of can only still start something while its preview counts (C9-G07-1).
    const reminder = (expires) => sessionStorage.setItem('compose.launch.check.v1.' + JSON.stringify([workspace, 'lost-1']),
      JSON.stringify({ workspace, request:'lost-1', feature:'A', unit:'LOST', expires }));
    const lost = async (expires) => {
      reminder(expires);
      const late = renderHook(()=>useLaunchRecovery(workspace,'A'));
      await vi.waitFor(()=>expect(late.result.current.rows.find((r)=>r.request==='lost-1')?.state).not.toBe('checking'));
      const held = late.result.current.held('LOST');
      const view = render(<LaunchRecovery recovery={late.result.current} />);
      const words = view.container.textContent;
      view.unmount(); late.unmount();
      return { held, words };
    };
    const open = await lost(Date.now() + 60000);
    expect(open.held).toBe(true);
    expect(open.words).toMatch(/LOST.*No verified receipt yet/);
    const over = await lost(Date.now() - 120000);
    expect(over.held).toBe(false);
    expect(over.words).toMatch(/LOST.*never arrived.*nothing was started.*try the unit again/i);
    reminder(Date.now() - 59500); // runs out while the page is open: it looks once more by itself
    const waits = renderHook(()=>useLaunchRecovery(workspace,'A'));
    await vi.waitFor(()=>expect(waits.result.current.held('LOST')).toBe(true));
    await vi.waitFor(()=>expect(waits.result.current.held('LOST')).toBe(false), { timeout: 6000 });
    waits.unmount();
    sessionStorage.removeItem('compose.launch.check.v1.' + JSON.stringify([workspace, 'lost-1']));
    claimStart(root,{...item, revision:'reviewed-revision', review:{
      prerequisites:[{id:'app:B',status:'LANDED'}], files:['ui/page.js'], people:['Kai'],
      overlaps:[{id:'app:C',shared:['person kai']}],
    }});
    fireEvent.click(screen.getByText('Check original request'));
    expect(await screen.findByText(/Request recorded/)).toBeTruthy();
    expect(screen.queryByText('Dismiss receipt')).toBeNull();
    finishStart(root,item.request,{state:'accepted',job:'real-label',session:'session'});
    fireEvent.click(screen.getByText('Check original request'));
    expect(await screen.findByText(/Launcher accepted real-label.*attempt still unverified/)).toBeTruthy(); // one read: the panel's own look at the job may follow at once
    expect(screen.getByText('app:C · person kai')).toBeTruthy();
    fireEvent.click(screen.getByText(/Reviewed plan/));
    expect(screen.getByText('app:B · LANDED')).toBeTruthy();
    expect(screen.getByText('Files · ui/page.js')).toBeTruthy();
    expect(screen.getByText('reviewed-revision')).toBeTruthy();
    expect(JSON.stringify(sessionStorage)).not.toContain('ui/page.js');
    expect(reads.every(([method])=>method==='GET')).toBe(true);
    expect(reads.filter(([,url])=>url.endsWith('status?request=test-1'))).toHaveLength(6); // three asked here, three by the tabs opened above
    fireEvent.click(screen.getByText('Dismiss receipt'));
    expect(screen.queryByRole('region',{name:'Launch receipts'})).toBeNull();
    expect(launchReceipts(root)).toHaveLength(1);

    // Fresh tab, no reminder. Read the existing receipt without submitting anything.
    cleanup();
    render(<LaunchUnitsPanel />);
    fireEvent.click(screen.getByText('Find a launch receipt'));
    const field = screen.getByLabelText('Original request ID');
    const find = screen.getByText('Find receipt');
    fireEvent.change(field, { target: {value: 'test-absent'} });
    fireEvent.click(find);
    expect(await screen.findByText(/No receipt found/)).toBeTruthy();
    expect(screen.queryByRole('region',{name:'Launch receipts'})).toBeNull();
    fireEvent.change(field,{ target: {value: item.request} });
    fireEvent.click(find);
    expect(await screen.findByText(/Launcher accepted real-label/)).toBeTruthy();
    expect(reads.every(([method])=>method==='GET')).toBe(true);
    expect(launchReceipts(root)).toHaveLength(1);
    expect(JSON.stringify(sessionStorage)).not.toContain('real-label');
    setWorkspaceId('other');
    cleanup();
    render(<LaunchUnitsPanel />);
    expect(screen.queryByText(/Launcher accepted/)).toBeNull();
  } finally {
    cleanup();
    setWorkspaceId(previous);
    sessionStorage.removeItem('compose.launch.check.v1.bad');
    sessionStorage.removeItem('compose.launch.check.v1.'+JSON.stringify([workspace,item.request]));
    globalThis.fetch=original;
    if (server) await new Promise(resolve=>server.close(resolve));
    rmSync(root,{recursive:true,force:true});
  }
}, 15000);
