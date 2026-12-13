/**
 * test/helpers/smartmemory-stub.js — a raw node:http stub of SmartMemory's CRUD
 * routes, shared by every suite that exercises the SmartMemory fluid provider.
 *
 * Extracted from `test/fluid-smartmemory-provider.test.js` (COMP-FOH FOH-1 S02)
 * when the conformance suite needed the same wire contract
 * (COMP-FLUID-SEAM-GUARANTEES). Extracted rather than copied on purpose: THE
 * STUB IS THE WIRE CONTRACT, and a second copy would be a second opinion about
 * what the server does — drifting silently the first time either is corrected.
 *
 * It deliberately reproduces two server behaviours that broke earlier revisions
 * of the provider, so a regression to them fails a test:
 *   - it stamps its own `metadata.created_at` on every add
 *   - its PATCH metadata merge is a ONE-LEVEL spread, not a deep merge
 *   - COMP-RECORDS-SM-DRAIN-1 fix r1: an add carrying a replaced state or a replacement
 *     pointer is refused whole with 500 (core lifecycle_notes.refuse_caller_replaced,
 *     raised as ReplacedStateRefused, which /memory/add answers as a 500), a PATCH drops
 *     those keys (lifecycle_notes.without_caller_links), and only
 *     POST /memory/{old}/supersede-link sets them; a linked old item is hidden from reads
 *     (the current reader hides a predecessor), so a later link naming it answers 404.
 *   - COMP-RECORDS-SM-APPLY-SETTING-1, opt-in: `server.__policy = 'propose'` makes the
 *     workspace hold replacements, so a supersede-link answers 409 (core held_supersession
 *     refuse_general_replace); `'retire'` lets it apply. GET/PATCH
 *     /memory/workspaces/{id}/settings serve and set `review.supersession` (calls recorded in
 *     `server.__settingsCalls`); `server.__settingsMode = 'refuse-loosen'` answers a PATCH with
 *     403 settings_loosen_refused (a key without `admin:settings`), `'refuse-all'` answers GET
 *     and PATCH with 403 (a key without the `teams` scopes). Unset, nothing changes for other suites.
 *   - COMP-RECORDS-SM-DRAIN-1 fix r2: a PATCH of a decision item that would change any field
 *     but the caller-editable ones answers 409 decision_history_protected (service_common
 *     decision_history.refuse_decision_lifecycle_edit); refusals are recorded in
 *     `server.__decisionRefusals`. Lists: lib/smartmemory-decision-guards.js.
 *
 * No express, no mocking library.
 */

import http from 'node:http';

import { SmartMemoryFluidProvider } from '../../lib/fluid/smartmemory-provider.js';

/** Servers opened by `withProvider`, closed by the importing suite's `after`. */
export const servers = [];

// COMP-RECORDS-SM-DRAIN-1 fix r2: the guarded-field lists live in ONE place, the module the
// mirror itself checks against, so the stub and the sender cannot disagree.
import { LINK_FIELDS, addViolations, patchViolation } from '../../lib/smartmemory-decision-guards.js';

export { LINK_FIELDS };

/** The keys refuse_caller_replaced (lifecycle_notes.py:297) refuses on a new record's add, root and metadata. */
const replacedClaims = (body) => addViolations(body);

