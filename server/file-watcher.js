/**
 * File Watcher Server
 * Watches docs/ for changes and broadcasts file content over WebSocket.
 * Also serves file content via REST for initial loads.
 */

import { RECORDS_FOLDER, recordFiles } from '../lib/build-record.js';
import { isEnrolled } from './enrolled-items.js';
import { featureDocuments } from './feature-documents.js';
import { WebSocketServer } from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fromPhone } from './auth-middleware.js';
import { holdsKeys, isListable, ProjectFileError, readPlainFile, readProjectFile, textVersion, writeProjectFile } from './project-files.js';
import { getTargetRoot, loadProjectConfig, ensureDataDir } from './project-root.js';
import { readUnitPaper, unitsDirOf } from './unit-record-routes.js';
import {
  resolveDocsPathFromConfig,
  resolveFeaturesPathFromConfig,
  resolveIdeaboxPathFromConfig,
  relForDisplay,
} from '../lib/project-paths.js';


/**
 * fs.watch fileFilter for the pipelines/ watch (COMP-PIPE-EDIT-6): only
 * *.stratum.yaml files trigger a specChanged. `filename` is what fs.watch hands
 * us (a name, possibly with a subdir prefix on recursive watches).
 */
export function isStratumSpecFile(filename) {
  return typeof filename === 'string' && filename.endsWith('.stratum.yaml');
}

/**
 * Shape of the vision-WS `specChanged` broadcast (COMP-PIPE-EDIT-6). `file` is a
 * BASENAME (editorSpecFile is a bare filename, so the store compares on basename);
 * `path` carries the prefixed relative path for diagnostics.
 */
export function buildSpecChangedMessage(file, relativePath, fullPath) {
  const notice = { type: 'specChanged', file, path: relativePath };
  if (fullPath) {
    try { notice.hash = textVersion(readPlainFile(fullPath)); }
    catch (error) {
      // A rename can briefly leave no file. The editor will recheck by name.
      if (error.code !== 'ENOENT') console.warn('[pipeline] cannot identify changed workflow:', error.message);
    }
  }
  return notice;
}

/** Coalescing window for the ideabox-projection watch. */
export const IDEABOX_COALESCE_MS = 100;

/**
 * fs.watch fileFilter for the ideabox-projection watch (IDEA-24). That watch is
 * NON-recursive on the projection's own parent directory, so `filename` is a bare
 * name and exact equality is the whole test.
 *
 * Exact equality, not a suffix or basename match, because `render-ideabox.js`
 * publishes atomically through `.ideabox.md.tmp.<uuid>` in the SAME directory. A
 * looser predicate would fire on the temp file — announcing an update before the
 * rename that makes it real, and a second time after.
 */
export function isIdeaboxProjectionFile(filename, projectionBasename) {
  return typeof filename === 'string'
    && typeof projectionBasename === 'string'
    && projectionBasename.length > 0
    && filename === projectionBasename;
}

/**
 * Shape of the vision-WS `ideaboxUpdated` broadcast raised by the projection
 * watch (IDEA-24).
 *
 * `type` is byte-identical to what `server/ideabox-routes.js` broadcasts, because
 * both ideabox clients compare `msg.type === 'ideaboxUpdated'` and nothing else —
 * a differently-named event would be silently ignored, which is the bug this
 * closes. `timestamp` matches the route's shape so one channel carries one shape;
 * `source` exists so a WS log distinguishes a route-driven update from a
 * file-driven one, which is precisely the diagnosis that was missing here.
 */
