/**
 * What test/write-authority.test.js asks each mounted route. A route that is not named here fails the test, so somebody has to
 * look at what a new one does to a caller without a sign of the person.
 */
import { CODE, SESSION } from './every-route-server.js';

const PAIRING = /^wrote project\/\.compose\/data\/(remote-auth\.json|remote-auth-audit\.log|\.gitignore)$/;
/** Writes that everybody on this computer may ask for: `changes` is all they may do, with the reason. The rest answers 401. */
export const OPEN_WRITES = {
  'POST /api/desktop/access': { body: {}, status: 200 },
  'POST /api/auth/pair/init': { body: {}, status: 401 }, // these four ask for the key themselves
  'DELETE /api/auth/devices/:id': { status: 401 },
  'POST /api/auth/rotate-secret': { body: {}, status: 401 },
  'POST /api/auth/revoke-all': { body: {}, status: 401 },
  'POST /api/auth/pair/complete': { body: { code: '{code}', device_name: 'made up' }, status: 200, changes: PAIRING, why: 'the code the person was shown is the sign' },
  'POST /api/auth/refresh': { body: { refresh_token: '{refresh}' }, status: 200, changes: PAIRING, why: 'the token of the paired device is the sign' },
  'POST /api/canvas/open': { body: { path: `docs/features/${CODE}/design.md` }, status: 200 },
  'POST /api/canvas/scroll': { body: { path: `docs/features/${CODE}/design.md`, anchor: 'made-up-work' }, status: 200 },
  'POST /api/canvas/close': { body: { path: `docs/features/${CODE}/design.md` }, status: 200 },
  'POST /api/export/roadmap-graph': { body: { nodes: [], edges: [] }, status: 200 },
  'POST /api/projects/:name/graph/export': { path: '/api/projects/made-up/graph/export', body: { nodes: [], edges: [] }, status: 200 },
  'POST /api/wiki/query/graph': { body: { workspace: 'wiki-eng', all: true }, status: 200 },
  'POST /api/wiki/query/doc_by_path': { body: { workspace: 'wiki-eng', path: 'docs/a.md' }, status: 200 },
  'POST /api/wiki/query/:name': { path: '/api/wiki/query/search', body: { workspace: 'wiki-eng', q: 'made up' }, status: 200 },
};

/** The routes that were open once and did something. Each request is one that has its effect as soon as the route is open again. */
export const CLOSED_AGAIN = {
  'POST /api/agent/activity': { body: { tool: 'Edit', input: { file_path: `docs/features/${CODE}/design.md` }, sessionId: SESSION }, times: 4, does: /^started claude -p Summarize/ },
  'POST /api/agent/error': { body: { tool: 'Bash', input: { command: 'x' }, error: 'it failed', sessionId: 'nobody-knows-it' }, does: /^changed what the server holds/ },
  'POST /api/session/start': { body: { source: 'startup', sessionId: 'nobody-knows-it' }, does: /^changed what the server holds/ },
  'POST /api/session/end': { body: { reason: 'completed', sessionId: SESSION }, does: /^started claude -p .*--dangerously-skip-permissions/ },
  'POST /api/graph/layout': { body: { positions: { [CODE]: { x: 1, y: 2 } } }, does: /^wrote project\/\.compose\/data\/graph-layout\.json/ },
};

/** What a read may do besides answering, with the reason. */
export const READ_CHANGES = {
  'GET /api/environment-health': [/^started network https:\/\/registry\.npmjs\.org$|^wrote home\/\.compose\/version-cache\.json$/, 'asks which version is the newest, at most once a day'],
  'GET /api/efforts': [/^started claude -p/, 'a short line about running work, without tools, with a gap and a daily limit'],
  'GET /api/vision/gates': [/^wrote project\/\.compose\/data\/vision-state\.json$|^changed what the server holds$/, 'an approval whose time has run out is kept as expired'],
  'GET /api/vision/gates/:id': [/^wrote project\/\.compose\/data\/vision-state\.json$|^changed what the server holds$/, 'an approval whose time has run out is kept as expired'],
  'GET /api/decisions': [/^started git .*fetch/, 'takes in the newest records of the team'],
};

/** The addresses that may read the owner's queue (`queueRead` of the server, word for word), and only where Cadence is there. */
export const QUEUE_READS = ['GET /api/fleet', 'GET /api/cadence-ui/belt'];

