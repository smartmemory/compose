import WindowHistory from './WindowHistory.jsx';
import { useWorkspace } from '../contexts/WorkspaceContext.jsx';
import React, { useEffect, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import VisionTracker from './vision/VisionTracker.jsx';
import ProductGraph from './ProductGraph.jsx';
import GatePage from './GatePage.jsx';
import { OwnFileControls, OwnFileView, useOwnFile } from './OwnFile.jsx';
import { readGatePage } from '../lib/gateChange.js';
import { wsFetch } from '../lib/wsFetch.js';
import { filesWsUrl } from '../lib/wsUrl.js';
import ProjectNotice from './shared/ProjectNotice.jsx';
import { announceChannelClosed } from '../lib/compose-api.js';
import { popoutName, projectOf } from './popoutName.js';

/*
 * PopoutView — renders a single tab's content in a standalone browser window.
 * Detected via ?popout=<path> query param. No terminal, no tab bar.
 * Thin title bar identifying the file or surface.
 * Communicates with the main window via BroadcastChannel.
 */

const CHANNEL_NAME = 'compose-popout';

function PopoutBar({ path, own, kept }) {
  const project = projectOf(useWorkspace().workspace);
  return (<>
    <div
      className="flex items-center justify-between px-3 shrink-0"
      style={{
        height: '28px',
        borderBottom: '1px solid hsl(var(--border))',
        background: 'hsl(var(--background))',
      }}
    >
      <span className="text-[11px] text-muted-foreground truncate">
        {project && <strong className="font-medium text-foreground">{project}</strong>}{project && ' · '}{own.file?.name ?? popoutName(path)}
      </span>
      <OwnFileControls own={own} />
      <WindowHistory path={path} kept={kept} />
    </div>
    <ProjectNotice stay />
  </>);
}

export default function PopoutView({ path }) {
  const { workspace, loading, error } = useWorkspace();
  const requested = new URLSearchParams(location.search).get('workspace');
  if (loading) return <p role="status">Opening workspace…</p>;
  if (requested && (error || requested !== workspace?.id))
    return <p role="alert">This window belongs to another workspace. Open its project before retrying.</p>;
  return <WindowContent key={workspace?.id} path={path} workspace={workspace?.id} project={projectOf(workspace)} />;
}

function WindowContent({path, workspace, project}) {
  const [file, setFile] = useState(null);
  const [visit, setVisit] = useState(0);
  const own = useOwnFile();

  // Determine renderer type
  const rendererType = path.startsWith('gate://') ? 'gate'
    : path.startsWith('vision://') ? 'vision'
    : path.startsWith('graph://') ? 'graph'
    : path.endsWith('.html') || path.endsWith('.htm') ? 'html'
    : 'markdown';

  // Set document title
  useEffect(() => {
    document.title = [own.file?.name ?? popoutName(path), project, 'Compose'].filter(Boolean).join(' — ');
  }, [path, project, own.file]);

  // BroadcastChannel: announce mount and unmount
  useEffect(() => {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channel.postMessage({ type: 'popout-mounted', path });

    const handleBeforeUnload = () => {
      channel.postMessage({ type: 'popout-closed', path });
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      handleBeforeUnload();
      channel.close();
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [path]);

  const isFile = rendererType === 'html' || rendererType === 'markdown';
  const current = file?.path === path && file.visit === visit ? file : null;
  const content = current?.content;
  // Only an address that opened goes to the list of recent windows.
  const kept = isFile ? !!current && !current.error
    : rendererType === 'gate' ? !!readGatePage(path)
    : rendererType !== 'graph' || path === 'graph://product';

  // A live update can arrive while the initial read is still in flight.
  useEffect(() => {
    if (!isFile) return;
    let live = true;
    let updated = false;
    const ws = new WebSocket(filesWsUrl());
    ws.onmessage = (event) => {
      if (!live) return;
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'fileChanged' && msg.path === path && typeof msg.content === 'string') {
          updated = true;
          setFile({ path, visit, content: msg.content });
        }
      } catch { /* ignore malformed events */ }
    };
    ws.onclose = () => { if (live) announceChannelClosed(); };
    wsFetch(`/api/file?path=${encodeURIComponent(path)}`)
      .then(async response => {
        if (response.status === 404) throw new Error('File not found in this project.');
        if (response.status === 403) {
          const refusal = await response.json().catch(() => null);
          throw new Error(refusal?.code === 'ComputerOnly' ? refusal.error : 'This project cannot open that file.');
        }
        if (!response.ok) throw new Error(`File unavailable (${response.status}).`);
        const data = await response.json();
        if (data.path !== path || typeof data.content !== 'string') throw new Error('Could not confirm the requested file.');
        if (live && !updated) setFile({ path, visit, content: data.content, followed: data.followed });
      })
      .catch(err => {
        if (live && !updated) setFile({ path, visit, error: err.message || 'File unavailable.' });
      });
    return () => { live = false; ws.close(); };
  }, [path, visit, isFile]);

  // Row 117: a file of the person's own over the window's document, which is still there after "Forget file".
  if (own.file || own.problem) {
    return (
      <div className="h-screen flex flex-col bg-background">
        <PopoutBar path={path} own={own} kept={kept} />
        {own.problem && <p role="alert" className="flex items-center justify-between gap-2 px-3 py-1 text-sm">{own.problem}
          {!own.file && <button type="button" className="underline" onClick={own.forget}>Back to the document</button>}</p>}
        {own.file && <OwnFileView file={own.file} />}
      </div>
    );
  }

  if (isFile && (current?.error || content === '')) {
    return (
      <div className="h-screen flex flex-col bg-background">
        <PopoutBar path={path} own={own} kept={kept} />
        <div className="m-auto p-4 text-center text-sm">
          <p role="status">{current.error || 'This file is empty.'}</p>
          <button className="mt-3 rounded border px-3 py-1" onClick={() => setVisit(n => n + 1)}>
            {current.error ? 'Retry' : 'Refresh'}
          </button>
        </div>
      </div>
    );
  }

  if (isFile && !current) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-background">
        <span className="text-sm text-muted-foreground">Loading...</span>
      </div>
    );
  }

  if (rendererType === 'gate') {
    const page = readGatePage(path);
    return (
      <div className="h-screen w-screen flex flex-col bg-background">
        <PopoutBar path={path} own={own} kept={kept} />
        <div className="flex-1 min-h-0 overflow-y-auto">
          {page ? <GatePage page={page} /> : <p role="alert" className="p-4 text-sm">This address names no version of an approval.</p>}
        </div>
      </div>
    );
  }

  if (rendererType === 'vision') {
    return (
      <div className="h-screen w-screen flex flex-col bg-background">
        <PopoutBar path={path} own={own} kept={kept} />
        <div className="flex-1 min-h-0">
          <VisionTracker workspaceId={workspace} projectName={project} />
        </div>
      </div>
    );
  }

  if (rendererType === 'graph') {
    return (
      <div className="h-screen w-screen flex flex-col bg-background">
        <PopoutBar path={path} own={own} kept={kept} />
        <div className="flex-1 min-h-0">
          {path === 'graph://product' ? <ProductGraph workspace={workspace} project={project} /> : (
            <div className="p-4 text-sm">
              <p role="status">The requested graph is unavailable.</p>
              <a className="underline" href="?popout=graph%3A%2F%2Fproduct">Open the graph of this project</a>
            </div>
          )}
        </div>
      </div>
    );
  }

  const unfollowed = current?.followed === false && (
    <div role="status" className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5 text-sm">
      <span>Changes to this file do not show here by themselves.</span>
      <button type="button" className="rounded border border-border px-2 py-0.5" onClick={() => setVisit(n => n + 1)}>Read it again</button>
    </div>
  );

  if (rendererType === 'html') {
    return (
      <div className="h-screen w-screen flex flex-col bg-background">
        <PopoutBar path={path} own={own} kept={kept} />
        {unfollowed}
        <div className="flex-1 min-h-0">
          <iframe
            srcDoc={content}
            className="w-full h-full border-0"
            sandbox="allow-scripts"
            title={path}
          />
        </div>
      </div>
    );
  }

  // Markdown
  return (
    <div className="h-screen w-screen flex flex-col bg-background">
      <PopoutBar path={path} own={own} kept={kept} />
      {unfollowed}
      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="canvas-markdown max-w-4xl mx-auto">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>
            {content || ''}
          </ReactMarkdown>
        </div>
      </div>
    </div>
  );
}
