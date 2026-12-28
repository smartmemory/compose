// The built app (dist/) as the browser gets it.
//
// Scripts and styles under /assets carry a hash of their content in their name, so a browser may keep them. The page, the
// phone's service worker, the manifest and the icons keep their name from version to version. Express marks a file by size
// and date only, and a package that is unpacked with its own dates has the same date (26 October 1985) on every file of
// every version: a new page of the same size was then "not modified", and the old one asked for scripts that were gone.
// These files are therefore marked by their content, and the browser asks each time.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import express from 'express';

function contentHeaders(file) {
  try {
    const mark = createHash('sha256').update(readFileSync(file)).digest('base64url').slice(0, 27);
    return { 'Cache-Control': 'no-cache', ETag: `"${mark}"` };
  } catch {
    return { 'Cache-Control': 'no-store' }; // replaced by an upgrade at this moment: send it unmarked, keep nothing
  }
}

function hasDist(distDir) {
  try { return existsSync(distDir) && statSync(distDir).isDirectory(); }
  catch { return false; }
}

/** Mount after all API routes. `packaged`: an install without Vite, where this server also shows the desktop page. */
export function attachPageFiles(app, { distDir, packaged }) {
  const byContent = { etag: false, lastModified: false }; // no mark by size and date beside ours
  const sendPage = (_req, res) => res.sendFile('index.html', {
    ...byContent, root: distDir, headers: contentHeaders(path.join(distDir, 'index.html')),
  });

  app.use('/assets', express.static(path.join(distDir, 'assets'), { index: false }));
  app.use(express.static(distDir, {
    ...byContent,
    index: packaged ? 'index.html' : false,
    setHeaders: (res, file) => res.set(contentHeaders(file)),
  }));
  if (packaged) app.get('/overview', sendPage);

  // /m/* SPA fallback: paths matching /m or /m/...
  app.get(/^\/m(\/|$)/, (req, res) => {
    if (!hasDist(distDir)) return res.status(503).json({ error: 'PWA bundle not built — run npm run build' });
    return sendPage(req, res);
  });
}