export function makeServer() {
  const items = new Map();
  // Items replaced through supersede-link: hidden from default reads (GET, PATCH, list, a later link).
  const hidden = new Set();
  const seen = [];
  // FOH-5 graph edges: {source_id, target_id, edge_type, properties}. Deduped by
  // (source, target, type) on write, mirroring the backends' MERGE/upsert
  // (falkordb.py:857 / sqlite.py:649) — a double-write must leave ONE edge.
  const edges = [];
  let nextId = 1;
  let clock = 0;
  // SVC-ALLOC-1 counters and the SVC-LEASE-1 lease, modelled because the
  // provider's two correctness claims now rest on them: distinct handles under
  // concurrent creates, and no lost update. A stub without them would let the
  // conformance suite's concurrency cases pass against nothing.
  const sequences = new Map();
  const locks = new Map();
  let nextToken = 1;

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let parsed = null;
      try { parsed = body ? JSON.parse(body) : null; } catch { /* ignore */ }
      const [path, query] = req.url.split('?');
      seen.push({ path, query, method: req.method, body: parsed, workspace: req.headers['x-workspace-id'] });

      const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

      if (path === '/memory/add' && req.method === 'POST') {
        const claims = replacedClaims(parsed);
        if (claims.length) {
          // The service lets ReplacedStateRefused through as a 500 (see the header).
          return json(500, { detail: `CRUD.add: new: ${claims.join(', ')} may only be set by the replace path (supersede_decision / supersede); nothing was stored` });
        }
        const id = `item-${nextId += 1}`;
        clock += 1;
        items.set(id, {
          item_id: id,
          content: parsed.content,
          memory_type: parsed.memory_type,
          // First-class field (CORE-PROPS-1): every item carries confidence,
          // defaulting to 1.0. Post CONFIDENCE-DECAY-FIELD-1 the FIELD is
          // canonical — decay moves it, and /confidence-history reads it.
          confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 1.0,
          // The server stamps created_at itself, unconditionally, overwriting
          // anything the caller sent. This is what makes a flat record mapping
          // impossible to round-trip.
          metadata: { ...parsed.metadata, created_at: `2026-01-01T00:00:${String(clock).padStart(2, '0')}Z` },
        });
        return json(200, { id, status: 'created' }); // 200, not 201
      }

      // Recall (FOH-2). `hits` is set per-test so ranking and filtering are
      // testable without a real embedding model. The stub echoes whatever the
      // test queued, in order — the provider must not reorder survivors.
      if (path === '/memory/search' && req.method === 'POST') {
        return json(200, { results: server.__hits ?? [] });
      }

      // Challenge (FOH-3). Models SmartMemory's contradiction endpoint AND its
      // load-bearing behaviour: `memory_type` is an EXACT filter (search.py:123),
      // so a queued conflict only survives when the item it references is stored
      // under the requested type. `has_conflicts`/`overall_confidence` are the
      // server's PRE-filter aggregates (challenger.py:232-262) — the provider is
      // expected to IGNORE them and recompute after its own fluid_ns/self filter.
      if (path === '/memory/reasoning/challenge' && req.method === 'POST') {
        const wantType = parsed?.memory_type;
        const kept = (server.__conflicts ?? []).filter((c) => {
          const it = items.get(c.existing_item_id);
          return it && it.memory_type === wantType; // the exact-type filter
        });
        const overall = kept.length
          ? Math.max(0, 1 - (kept.reduce((s, c) => s + (c.confidence ?? 0), 0) / kept.length) * 0.5)
          : 1.0;
        return json(200, {
          new_assertion: parsed?.assertion ?? '',
          has_conflicts: kept.length > 0,
          conflicts: kept,
          related_facts_count: kept.length,
          overall_confidence: overall,
        });
      }

      // Conviction (FOH-4). Models the POST-FIX (CONFIDENCE-DECAY-FIELD-1)
      // contract: decay reads and sets the first-class `confidence` field, and
      // /confidence-history reports the field. `__resolveMode` selects a failure
      // shape per test (same style as __hits/__conflicts):
      //   'ok' (default) | 'no-op' (200, nothing persisted) | 'malformed'
      //   (200 + HTML — the proxy-error-page case) | 'gateway-502' |
      //   'mutate-late' (never respond; mutate after __resolveLateMs — the
      //   aborted-request-whose-mutation-lands-anyway race) | 'count-jump'
      //   (two decays interleaved) | 'unattributed' (a foreign caller's decay).
      const codePointSlice = (s, n) => Array.from(String(s ?? '')).slice(0, n).join('');
      // The real service's legacy bridge (`_effective_confidence`,
      // confidence.py:12 / reasoning.py:26): read the first-class field, but
      // honour a LOWER metadata.confidence left by the old pre-fix decay path —
      // a migrated item must not reset toward 1.0. Both decay and the history
      // route read through this, exactly as the real routes do.
      const effectiveConfidence = (item) => {
        const field = typeof item.confidence === 'number' ? item.confidence : 1.0;
        const legacy = item.metadata?.confidence;
        return typeof legacy === 'number' && legacy < field ? legacy : field;
      };
      const decayItem = (item, fact) => {
        const old = effectiveConfidence(item);
        const next = Math.max(0, old - 0.5);
        clock += 1;
        const ts = `2026-01-01T00:01:${String(clock).padStart(2, '0')}Z`;
        // The real apply_decay sets the field AND the metadata mirror.
        item.confidence = next;
        item.metadata.confidence = next;
        const hist = item.metadata.confidence_history = item.metadata.confidence_history ?? [];
        hist.push({
          timestamp: ts, old_confidence: old, new_confidence: next, decay_factor: 0.5,
          reason: 'manual_resolution:accept_new', conflicting_fact: codePointSlice(fact, 200),
        });
        if (hist.length > 20) item.metadata.confidence_history = hist.slice(-20);
        item.metadata.challenged = true;
        item.metadata.challenge_count = (item.metadata.challenge_count ?? 0) + 1;
        item.metadata.last_challenged_at = ts;
      };

      if (path === '/memory/reasoning/resolve' && req.method === 'POST') {
        const mode = server.__resolveMode ?? 'ok';
        const item = items.get(parsed?.existing_item_id);
        if (!item) return json(404, { detail: 'not found' });
        const respond = () => json(200, {
          auto_resolved: false,
          resolution: parsed?.strategy ?? 'defer',
          // Deliberately ambiguous, like the real route (result.get("confidence", 0.0))
          // — a provider trusting this value instead of re-reading is a bug.
          confidence: 0.8,
          method: 'manual',
          evidence: null,
          actions_taken: [`Decayed confidence of existing fact ${parsed?.existing_item_id}`],
        });
        if (mode === 'no-op') return respond();
        if (mode === 'malformed') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>proxy error page</html>'); }
        if (mode === 'malformed-mutate') {
          // The dangerous proxy shape: the origin mutation SUCCEEDED but the
          // response was replaced by an HTML error page.
          decayItem(item, parsed?.new_fact);
          res.writeHead(200, { 'Content-Type': 'text/html' });
          return res.end('<html>proxy error page</html>');
        }
        if (mode === 'gateway-502') return json(502, { detail: 'bad gateway' });
        if (mode === 'mutate-late') {
          // Never respond: the client aborts at its deadline, but the "handler"
          // keeps going and the mutation lands afterwards. unref() so a
          // never-observed late mutation cannot hold the test process open.
          setTimeout(() => decayItem(item, parsed?.new_fact), server.__resolveLateMs ?? 100).unref();
          return undefined;
        }
        if (mode === 'count-jump') { decayItem(item, 'a foreign fact'); decayItem(item, parsed?.new_fact); return respond(); }
        if (mode === 'unattributed') { decayItem(item, 'a foreign fact'); return respond(); }
        if (mode === '404') return json(404, { detail: 'not found' });
        if (mode === 'partial-write') {
          // The pre-fix-runtime shape (CONFIDENCE-DECAY-FIELD-1's bug): the
          // metadata count + history advance but the canonical field never
          // moves. The exact-confidence clause is what catches this.
          const old = effectiveConfidence(item);
          clock += 1;
          const ts = `2026-01-01T00:01:${String(clock).padStart(2, '0')}Z`;
          (item.metadata.confidence_history = item.metadata.confidence_history ?? []).push({
            timestamp: ts, old_confidence: old, new_confidence: Math.max(0, old - 0.5),
            decay_factor: 0.5, reason: 'manual_resolution:accept_new',
            conflicting_fact: codePointSlice(parsed?.new_fact, 200),
          });
          item.metadata.challenge_count = (item.metadata.challenge_count ?? 0) + 1;
          return respond();
        }
        decayItem(item, parsed?.new_fact); // 'ok'
        return respond();
      }

      const chM = path.match(/^\/memory\/reasoning\/confidence-history\/(.+)$/);
      if (chM && req.method === 'GET') {
        // `__historyFailAfter = N`: history reads beyond the Nth return 500 —
        // drives the "reconciliation read failure is a failed attempt" branch.
        // Null-checked, not truthiness: N=0 legitimately means "every read fails".
        server.__historyCalls = (server.__historyCalls ?? 0) + 1;
        if (server.__historyFailAfter != null && server.__historyCalls > server.__historyFailAfter) {
          return json(500, { detail: 'history read failed' });
        }
        const item = items.get(decodeURIComponent(chM[1]));
        if (!item) return json(404, { detail: 'not found' });
        const hist = item.metadata.confidence_history ?? [];
        return json(200, {
          item_id: item.item_id,
          current_confidence: effectiveConfidence(item),
          challenge_count: item.metadata.challenge_count ?? 0,
          history: hist,
          history_count: hist.length,
        });
      }

      if (path === '/memory/list' && req.method === 'GET') {
        const qs = new URLSearchParams(query || '');
        let all = [...items.values()];
        const k = qs.get('metadata_key');
        const v = qs.get('metadata_value');
        all = all.filter((it) => !hidden.has(it.item_id));
        if (k) all = all.filter((it) => String(it.metadata?.[k]) === v);
        const offset = Number(qs.get('offset') ?? 0);
        const limit = Number(qs.get('limit') ?? 50);
        return json(200, { items: all.slice(offset, offset + limit), total: all.length, limit, offset });
      }

      // ── SVC-ALLOC-1: monotonic sequences ─────────────────────────────────
      //
      // `$max` then `$inc`, in that order and as two statements — the same shape
      // as sequence.py, whose module docstring records that Mongo rejects both
      // on one path. Atomic here for free: Node runs this handler to completion
      // before touching the next request, which is exactly the property the real
      // allocator buys with `findOneAndUpdate`.
      const seqNext = path.match(/^\/memory\/sequences\/([^/]+)\/next$/);
      if (seqNext && req.method === 'POST') {
        const name = decodeURIComponent(seqNext[1]);
        let value = sequences.get(name) ?? 0;
        if (typeof parsed?.floor === 'number') value = Math.max(value, parsed.floor);
        const count = parsed?.count ?? 1;
        const first = value + 1;
        value += count;
        sequences.set(name, value);
        return json(200, { name, value, first, count });
      }
      const seqPeek = path.match(/^\/memory\/sequences\/([^/]+)$/);
      if (seqPeek && req.method === 'GET') {
        const name = decodeURIComponent(seqPeek[1]);
        if (!sequences.has(name)) {
          return json(404, { detail: { reason: 'sequence_not_found', name } });
        }
        return json(200, { name, value: sequences.get(name) });
      }

      // ── SVC-LEASE-1: scoped renewable leases ─────────────────────────────
      //
      // The 409 bodies are `{detail: {reason}}` on purpose: the SDK's LockAPI
      // treats ONLY a recognised reason as control flow and raises on anything
      // else, so a stub answering a bare 409 would make contention look like a
      // coordinator failure.
      const lockRenew = path.match(/^\/memory\/locks\/([^/]+)\/renew$/);
      const lockKeyM = path.match(/^\/memory\/locks\/([^/]+)$/);
      const leaseToken = req.headers['x-lease-token'];
      const held = (key) => {
        const lock = locks.get(key);
        if (lock && lock.expiresAt <= Date.now()) { locks.delete(key); return null; }
        return lock ?? null;
      };
      if (lockRenew && req.method === 'POST') {
        const key = decodeURIComponent(lockRenew[1]);
        const lock = held(key);
        if (!lock || lock.token !== leaseToken) {
          return json(409, { detail: { reason: 'not_owner' } });
        }
        const ttl = (parsed?.ttl_seconds ?? 30) * 1000;
        lock.expiresAt = Date.now() + ttl;
        return json(200, {
          key, token: lock.token,
          expires_at: new Date(lock.expiresAt).toISOString(), ttl_remaining_ms: ttl,
        });
      }
      if (lockKeyM && req.method === 'POST') {
        const key = decodeURIComponent(lockKeyM[1]);
        if (held(key)) return json(409, { detail: { reason: 'lock_held' } });
        const ttl = (parsed?.ttl_seconds ?? 30) * 1000;
        const token = `lease-${nextToken += 1}`;
        locks.set(key, { token, expiresAt: Date.now() + ttl });
        return json(200, {
          key, token,
          expires_at: new Date(Date.now() + ttl).toISOString(), ttl_remaining_ms: ttl,
        });
      }
      if (lockKeyM && req.method === 'DELETE') {
        const key = decodeURIComponent(lockKeyM[1]);
        const lock = held(key);
        if (!lock || lock.token !== leaseToken) {
          return json(409, { detail: { reason: 'not_owner' } });
        }
        locks.delete(key);
        return json(200, { key, released: true });
      }

      // FOH-5 write: POST /memory/edge (links.py:72). The real route ALWAYS
      // answers 200 {status:"success", result}; the truth is result.edge_created,
      // which FalkorDB returns false for on a swallowed write (falkordb.py:906).
      // `__edgeMode`: 'ok' (default) | 'not-created' (the deceptive 200 +
      // edge_created:false) | 'fail' (500). A missing node is a 500, mirroring
      // SecureSmartMemory.add_edge's ValueError → route 500.
      if (path === '/memory/edge' && req.method === 'POST') {
        const mode = server.__edgeMode ?? 'ok';
        if (mode === 'fail') return json(500, { detail: 'edge write failed' });
        const src = parsed?.source_id;
        const tgt = parsed?.target_id;
        const type = parsed?.relation_type;
        if (!items.has(src) || !items.has(tgt)) {
          return json(500, { detail: 'Source or target node not found or not accessible' });
        }
        const created = mode !== 'not-created';
        if (created && !edges.some((e) => e.source_id === src && e.target_id === tgt && e.edge_type === type)) {
          edges.push({ source_id: src, target_id: tgt, edge_type: type, properties: parsed?.properties ?? {} });
        }
        return json(200, {
          status: 'success',
          source_id: src,
          target_id: tgt,
          relation_type: type,
          result: { edge_created: created, source_id: src, target_id: tgt, edge_type: type },
        });
      }

      // FOH-5 read: GET /memory/{id}/neighbors (links.py:149). Walks outgoing then
      // incoming separately (so direction is preserved), filters HAS_VERSION, and
      // dedups by (item_id, link_type, direction). MUST precede the generic
      // /memory/(.+) catch-all below, which would otherwise swallow the path.
      // `__extraNeighbors`: inject synthetic neighbours (a ghost item_id for the
      // deletion-race skip, or a non-fluid item) that the edge store cannot model.
      const neighM = path.match(/^\/memory\/([^/]+)\/neighbors$/);
      if (neighM && req.method === 'GET') {
        const id = decodeURIComponent(neighM[1]);
        // `__neighbors404`: force a 404 here while the item still resolves via
        // /list — the target-deletion race between contradictions()'s resolve and
        // its neighbours read (must map to FluidRecordNotFound, like conviction).
        if (server.__neighbors404?.has(id)) return json(404, { detail: 'Memory item not found' });
        if (!items.has(id)) return json(404, { detail: 'Memory item not found' });
        const INFRA = new Set(['HAS_VERSION']);
        const out = [];
        const seenKeys = new Set();
        const push = (neighborId, linkType, direction) => {
          if (INFRA.has(linkType)) return;
          const neighbor = items.get(neighborId);
          if (!neighbor) return; // real route hydrates the node; a gone node isn't yielded
          const key = `${neighborId}|${linkType}|${direction}`;
          if (seenKeys.has(key)) return;
          seenKeys.add(key);
          out.push({
            item_id: neighbor.item_id,
            content: neighbor.content,
            memory_type: neighbor.memory_type,
            link_type: linkType,
            direction,
          });
        };
        for (const e of edges) if (e.source_id === id) push(e.target_id, e.edge_type, 'outgoing');
        for (const e of edges) if (e.target_id === id) push(e.source_id, e.edge_type, 'incoming');
        for (const extra of server.__extraNeighbors ?? []) {
          const key = `${extra.item_id}|${extra.link_type}|${extra.direction}`;
          if (seenKeys.has(key)) continue;
          seenKeys.add(key);
          out.push(extra);
        }
        return json(200, { neighbors: out, item_id: id });
      }

      // SVC-SUPERSEDE-LINK-1 (crud.py:1766): link two stored items. 400 self, 404 either end
      // missing or not readable (a hidden predecessor included), 409 when the store declines
      // (`__linkMode = '409'`, e.g. a decision replace held for review).
      const linkM = path.match(/^\/memory\/([^/]+)\/supersede-link$/);
      if (linkM && req.method === 'POST') {
        const oldId = decodeURIComponent(linkM[1]);
        const newId = parsed?.new_item_id;
        if (oldId === newId) return json(400, { detail: 'Cannot supersede an item with itself' });
        for (const id of [oldId, newId]) {
          if (!items.has(id) || hidden.has(id)) return json(404, { detail: 'Memory item not found' });
        }
        if (server.__linkMode === '409' || server.__policy === 'propose') return json(409, { detail: { error_code: 'decision_replace_held', decision_id: oldId } });
        clock += 1;
        const at = `2026-01-01T00:02:${String(clock).padStart(2, '0')}Z`;
        const old = items.get(oldId);
        old.metadata = { ...old.metadata, superseded: true, superseded_by: newId, superseded_at: at };
        hidden.add(oldId);
        edges.push({ source_id: oldId, target_id: newId, edge_type: 'SUPERSEDED_BY', properties: { explanation: parsed?.reason ?? 'Manual supersession' } });
        return json(200, { status: 'superseded', old_item_id: oldId, new_item_id: newId, superseded_at: at });
      }

      // COMP-RECORDS-SM-APPLY-SETTING-1: workspace settings (routes/workspace_settings.py).
      const setM = path.match(/^\/memory\/workspaces\/([^/]+)\/settings$/);
      if (setM && (req.method === 'GET' || req.method === 'PATCH')) {
        const wsId = decodeURIComponent(setM[1]);
        (server.__settingsCalls ??= []).push({ method: req.method, workspace: wsId, body: parsed ?? null });
        const mode = server.__settingsMode;
        if (mode === 'refuse-all') return json(403, { detail: 'Insufficient scope' });
        if (req.method === 'PATCH') {
          const want = parsed?.stated?.review?.supersession;
          if (mode === 'refuse-loosen' && want === 'retire' && server.__policy !== 'retire') {
            return json(403, { detail: { code: 'settings_loosen_refused', message: 'Only a signed-in person may loosen review.supersession' } });
          }
          if (want !== undefined) { server.__policyStated = want; server.__policy = want ?? 'propose'; }
          server.__settingsVersion = (server.__settingsVersion ?? 1) + 1;
        }
        const effective = server.__policy ?? 'retire';
        return json(200, {
          scope: 'workspace', scope_id: wsId, version: server.__settingsVersion ?? 1,
          stated: { review: { supersession: server.__policyStated ?? null } },
          effective: { review: { supersession: effective } },
          source: { review: { supersession: server.__policyStated ? 'workspace' : 'default' } },
          read_only: {}, knobs: {},
        });
      }

      const m = path.match(/^\/memory\/(.+)$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        const item = items.get(id);
        if (!item || hidden.has(id)) return json(404, { detail: 'not found' });
        // `__getFail`: force a NON-404 failure on a getItem for specific ids —
        // drives FOH-5's "any other neighbour fetch failure must THROW, not skip".
        if (req.method === 'GET' && server.__getFail?.has(id)) return json(500, { detail: 'boom' });
        if (req.method === 'GET') return json(200, item);
        if (req.method === 'DELETE') { items.delete(id); return json(200, { status: 'deleted', item_id: id }); }
        if (req.method === 'PATCH') {
          // fix r2: service_common decision_history.refuse_decision_lifecycle_edit, run by the
          // PATCH route before core: on a decision only caller-editable fields may change.
          const refused = patchViolation(item, parsed ?? {});
          if (refused) {
            server.__decisionRefusals = [...(server.__decisionRefusals ?? []), { id, ...refused }];
            return json(409, { detail: { error_code: 'decision_history_protected', error: 'decision_history_protected', message: "A decision's history (its status, supersession and lifecycle links) changes only through the decision routes (/memory/decisions/...). This generic write would change it and was not applied." } });
          }
          if (parsed.content !== undefined) item.content = parsed.content;
          if (parsed.metadata !== undefined) {
            // ONE-LEVEL spread, matching crud.py:1052 — NOT a deep merge, and
            // server-controlled keys are stripped from the caller's dict.
            const incoming = { ...parsed.metadata };
            delete incoming.created_at;
            delete incoming.memory_type;
            // lifecycle_notes.without_caller_links: a caller's link value is dropped, the stored one kept.
            for (const key of LINK_FIELDS) delete incoming[key];
            delete incoming.superseded;
            item.metadata = { ...item.metadata, ...incoming };
          }
          return json(200, { status: 'ok', item_id: id });
        }
      }
      return json(404, { detail: 'no route' });
    });
  });
  return { server, items, seen, edges, hidden };
}

