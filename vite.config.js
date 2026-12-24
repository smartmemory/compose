import react from '@vitejs/plugin-react'
import path from 'node:path'
import { realpathSync } from 'node:fs'
import { defineConfig, searchForWorkspaceRoot } from 'vite'
import { resolveStratumUi } from './lib/stratum-ui-link.js'
import { resolveCadenceUiDir } from './lib/cadence-ui-link.js'
import { resolveWikiComponentsDir } from './lib/wiki-components-link.js'
import { noticePlugin } from './scripts/notice.mjs'
import { cadenceServerPlugin } from './scripts/cadence-server.mjs'

// COMPOSE-STRAT-TAB-1 / STRAT-COMPONENTS-PUBLISH-1: `@smartmemory/stratum-ui` is the sibling stratum/ui
// source on the Mac, else the installed npm package (CI, published npm); with neither, the alias points at
// a stub and the Stratum tab is hidden (`__STRATUM_UI__` false).
const stratumUi = resolveStratumUi()
// COMPOSE-WIKI-TAB-1: `@wiki/components` is the wiki checkout's components package, same rule (`__WIKI_COMPONENTS__`).
const wikiComponents = resolveWikiComponentsDir()
// COMPOSE-CADENCE-TAB-1: `@cadence/ui` is the Cadence checkout's ui package, same rule (`__CADENCE_UI__`).
const cadenceUi = resolveCadenceUiDir()
// The API server's port: VITE_API_PORT (COMP-ROADMAP-SCREEN-TWO-WAYS-1, a second dev UI at a second server),
// else PORT, else 4001 (server/index.js `process.env.PORT || 4001`; COMP-UI-AUDIT-FIXES-1).
// A worktree may share installed packages with a separate checkout. Inter's CSS
// uses /@fs/ font URLs. Expose only that package's font assets beyond this root.
const fontFiles = realpathSync(path.resolve(__dirname, 'node_modules/@fontsource-variable/inter/files'))
const apiPort = Number(process.env.VITE_API_PORT) || Number(process.env.PORT) || 4001

// The packaged build writes NOTICE from what it bundles (COMPOSE_NOTICE, set by `build:package`).
const notice = noticePlugin({ mode: process.env.COMPOSE_NOTICE, root: __dirname })