export function buildIdeaboxUpdatedMessage(relativePath) {
  return {
    type: 'ideaboxUpdated',
    source: 'projection-watch',
    path: relativePath,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Fire `fn` once, `waitMs` after the LAST call. TRAILING, unlike the
 * leading-edge-and-drop debounce the other watches use, and the difference is
 * the whole point.
 *
 * A leading-edge debounce announces the first write of a burst and discards the
 * rest — so the cockpit ends up showing the state at the START of the burst and
 * never hears about the end of it. That is the same "your list is stale until
 * you reload" bug IDEA-24 exists to close, just at a 100ms timescale, and it is
 * reachable from two `compose ideabox add` calls in quick succession.
 *
 * For a NOTIFICATION the last event is the one that must survive; the payload
 * is a re-fetch, so intermediate events carry nothing worth delivering. One
 * broadcast per logical write, always reflecting final state, ~waitMs late.
 */
export function createTrailingDebouncer(fn, waitMs) {
  let timer = null;
  return {
    trigger() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; fn(); }, waitMs);
    },
    cancel() {
      if (timer) { clearTimeout(timer); timer = null; }
    },
    /** Fire a waiting call now instead of at the end of its window. */
    flush() {
      if (timer) { clearTimeout(timer); timer = null; fn(); }
    },
  };
}

/**
 * True when the recursive docs watch reports the files of the features
 * directory under the same display paths. Another spelling of the path does not
 * count, nor does a symlink, which a recursive watch does not follow.
 */
function isReportedByDocsWatch({ docsDir, docsPrefix, featuresDir, featuresPrefix }) {
  const inDocs = path.relative(docsDir, featuresDir);
  if (inDocs === '..' || inDocs.startsWith('..' + path.sep) || path.isAbsolute(inDocs)) return false;
  if (path.join(docsPrefix, inDocs, 'x') !== path.join(featuresPrefix, 'x')) return false;
  try {
    return fs.realpathSync(featuresDir) === path.join(fs.realpathSync(docsDir), inDocs);
  } catch {
    return false; // a missing directory is not watched, so nothing is reported
  }
}

/** Is a change of this file sent to an open window (`fileChanged`)? Only what the docs and features watches report. */
function isFollowed(projectRoot, filePath) {
  if (!filePath.endsWith('.md')) return false; // the watches report Markdown only
  const config = loadProjectConfig();
  const full = path.resolve(projectRoot, filePath);
  return [
    [resolveDocsPathFromConfig(projectRoot, config), config.paths?.docs || 'docs'],
    [resolveFeaturesPathFromConfig(projectRoot, config), config.paths?.features || 'docs/features'],
  ].some(([dir, prefix]) => {
    const below = path.relative(dir, full);
    return !!below && !below.startsWith('..') && !path.isAbsolute(below) && path.join(prefix, below) === filePath;
  });
}

const PAPER_CAP_BYTES = 1024 * 1024; // the preview limit of a feature's document

/**
 * The text of a project file. `units/<ID>/brief.md` is how a wave plan names a paper of a unit; that folder stands beside
 * the lane lists and not in the project, so the computer gets it the way the unit record finds it.
 */
async function readNamedFile({ projectRoot, unitsDir }, filePath, forPhone) {
  try { return readProjectFile(projectRoot, filePath, forPhone); } catch (err) {
    if (err.status !== 404 || forPhone) throw err;
    const paper = await readUnitPaper(unitsDir, filePath, PAPER_CAP_BYTES);
    if (!paper) throw err;
    if (paper.truncated) throw new ProjectFileError(413, 'Document exceeds 1 MB');
    return paper.text;
  }
}

function sendFileError(res, err) {
  if (err instanceof ProjectFileError) return res.status(err.status).json({ error: err.message, code: err.code });
  return res.status(err.status ?? 500).json({ error: err.message });
}

export class FileWatcherServer {
  constructor({ projectRoot = getTargetRoot(), unitsDir = unitsDirOf() } = {}) {
    this.projectRoot = projectRoot;
    this.unitsDir = unitsDir;
    this.clients = new Set();
    this.phones = new WeakSet(); // the clients that are phones
    this.wss = null;
    this.watchers = [];
  }

