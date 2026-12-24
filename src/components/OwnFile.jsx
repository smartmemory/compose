/**
 * OwnFile: a Markdown or HTML file of the person's own in a separate window (row 117, WINDOWS-5).
 *
 * The file is read by the browser and lives in this window's memory only. Its text and name go to no server, no other
 * window, no phone and no storage, so a reload forgets it. Nothing in it runs, and nothing it names outside is loaded.
 */
import React, { useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const MOST_BYTES = 2 * 1024 * 1024;
const KINDS = '.md,.markdown,.html,.htm';
const CHOOSE = 'Choose a Markdown or HTML file up to 2 MB.';
const BUTTON = 'shrink-0 rounded px-2 py-0.5 underline underline-offset-2 hover:no-underline';

// ---------------------------------------------------------------------------
// 1. Choosing, reading and forgetting
// ---------------------------------------------------------------------------

/** Why a file is not opened, or null. A name that may hold keys is refused as everywhere else (lib/key-files.js). */
function refusal(file) {
  const name = file.name.normalize('NFKC').toLowerCase();
  if (name === '.env' || name.startsWith('.env.')) return 'This file may hold keys, so it is not shown.';
  return /\.(md|markdown|html?)$/.test(name) && file.size <= MOST_BYTES ? null : CHOOSE;
}

const readText = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsText(file);
});

/** `{ file, problem, choose, forget }`: the file this window shows of the person's own, if any. */
export function useOwnFile() {
  const [state, setState] = useState({ file: null, problem: null });
  const turn = useRef(0);
  const choose = async (picked) => {
    if (!picked) return;
    const mine = ++turn.current;
    const say = (next) => { if (mine === turn.current) setState((now) => ({ ...now, problem: null, ...next })); };
    const no = refusal(picked);
    if (no) { say({ problem: no }); return; }
    try {
      const text = await readText(picked);
      if (text.includes('\0')) throw new Error('not a text file');
      say({ file: { name: picked.name, html: /\.html?$/i.test(picked.name), size: picked.size, changed: picked.lastModified, text } });
    } catch { say({ problem: 'Cannot read that file. Select it again.' }); }
  };
  const forget = () => { turn.current += 1; setState({ file: null, problem: null }); };
  return { ...state, choose, forget };
}

/** The controls in the window's bar. */
export function OwnFileControls({ own }) {
  const input = useRef(null);
  const open = useRef(null);
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1 text-xs">
      <input ref={input} type="file" accept={KINDS} hidden aria-label="Your own file" data-testid="own-file-input"
        onChange={(e) => { const [file] = e.target.files; own.choose(file); e.target.value = ''; }} />
      <button ref={open} type="button" className={BUTTON} title={CHOOSE} onClick={() => input.current.click()}>Open file</button>
      {own.file && <button type="button" className={BUTTON} onClick={() => { own.forget(); open.current.focus(); }}>Forget file</button>}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 2. Showing it
// ---------------------------------------------------------------------------

const GONE = 'script,style,link,meta,base,iframe,frame,object,embed,form,input,button,select,textarea,video,audio,source,picture,svg,template,noscript';
const POLICY = "default-src 'none'; img-src data:; style-src 'unsafe-inline'";
const LOOK = 'body{font:16px/1.6 system-ui,sans-serif;max-width:56rem;margin:0 auto;padding:1.5rem;color:#1a1a1a;background:#fff;overflow-wrap:anywhere}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:.25rem .5rem}pre{white-space:pre-wrap}';

/** The page without anything that runs, loads or leads away. The frame's sandbox and policy hold that a second time. */
export function stillPage(html) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  page.querySelectorAll(GONE).forEach((el) => el.remove());
  page.querySelectorAll('*').forEach((el) => {
    for (const { name, value } of [...el.attributes]) {
      const stays = ['id', 'title', 'alt', 'colspan', 'rowspan', 'lang', 'dir', 'start'].includes(name) ||
        (name === 'href' && value.startsWith('#')) || (name === 'src' && el.localName === 'img' && /^data:image\//i.test(value));
      if (!stays) el.removeAttribute(name);
    }
  });
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}"><style>${LOOK}</style></head><body>${page.body.innerHTML}</body></html>`;
}

// A picture or an address in the text would send a request, so both are shown as words.
const WORDS = {
  img: ({ alt }) => <span className="text-muted-foreground">[Picture{alt ? `: ${alt}` : ''}]</span>,
  a: ({ href, children }) => (href?.startsWith('#') ? <a href={href}>{children}</a> : <span title={href}>{children}</span>),
};

const size = (bytes) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

export function OwnFileView({ file }) {
  const page = useMemo(() => (file.html ? stillPage(file.text) : null), [file]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="own-file">
      <p className="shrink-0 border-b border-border px-3 py-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
        Your own file, {size(file.size)}, last changed {new Date(file.changed).toLocaleString()}. It stays in this window and is not
        sent anywhere. A reload forgets it.{file.html && ' Scripts, styles and outside content are left out.'}
      </p>
      {!file.text.trim() ? <p role="status" className="p-4 text-sm">This file is empty.</p>
        : file.html ? <iframe srcDoc={page} sandbox="" className="w-full flex-1 border-0" title={file.name} />
          : <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8"><div className="canvas-markdown mx-auto max-w-4xl [overflow-wrap:anywhere]">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={WORDS}>{file.text}</ReactMarkdown>
          </div></div>}
    </div>
  );
}