export default defineConfig({
  // Linked worktrees share packages, but their optimized React chunks refer
  // to different checkout roots. Never replace another running app's cache.
  cacheDir: path.join(__dirname, '.vite'),
  plugins: [react(), notice.main, cadenceServerPlugin({ uiDir: cadenceUi })],
  worker: { plugins: notice.worker },
  define: { __STRATUM_UI__: JSON.stringify(Boolean(stratumUi)), __CADENCE_UI__: JSON.stringify(Boolean(cadenceUi)), __WIKI_COMPONENTS__: JSON.stringify(Boolean(wikiComponents)) },
  resolve: {
    // One React copy: the sibling packages must use Compose's. The wiki package's bare imports would
    // otherwise resolve from the wiki checkout's own node_modules (React 18).
    dedupe: ['react', 'react-dom', '@dagrejs/dagre', 'lucide-react', 'date-fns', 'd3-force', 'd3-quadtree', 'react-markdown', 'remark-gfm', 'three', 'pixi.js'],
    alias: [
      { find: '@', replacement: path.resolve(__dirname, './src') },
      { find: /^@smartmemory\/stratum-ui\/styles\.css$/, replacement: stratumUi ? stratumUi.styles : path.resolve(__dirname, './src/lib/stratum-ui-stub.css') },
      // COMP-SUBAPP-STRAT-AUTHOR-1: the builder entry (FlowBuilder), same rule; its own stub when absent.
      { find: /^@smartmemory\/stratum-ui\/builder$/, replacement: stratumUi?.builder ?? path.resolve(__dirname, './src/lib/stratum-ui-builder-stub.js') },
      { find: /^@smartmemory\/stratum-ui$/, replacement: stratumUi ? stratumUi.entry : path.resolve(__dirname, './src/lib/stratum-ui-stub.js') },
      { find: '@cadence/ui/styles.css', replacement: cadenceUi ? path.join(cadenceUi, 'src/styles.css') : path.resolve(__dirname, './src/lib/cadence-ui-stub.css') },
      { find: /^@cadence\/ui$/, replacement: cadenceUi ? path.join(cadenceUi, 'src/index.ts') : path.resolve(__dirname, './src/lib/cadence-ui-stub.js') },
      // COMPOSE-WIKI-GRAPH-1b: the Graph is its own entry (before the bare rule), lazy-loaded by WikiView; absent package = the graph stub.
      { find: /^@wiki\/components\/graph$/, replacement: wikiComponents ? path.join(wikiComponents, 'src/graph/index.js') : path.resolve(__dirname, './src/lib/wiki-components-graph-stub.js') },
      { find: /^@wiki\/components$/, replacement: wikiComponents ? path.join(wikiComponents, 'src/index.js') : path.resolve(__dirname, './src/lib/wiki-components-stub.js') },
    ],
  },
  // The Graph's layout workers are `new Worker(new URL('./forceWorker*.js', import.meta.url))` inside the package. In dev a package outside the
  // project (the sibling checkout) or a pre-bundled one breaks them (403 / 404 on the worker file), so the alias names are not pre-bundled
  // (the alias name, not the package name) and, with a sibling checkout, the dev server may serve it. Builds need neither.
  optimizeDeps: { exclude: ['@wiki/components', '@wiki/components/graph'] },
  server: {
    // Loopback only: WIKI-FRAME-LOOSEN-1 allows exactly http://127.0.0.1:5195 as a frame origin.
    host: '127.0.0.1',
    headers: { 'Content-Security-Policy': "frame-ancestors 'none'" }, // as refuseFraming in server/desktop-access.js
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), fontFiles, ...(wikiComponents ? [wikiComponents] : [])] },
    port: Number(process.env.VITE_PORT) || 5195, // the supervisor and cockpit.sh already honour VITE_PORT
    strictPort: true,
    // Don't watch dependency, build, runtime-state or docs trees: watching them made vite the box's top fs-event producer.
    // Nor the sessions' git worktrees (COMP-WIKI-GRAPH-SURFACES-1): every index.html a session's `git worktree add` or
    // `remove` wrote there full-reloaded the owner's open cockpit (10 reloads in 6 s at 02:41 on 2026-11-02, two worktrees),
    // throwing the Wiki tab back to Search and the graph's view away. Anchored to this root: the watcher matches with `dot`
    // on absolute paths, so a bare `**/.worktrees/**` would also blind a dev server started inside a worktree to its own
    // sources. test/vite-watch.test.js pins the list.
    watch: { ignored: [`${__dirname}/.vite/**`, '**/node_modules/**', '**/dist/**', '**/.compose/**', '**/docs/**', `${__dirname}/.worktrees/**`] },
    // The API port follows PORT, as server/index.js and server/supervisor.js do (COMP-UI-AUDIT-FIXES-1):
    // a hardcoded 4001 sent a second dev server's calls to the owner's live API.
    proxy: {
      '/api': `http://127.0.0.1:${apiPort}`,
      '/ops-status': `http://127.0.0.1:${apiPort}`,
      // Only proxy file-watcher and vision WS — agent connects directly to AGENT_PORT (4002)
      '/ws/files': { target: `ws://127.0.0.1:${apiPort}`, ws: true },
      '/ws/vision': { target: `ws://127.0.0.1:${apiPort}`, ws: true },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Mobile app gets its own chunk so desktop never pulls it in.
          if (id.includes('/src/mobile/')) return 'mobile';
          // Cytoscape and graph stuff stays in 'graph' (desktop only)
          if (id.includes('cytoscape')) return 'graph';
          // Existing diagram libs already auto-chunked; let Vite continue handling them.
        },
      },
    },
  },
});