  /**
   * The folder a watched file has to stay in: the project, or the watched folder itself when the settings put it
   * outside the project (COMP-PATHS-EXTERNAL).
   */
  checkedRoot(dir) {
    const rel = path.relative(this.projectRoot, dir);
    return rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel) ? dir : this.projectRoot;
  }

  /** A listed name (shown under `prefix`) as a path below the folder checkedRoot() gives for `dir`. */
  pathBelow(dir, prefix, name) {
    return path.relative(this.checkedRoot(dir), path.join(dir, path.relative(prefix, name)));
  }

  /** `watch: false` registers the routes only: startWatching() creates the directories it watches. */
  attach(httpServer, app, { watch = true } = {}) {
    // REST endpoint: GET /api/file?path=docs/brainstorm.md
    app.get('/api/file', async (req, res) => {
      if (req.query.feature !== undefined)
        return featureDocuments(res, this.projectRoot, loadProjectConfig(), req.query, true, fromPhone(req));
      const filePath = req.query.path;
      if (!filePath) return res.status(400).json({ error: 'path required' });

      try {
        const content = await readNamedFile(this, filePath, fromPhone(req));
        res.json({ path: filePath, version: textVersion(content), content, followed: isFollowed(this.projectRoot, filePath) });
      } catch (err) { sendFileError(res, err); }
    });

    // REST endpoint: PUT /api/file — write content to a file
    app.put('/api/file', (req, res) => {
      const filePath = req.body.path;
      const content = req.body.content;
      if (!filePath) return res.status(400).json({ error: 'path required' });
      if (typeof content !== 'string') return res.status(400).json({ error: 'content required (string)' });

      try {
        writeProjectFile(this.projectRoot, filePath, content, fromPhone(req));
        res.json({ ok: true, path: filePath });
      } catch (err) { sendFileError(res, err); }
    });

    // REST endpoint: GET /api/files — list markdown files in docs/
    app.get('/api/files', (req, res) => {
      const config = loadProjectConfig();
      if (req.query.feature !== undefined)
        return featureDocuments(res, this.projectRoot, config, req.query, false, fromPhone(req));
      const docsPrefix = config.paths?.docs || 'docs';
      // COMP-PATHS-EXTERNAL: list the RESOLVED docs dir (may be relocated).
      const docsDir = resolveDocsPathFromConfig(this.projectRoot, config);
      try {
        const files = this.listMarkdownFiles(docsDir, docsPrefix)
          .filter(name => isListable(this.checkedRoot(docsDir), this.pathBelow(docsDir, docsPrefix, name), fromPhone(req)));
        res.json({ files });
      } catch (err) {
        res.status(500).json({ error: err.message });
      }
    });

    // REST endpoint: POST /api/canvas/open — agent can tell the canvas to load a file
    // Optional: { path, anchor } — anchor scrolls to a heading after opening
    // Special: vision://surface opens the vision surface tab
    app.post('/api/canvas/open', (req, res) => {
      const filePath = req.body.path;
      const anchor = req.body.anchor;
      if (!filePath) return res.status(400).json({ error: 'path required' });

      // Handle vision:// scheme — no file read, just broadcast open
      if (filePath.startsWith('vision://')) {
        this.broadcast({ type: 'openFile', path: filePath, content: null, rendererType: 'vision' });
        return res.json({ ok: true, path: filePath });
      }

      // Handle graph:// scheme — opens a named graph in the GraphRenderer
      if (filePath.startsWith('graph://')) {
        this.broadcast({ type: 'openFile', path: filePath, content: null, rendererType: 'graph' });
        return res.json({ ok: true, path: filePath });
      }

      try {
        const content = readProjectFile(this.projectRoot, filePath, fromPhone(req));
        this.broadcast({ type: 'openFile', path: filePath, content, anchor }, this.namedFile(filePath));
        res.json({ ok: true, path: filePath, anchor });
      } catch (err) { sendFileError(res, err); }
    });

    // REST endpoint: POST /api/canvas/scroll — scroll to a heading in an open tab
    // { anchor, path? } — path switches tab first (file must already be open)
    app.post('/api/canvas/scroll', (req, res) => {
      const { anchor, path: filePath } = req.body;
      if (!anchor) return res.status(400).json({ error: 'anchor required' });
      this.broadcast({ type: 'scrollTo', anchor, path: filePath }, this.namedFile(filePath));
      res.json({ ok: true, anchor, path: filePath });
    });

    // REST endpoint: POST /api/canvas/close — close a tab (or all tabs)
    // { path? } — close specific tab, or omit to close all
    app.post('/api/canvas/close', (req, res) => {
      const filePath = req.body.path;
      this.broadcast({ type: 'closeFile', path: filePath || null }, this.namedFile(filePath));
      res.json({ ok: true, path: filePath || 'all' });
    });

    // WebSocket endpoint: /ws/files
    this.wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });

    this.wss.on('connection', (ws, req) => {
      this.clients.add(ws);
      if (fromPhone(req)) this.phones.add(ws);
      console.log(`[file-watcher] Client connected (${this.clients.size} total)`);

      ws.on('close', () => {
        this.clients.delete(ws);
        console.log(`[file-watcher] Client disconnected (${this.clients.size} total)`);
      });

      ws.on('error', (err) => {
        console.error('[file-watcher] WebSocket error:', err.message);
        this.clients.delete(ws);
      });
    });

    // Watch docs/ directory
    if (watch) this.startWatching();
    console.log('File watcher WebSocket server attached at /ws/files');
  }

  startWatching() {
    const debounceMap = new Map();

    /**
     * @param {object} [opts]
     * @param {boolean} [opts.recursive=true] fs.watch recursion.
     * @param {number} [opts.debounceMs=100] leading-edge suppression window.
     *
     *   Pass 0 for watches that coalesce their own events, including
     *   overlapping Markdown paths under docs, features and Ideabox.
     */
    const watchDir = (dir, prefix, onChanged, fileFilter = (f) => f.endsWith('.md'), opts = {}) => {
      const { recursive = true, debounceMs = 100 } = opts;
      if (!fs.existsSync(dir)) {
        console.warn(`[file-watcher] ${prefix}/ directory not found, skipping watch`);
        return;
      }
      try {
        const watcher = fs.watch(dir, { recursive }, (eventType, filename) => {
          if (!filename || !fileFilter(filename)) return;

          const relativePath = path.join(prefix, filename);
          // COMP-PATHS-EXTERNAL: derive the real path from the WATCHED dir, not
          // by re-rooting under this.projectRoot — the dir may be relocated outside
          // the workspace. Byte-identical to the old form for an in-root dir.
          const fullPath = path.join(dir, filename);

          // Debounce: ignore events within debounceMs of each other for the same file
          if (debounceMs > 0) {
            const now = Date.now();
            const lastEvent = debounceMap.get(relativePath);
            if (lastEvent && now - lastEvent < debounceMs) return;
            debounceMap.set(relativePath, now);
          }

          onChanged(relativePath, fullPath);
        });
        // A watcher can die AFTER construction, and fs.watch reports that as an
        // 'error' event, not a throw — with no handler Node has historically
        // treated it as unhandled. Either way the failure was completely silent:
        // the pane simply stops updating.
        //
        // An ordinary document can be read again on refresh. Do not poll
        // the document tree. Shared records also feed the live store, so
        // their watch gets one startup check below.
        watcher.on?.('error', (err) => {
          console.error(`[file-watcher] watch on ${prefix}/ died — changes there stop live-updating until restart: ${err?.message}`);
        });
        this.watchers.push(watcher);
      } catch (err) {
        console.error(`[file-watcher] Failed to watch ${prefix}/:`, err.message);
      }
    };

    // Watch docs/ — broadcast fileChanged events. COMP-PATHS-EXTERNAL: watch
    // the RESOLVED absolute dir (may be relocated outside this.projectRoot).
    const config = loadProjectConfig();
    // Linux recursive watches enumerate existing subdirectories at startup.
    const ideaboxPath = resolveIdeaboxPathFromConfig(this.projectRoot, config);
    const ideaboxDir = path.dirname(ideaboxPath);
    // The projection's directory may not exist yet in a project that has never
    // rendered one. Create it, or the watch is skipped and the very first CLI
    // write — the one most likely to be watched for — silently does not refresh.
    try { fs.mkdirSync(ideaboxDir, { recursive: true }); } catch { /* read-only tree — watchDir skips */ }
    const docsPrefix = config.paths?.docs || 'docs';
    const docsDir = resolveDocsPathFromConfig(this.projectRoot, config);
    const featuresDir = resolveFeaturesPathFromConfig(this.projectRoot, config);
    const projectionInDocs = path.relative(docsDir, ideaboxPath);
    const isMarkdownDoc = projectionInDocs.endsWith('.md') && !path.isAbsolute(projectionInDocs)
      && !projectionInDocs.startsWith('..' + path.sep);
    // The same check as the file route: a page gets no text here that it could not open there.
    const broadcastDoc = (relativePath, fullPath) => {
      const dir = [docsDir, featuresDir, ideaboxDir].find(d => !path.relative(d, fullPath).startsWith('..')) ?? this.projectRoot;
      const root = this.checkedRoot(dir);
      try {
        const content = readProjectFile(root, path.relative(root, fullPath), false); // broadcast() leaves the phones out
        this.broadcast({ type: 'fileChanged', path: relativePath, content }, fullPath);
      } catch (err) {
        if (err.status === 404) return; // removed again
        console.warn(`[file-watcher] WARNING the change of ${relativePath} was not sent to open pages: ${err.message}`);
      }
    };
    // A truncate and its following write can deliver separate events. Read
    // the final contents once, even when both docs and features observe them.
    const pendingDocs = new Map();
    const sendPending = (relativePath, fullPath) => {
      clearTimeout(pendingDocs.get(fullPath)?.timer);
      pendingDocs.delete(fullPath);
      broadcastDoc(relativePath, fullPath);
      this.onDocChanged?.(fullPath); // also when the file is gone
    };
    this.watchers.push({
      flush() {
        for (const [fullPath, { relativePath }] of [...pendingDocs]) sendPending(relativePath, fullPath);
      },
      close() {
        for (const { timer } of pendingDocs.values()) clearTimeout(timer);
        pendingDocs.clear();
      },
    });
    const queueDoc = (relativePath, fullPath) => {
      if (fullPath === ideaboxPath && isMarkdownDoc) return this._ideaboxDebouncer.trigger();
      clearTimeout(pendingDocs.get(fullPath)?.timer);
      const timer = setTimeout(() => sendPending(relativePath, fullPath), 100);
      pendingDocs.set(fullPath, { relativePath, timer });
    };
    // Recursive Linux watches can lose atomic replacements. Coalesce both
    // sources before publishing the projection on the two socket channels.
    watchDir(docsDir, docsPrefix, queueDoc, undefined, { debounceMs: 0 });

    // Watch features/ — notify for auto-reseed into vision store.
    // Not where the docs watch already reports the same files (the default
    // paths): the reseed resets every status and drops every blocks/supports
    // link that lives only in the store, so a document save must not start it.
    const featuresPrefix = config.paths?.features || 'docs/features';
    const docsReportFeatures = isReportedByDocsWatch({ docsDir, docsPrefix, featuresDir, featuresPrefix });
    watchDir(featuresDir, featuresPrefix, (relativePath, fullPath) => {
      queueDoc(relativePath, fullPath);
      if (!docsReportFeatures && typeof this.onFeatureChanged === 'function') {
        this.onFeatureChanged(relativePath);
      }
    });

    // A new record becomes an item at once (C6-D-5). Its folder may come in whole, so a folder counts as well as a file. Where
    // the features directory is still missing, the first record makes it: the docs watch root sees that.
    const records = createTrailingDebouncer(() => this.onRecordChanged?.(), 150);
    const recordsRoot = fs.existsSync(featuresDir) ? featuresDir : docsDir;
    watchDir(recordsRoot, relForDisplay(this.projectRoot, recordsRoot), () => records.trigger(),
      (f) => path.basename(f) === 'feature.json' || path.dirname(path.join(recordsRoot, f)) === featuresDir, { debounceMs: 0 });
    // The records of an enrolled project.
    watchDir(path.join(this.projectRoot, '.compose/roadmaps'), '.compose/roadmaps', () => records.trigger(),
      (f) => path.basename(f) === 'feature.json', { debounceMs: 0 });
    // On macOS fs.watch can return before the OS starts reporting changes.
    // After each start, give enrolled records one late read. Reuse the normal
    // coalescer and project context, including on a same-project restart.
    const catchUp = isEnrolled(this.projectRoot) ? setTimeout(records.trigger, 1000) : null;
    catchUp?.unref();
    this.watchers.push({
      flush: records.flush,
      close() { clearTimeout(catchUp); records.cancel(); },
    });

    // Watch pipelines/ for *.stratum.yaml changes (COMP-PIPE-EDIT-6). A spec the
    // pipeline editor has open can be edited externally (another writer, the user
    // editing the file directly). The editor store lives on the VISION WS, not
    // /ws/files, so emit a DEDICATED `specChanged` message via the onSpecChanged
    // callback (wired in server/index.js to visionServer.broadcastMessage), NOT a
    // `fileChanged` on this server's /ws/files. The payload carries `file` as a
    // BASENAME because editorSpecFile is a bare filename (a prefixed relative path
    // would never match the store's compare).
    const pipelinesDir = path.join(this.projectRoot, 'pipelines');
    watchDir(pipelinesDir, 'pipelines', (relativePath, fullPath) => {
      if (typeof this.onSpecChanged === 'function') {
        this.onSpecChanged(buildSpecChangedMessage(path.basename(fullPath), relativePath, fullPath));
      }
    }, isStratumSpecFile);

    // Watch the ideabox projection → `ideaboxUpdated` on the VISION WS (IDEA-24).
    //
    // A CLI ideabox write goes straight to the record store; it never reaches
    // `server/ideabox-routes.js`, which is the only thing that broadcasts. So an
    // open cockpit or mobile client kept showing the pre-write list until someone
    // reloaded it by hand. The `fileChanged` this file already emits for the same
    // write goes out on /ws/files, which neither ideabox client subscribes to.
    //
    // THE PROJECTION IS THE TRIGGER, NOT THE PAYLOAD. Clients respond by
    // re-fetching GET /api/ideabox, which reads RECORDS — the markdown is never
    // parsed to serve a read (COMP-PLAN-IDEA-UNIFY D21). The projection is used
    // only as the signal, and it is a sound one because `ideabox-ops.js`
    // guarantees the record is durable BEFORE the render: an event from this
    // watch can never arrive ahead of the data the re-fetch will return.
    //
    // Two consequences, both accepted:
    //  - An API-driven mutation broadcasts twice (the route's own, then this
    //    one). The re-fetch is idempotent, and suppressing the echo would need a
    //    "did I just write this?" mtime handshake — a race, to save one GET.
    //  - A write whose render FAILED does not notify. That is the
    //    `projectionStale` path: the writer is already told, and `compose ideabox
    //    render` both repairs the file and fires this watch.
    //
    // Watched NON-recursively on the projection's own parent so a relocated
    // `paths.ideabox` outside `paths.docs` still works.
    //
    // Raw fs events are coalesced by a TRAILING debouncer rather than the
    // leading-edge one `watchDir` applies (hence `debounceMs: 0`): see
    // `createTrailingDebouncer` for why the LAST event is the one that has to
    // survive here. That also folds the rename+change pair of a single atomic
    // publish into one broadcast.
    const ideaboxRelative = relForDisplay(this.projectRoot, ideaboxPath);
    this._ideaboxDebouncer = createTrailingDebouncer(() => {
      if (isMarkdownDoc) broadcastDoc(path.join(docsPrefix, projectionInDocs), ideaboxPath);
      if (typeof this.onIdeaboxChanged === 'function') {
        this.onIdeaboxChanged(buildIdeaboxUpdatedMessage(ideaboxRelative));
      }
    }, IDEABOX_COALESCE_MS);
    watchDir(
      ideaboxDir,
      relForDisplay(this.projectRoot, ideaboxDir),
      () => this._ideaboxDebouncer.trigger(),
      (f) => isIdeaboxProjectionFile(f, path.basename(ideaboxPath)),
      { recursive: false, debounceMs: 0 },
    );

    // Watch .compose/data/ for changes of a build record: the latest one, and the ones beside it
    const self = this;
    const dataDir = path.join(this.projectRoot, '.compose', 'data');
    let dataDirWatcherRegistered = false;

    // Guarantee .compose/data/ exists before registering the watcher
    ensureDataDir();

    const registerDataWatcher = () => {
      if (dataDirWatcherRegistered) return;
      if (!fs.existsSync(dataDir)) return;
      dataDirWatcherRegistered = true;

      const latest = path.basename(recordFiles(dataDir)[0]);
      const isOther = (f) => path.dirname(f) === RECORDS_FOLDER && f.endsWith('.json');
      watchDir(dataDir, '.compose/data', (relativePath, fullPath) => {
        if (path.basename(fullPath) !== latest) return self.onOtherBuildsChanged?.();
        let state = null;
        try {
          if (fs.existsSync(fullPath)) {
            state = JSON.parse(readPlainFile(fullPath));
          }
        } catch { /* parse error or ENOENT — state stays null */ }

        if (typeof self.onBuildStateChanged === 'function') {
          self.onBuildStateChanged(state);
        }
      }, (f) => f === latest || isOther(f));
    };

    registerDataWatcher();
  }

  /** The file a canvas message names, as an absolute path. Null for the surfaces that are no file. */
  namedFile(name) {
    if (typeof name !== 'string' || !name || /^(vision|graph):\/\//.test(name)) return null;
    return path.resolve(this.projectRoot, name);
  }

  /**
   * Send a message to every open page.
   * @param {object} message
   * @param {string|null} [file] the file the message names or carries; one that holds keys goes to no phone
   */
  broadcast(message, file = null) {
    const data = JSON.stringify(message);
    const notForPhones = file !== null && holdsKeys(file);
    for (const client of this.clients) {
      if (notForPhones && this.phones.has(client)) continue;
      if (client.readyState === 1) {
        try {
          client.send(data);
        } catch (err) {
          console.error('[file-watcher] Broadcast error:', err.message);
        }
      }
    }
  }

  listMarkdownFiles(dir, prefix) {
    const results = [];
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const relativePath = path.join(prefix, entry.name);
        if (entry.isDirectory()) {
          results.push(...this.listMarkdownFiles(path.join(dir, entry.name), relativePath));
        } else if (entry.name.endsWith('.md')) {
          results.push(relativePath);
        }
      }
    } catch {
      // Directory might not exist or be readable
    }
    return results;
  }

  /** Send updates still waiting out their window; stopWatching() drops them. */
  flushPending() {
    for (const watcher of this.watchers) watcher.flush?.();
    this._ideaboxDebouncer?.flush();
  }

  stopWatching() {
    for (const watcher of this.watchers) {
      watcher.close();
    }
    // AFTER the watchers: cancelling first would leave a window in which a last
    // fs event re-arms the timer, and a pending timer holds the event loop open.
    this._ideaboxDebouncer?.cancel();
    this.watchers = [];
  }

  close() {
    this.stopWatching();
    for (const client of this.clients) {
      client.close();
    }
    this.clients.clear();
    if (this.wss) this.wss.close();
  }
}