export async function withProvider(fn, { workspaceId = 'ws-test' } = {}) {
  const { server, items, seen, edges } = makeServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  servers.push(server);
  process.env.SM_FLUID_KEY = 'test-key';
  try {
    const provider = await new SmartMemoryFluidProvider().init('/tmp/does-not-matter', {
      baseUrl: `http://127.0.0.1:${server.address().port}`,
      apiKeyEnv: 'SM_FLUID_KEY',
      workspaceId,
      timeoutMs: 5000,
    });
    // Queue search hits for a recall test: takes the live items for the given
    // handles, so a hit's payload is whatever the store actually holds.
    const queueHits = (specs) => {
      server.__hits = specs.map(({ handle, score, item }) => {
        const found = item ?? [...items.values()].find(
          (i) => i.metadata?.handle === handle && i.metadata?.fluid_ns === 'compose.fluid.v1',
        );
        return { ...found, score };
      });
    };
    // Queue conflicts for a challenge test. Each spec references a stored item by
    // `handle` (resolved to its item_id) so the stub's exact-type filter and the
    // provider's item_id→handle mapping both run against real stored items.
    const queueConflicts = (specs) => {
      server.__conflicts = specs.map(({ handle, itemId, ...rest }) => {
        // Resolve to the RECORD item, not the event item — both share a handle.
        const id = itemId ?? [...items.values()].find(
          (i) => i.metadata?.handle === handle && i.metadata?.fluid_ns === 'compose.fluid.v1',
        )?.item_id;
        return {
          existing_item_id: id,
          existing_fact: rest.existingFact ?? '',
          new_fact: rest.newFact ?? '',
          conflict_type: rest.conflictType ?? 'direct_contradiction',
          confidence: rest.confidence ?? 0.8,
          explanation: rest.explanation ?? '',
          suggested_resolution: rest.suggestedResolution ?? 'keep_existing',
        };
      });
    };
    await fn({ provider, items, seen, edges, queueHits, queueConflicts });
  } finally {
    delete process.env.SM_FLUID_KEY;
    server.close();
  }
}