const cut = '?cut={cut}';
/** Reads that need more than their path. Every other GET is asked as it is. */
export const READ_PATHS = {
  'GET /api/build/feature-check': '/api/build/feature-check?featureCode=' + CODE,
  'GET /api/build/gsd-check': '/api/build/gsd-check?featureCode=' + CODE,
  'GET /api/build/start-status': '/api/build/start-status?request=8d0c63b2-9f0c-4a8f-9d57-2f0c0b7a7f11',
  'GET /api/build/work/:id/contents': '/api/build/work/{work}/contents',
  'GET /api/evidence': '/api/evidence?feature=' + CODE,
  'GET /api/file': '/api/file?path=ROADMAP.md',
  'GET /api/lifecycle/budget': '/api/lifecycle/budget?featureCode=' + CODE,
  'GET /api/pipeline/chat': '/api/pipeline/chat?file=mine.stratum.yaml',
  'GET /api/pipeline/runners': '/api/pipeline/runners?file=mine.stratum.yaml',
  'GET /api/pipeline/spec': '/api/pipeline/spec?file=mine.stratum.yaml',
  'GET /api/pipeline/templates/:id/spec': '/api/pipeline/templates/made-up/spec',
  'GET /api/projects/:name/doc': '/api/projects/made-up/doc?id=' + CODE,
  'GET /api/projects/:name/graph': '/api/projects/made-up/graph',
  'GET /api/wiki/note': '/api/wiki/note?workspace=wiki-eng&id=made-up',
  'GET /api/wiki/feeds/upcoming_calls': '/api/wiki/feeds/upcoming_calls?workspace=wiki-eng',
  'GET /api/ribbon': '/api/ribbon?from=2026-12-28T00:00:00%2B00:00&to=2026-12-28T10:00:00%2B00:00',
  'GET /api/roadmap/map/entry': '/api/roadmap/map/entry?id=' + CODE,
  'GET /api/builds/activity': '/api/builds/activity' + cut,
  'GET /api/builds/activity/replay': '/api/builds/activity/replay?from=2026-12-28T00:00:00Z&until=2026-12-28T10:00:00Z',
  'GET /api/units/:id/activity': `/api/units/${CODE}/activity` + cut,
  'GET /api/roadmap/reader/activity': '/api/roadmap/reader/activity' + cut,
  'GET /api/roadmap/reader/composition': '/api/roadmap/reader/composition' + cut,
  'GET /api/roadmap/reader/export': '/api/roadmap/reader/export' + cut,
  'GET /api/roadmap/reader/file': `/api/roadmap/reader/file${cut}&id=${CODE}&name=design.md`,
  'GET /api/roadmap/reader/history': '/api/roadmap/reader/history' + cut,
  'GET /api/research/proposals/:id': '/api/research/proposals/{proposal}',
  'GET /api/roadmap/reader/plan': '/api/roadmap/reader/plan' + cut,
  'GET /api/roadmap/reader/history/plans': '/api/roadmap/reader/history/plans' + cut,
  'GET /api/vision/gates/:id': '/api/vision/gates/{gate}',
  'GET /api/vision/gates/:id/change': '/api/vision/gates/{gate}/change',
  'GET /api/vision/items/:id': '/api/vision/items/{item}',
  'GET /api/vision/items/:id/artifacts': '/api/vision/items/{item}/artifacts',
  'GET /api/vision/items/:id/lifecycle': '/api/vision/items/{item}/lifecycle',
  'GET /api/vision/items/:id/loops': '/api/vision/items/{item}/loops',
  'GET /api/work-control/comparison': '/api/work-control/comparison?from=2026-12-01&through=2026-12-02',
};

/** Reads this made-up project gets no answer from. They are asked all the same, and nothing here counts as a proof of them. */
const KEY_ASKED = 'asks for the key itself';
const RECORDS = 'needs records of work that only a used project has';
export const NOT_REACHED = {
  'GET /api/auth/pair/status': KEY_ASKED,
  'GET /api/auth/devices': KEY_ASKED,
  'GET /api/agent/:id': 'needs a running agent',
  'GET /api/build/retry-preview': 'needs a build that failed',
  'GET /api/stratum/flows/:flowId': 'needs a run of the engine',
  'GET /api/stratum-ui/specs/:name': 'needs a saved pipeline of the engine',
  'GET /api/snapshot': 'needs an open page',
  ...Object.fromEntries(['decisions/ledger-line', 'decisions/queue-entry', 'design-review/page', 'design-review/return', 'discussions', 'efforts/cite', 'evidence/:id', 'ideabox/claims', 'launch/jobs', 'launch/list',
    'launch/plan', 'process/evidence', 'process/observations/source', 'projects/:name/doc', 'research/source', 'review-evidence/compare', 'roadmap/execution', 'roadmap/execution/status',
    'roadmap/map/ideas', 'roadmap/reader/comparison', 'roadmap/reader/history/plans', 'units/:id/file', 'units/:id/record', 'usage/hourly/calls',
    'vision/gates/:id/versions/:version'].map(path => ['GET /api/' + path, RECORDS])),
};

/** The page itself. Answered only where it has been built. */
export const PAGES = { 'GET /overview': '/overview', 'GET /^\\/m(\\/|$)/': '/m/' };

/** What is mounted for a whole path instead of one route: proxies, each with a request of both kinds, and what only reads the body. */
export const MOUNTS = {
  'USE /api/stratum-ui': ['GET /api/stratum-ui/runs', 'POST /api/stratum-ui/anything'],
  'USE /api/cadence-ui': ['GET /api/cadence-ui/belt', 'POST /api/cadence-ui/anything'],
  'USE /api/wiki': ['GET /api/wiki/anything', 'POST /api/wiki/anything'],
  'USE /api/stratum/': ['GET /api/stratum/anything', 'POST /api/stratum/anything'],
  'USE /assets': ['GET /assets/none.js'],
  // The larger confirmation parser reads JSON only. POST still has to pass the write check.
  'USE /api/build/start': ['POST /api/build/start'],
  'USE /api/export': [], 'USE /api/projects': [], 'USE /api/design-review': [], 'USE /api/pipeline/save': [],
};
/** Stands in front of every route: the body, the desktop check, this door, the project of a request. One more needs a look too. */
export const IN_FRONT = 12;
