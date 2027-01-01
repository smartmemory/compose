// The built app (dist/) as the browser gets it.
//
// Scripts and styles under /assets carry a hash of their content in their name, so a browser may keep them. The page, the
// phone's service worker, the manifest and the icons keep their name from version to version. Express marks a file by size
// and date only, and a package that is unpacked with its own dates has the same date (26 October 1985) on every file of
// every version: a new page of the same size was then "not modified", and the old one asked for scripts that were gone.
// These files are therefore marked by their content, and the browser asks each time.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import { fromPhone } from './auth-middleware.js';
import { isListable, ProjectFileError, resolveProjectFile } from './project-files.js';

export const LEADS_OUTSIDE = 'This file is not shown, because it is a link to a place outside its folder';

/**
 * Whether a file below `root` is refused because a link on its way leads out of the folder. A file that is not there is
 * not refused. `hardLinks: false` also refuses a file with a second name, which can be a file from outside.
 */
export function leadsOutside(root, name, forPhone, { hardLinks = false } = {}) {
  let real;
  try { real = resolveProjectFile(root, name, forPhone); } catch (error) {
    if (error instanceof ProjectFileError) return error.status === 403;
    throw error;
  }
  return !hardLinks && Boolean(lstatSync(real, { throwIfNoEntry: false })?.isFile()) && !isListable(root, name, forPhone);
}

/**
 * Put before `express.static`, which follows every link. `below`: the folder of `root` that is served, so a link in its
 * place is refused too. `page`: the one file this address always answers with.
 */
export function refuseLinksOutside(root, { hardLinks = false, below = '', page = null } = {}) {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let name = page;
    if (name === null) {
      try { name = decodeURIComponent(req.path).replace(/^\/+/, ''); } catch { return next(); } // static answers 400
      if (name.split(/[\\/]/).includes('..')) return res.status(404).end();
      if (name === '' || name.endsWith('/')) name += 'index.html'; // what static sends for a folder
    }
    if (!leadsOutside(root, path.join(below, name), fromPhone(req), { hardLinks })) return next();
    return res.status(403).set('Cache-Control', 'no-store').type('text').send(LEADS_OUTSIDE);
  };
}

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

  // Package managers such as pnpm install files as hard links, so a second name is no fault here.
  const ownPage = refuseLinksOutside(distDir, { hardLinks: true, page: 'index.html' });
  const ownFile = refuseLinksOutside(distDir, { hardLinks: true });
  app.use('/assets', refuseLinksOutside(distDir, { hardLinks: true, below: 'assets' }), express.static(path.join(distDir, 'assets'), { index: false }));
  const files = express.static(distDir, {
    ...byContent,
    index: packaged ? 'index.html' : false,
    setHeaders: (res, file) => res.set(contentHeaders(file)),
  });
  app.use((req, res, next) => ownFile(req, res, () => files(req, res, next)));
  if (packaged) app.get('/overview', ownPage, sendPage);

  // /m/* SPA fallback: paths matching /m or /m/...
  app.get(/^\/m(\/|$)/, ownPage, (req, res) => {
    if (!hasDist(distDir)) return res.status(503).json({ error: 'PWA bundle not built — run npm run build' });
    return sendPage(req, res);
  });
}
