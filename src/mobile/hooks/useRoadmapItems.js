/**
 * useRoadmapItems — mobile roadmap data hook.
 *
 * Responsibilities:
 *   - Initial GET /api/vision/items hydration
 *   - In an enrolled project also the records of its shared roadmap (`records`, shown and never changed here)
 *   - Subscribe to /ws/vision via createReconnectingWS for live updates
 *   - Optimistic PATCH /api/vision/items/:id with rollback on error
 *
 * The WS message protocol mirrors the desktop store: messages are JSON with a
 * `type`. We listen specifically for item-level events (`itemUpdated`,
 * `itemCreated`, `itemDeleted`, and full `state` snapshots) and refetch on
 * anything we don't recognize but that suggests vision changed.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { readableItem } from '../../../lib/item-record.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { fieldsOf, refusedForChange } from '../../lib/itemEdit.js';
import { createReconnectingWS } from '../../lib/wsReconnect.js';
import { readEnrolledItems } from '../lib/enrolledItems.js';
import { withComposeToken } from '../../lib/compose-api.js';
import { visionWsUrl } from '../../lib/wsUrl.js';
import { OFFLINE_REFUSAL, RECONNECT_WITHIN_MS, useFreshness, useRetryRead } from './useFreshness.js';

export function useRoadmapItems() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [connected, setConnected] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const pendingOpsRef = useRef(new Map()); // id → patch, for snapshot overlay
  const pendingCreatesRef = useRef(new Map()); // tmpId → optimistic item, in-flight creates
  const pendingDeletesRef = useRef(new Set()); // ids with in-flight deletes
  const tmpCounterRef = useRef(0);
  const [errorStatus, setErrorStatus] = useState(null);
  const sequence = useRef(0);
  const [records, setRecords] = useState([]);
  const [recordsError, setRecordsError] = useState(null);
  const [recordsAbsent, setRecordsAbsent] = useState([]);
  const enrolledRef = useRef(false);
  const recordsSequence = useRef(0);
  const fresh = useFreshness();
  const { offline, asOf, offlineRef, opened, lost, wasRead } = fresh;

  /** The shared roadmap changes without a message to this page, so it is read again whenever the list is opened. */
  const refetchRecords = useCallback(async () => {
    if (!enrolledRef.current) return;
    const reading = ++recordsSequence.current;
    const { items: read, why, absent } = await readEnrolledItems();
    if (reading !== recordsSequence.current) return;
    if (!why) setRecords(read); // after a failure the last list stays, with the reason above it
    if (!why) setRecordsAbsent(absent);
    setRecordsError(why);
  }, []);

  const refetch = useCallback(async () => {
    const reading = ++sequence.current;
    try {
      const res = await wsFetch('/api/vision/items');
      if (!res.ok) {
        const body = await res.json().catch(() => null); // an unreachable server answers with an empty body
        throw Object.assign(new Error(body?.error || `HTTP ${res.status}`), { status: res.status });
      }
      const data = await res.json();
      enrolledRef.current = Boolean(data?.enrolled);
      await refetchRecords();
      if (reading !== sequence.current) return;
      const next = Array.isArray(data?.items)
        ? data.items
        : Array.isArray(data)
          ? data
          : [];
      setItems(next);
      setError(null);
      wasRead();
    } catch (err) {
      if (reading !== sequence.current) return;
      setError(err?.message || 'Failed to load items');
      setErrorStatus(err?.status ?? null);
    } finally {
      if (reading === sequence.current) setLoading(false);
    }
  }, [wasRead, refetchRecords]);
  useRetryRead({ failed: Boolean(error), status: errorStatus, refetch, fresh });

  useEffect(() => {
    let disposed = false;
    refetch();
    const handle = createReconnectingWS({
      url: () => visionWsUrl(),
      maxBackoffMs: RECONNECT_WITHIN_MS,
      onOpen: () => {
        if (disposed) return;
        opened();
        setConnected(true);
        if (offlineRef.current) refetch();
      },
      onClose: () => {
        if (disposed) return;
        sequence.current++; // an answer from before the loss must not pass for a new one
        setLoading(false);
        setConnected(false);
        lost();
      },
      onGap: (live) => live.send(JSON.stringify({ type: 'catchUp' })),
      onMessage: (ev, read) => {
        if (disposed) return;
        let msg = read;
        try { msg ??= JSON.parse(ev.data); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        const t = msg.type;
        if ((t === 'visionState' || t === 'hydrate') && Array.isArray(msg.items)) {
          sequence.current++; // the snapshot is newer than a read still under way
          setLoading(false);
          setError(null);
          wasRead();
          // Server snapshot: replace items wholesale, then re-apply ALL in-flight
          // optimistic ops (edits, creates, deletes) so the UI doesn't flicker
          // back to server state while a mutation is still settling.
          setItems(() => {
            const pendingPatches = pendingOpsRef.current;
            const pendingCreates = pendingCreatesRef.current;
            const pendingDeletes = pendingDeletesRef.current;
            let next = msg.items;
            if (pendingPatches.size > 0) {
              next = next.map(item => {
                const patch = pendingPatches.get(item.id);
                return patch ? { ...item, ...patch } : item;
              });
            }
            if (pendingDeletes.size > 0) {
              next = next.filter(item => !pendingDeletes.has(item.id));
            }
            if (pendingCreates.size > 0) {
              const present = new Set(next.map(item => item.id));
              const missing = [...pendingCreates.values()].filter(it => !present.has(it.id));
              if (missing.length > 0) next = [...missing, ...next];
            }
            return next;
          });
        } else if (t === 'itemUpdated' && msg.item?.id) {
          setItems((prev) => {
            const idx = prev.findIndex((it) => it.id === msg.item.id);
            if (idx === -1) return [...prev, msg.item];
            const next = prev.slice();
            next[idx] = { ...next[idx], ...msg.item };
            return next;
          });
        } else if (t === 'itemCreated' && msg.item?.id) {
          setItems((prev) => prev.some((it) => it.id === msg.item.id) ? prev : [...prev, msg.item]);
        } else if (t === 'itemDeleted' && msg.id) {
          setItems((prev) => prev.filter((it) => it.id !== msg.id));
        } else if (t === 'state' && Array.isArray(msg.items)) {
          setItems(msg.items);
        } else if (t === 'ideaboxUpdated') {
          refetchRecords(); // an idea that was promoted is a new record
        } else if (t === 'visionUpdated' || t === 'roadmapUpdated') {
          refetch();
        }
      },
    });
    return () => {
      disposed = true;
      try { handle.close(); } catch { /* ignore */ }
    };
  }, [refetch, refetchRecords, opened, lost, wasRead, offlineRef]);

  /**
   * Apply an optimistic patch locally, then PATCH the server.
   * On server error, roll back to the previous snapshot.
   * Returns { ok: true, item } on success or { ok: false, error } on failure.
   */
  const applyOptimisticEdit = useCallback(async (id, patch, was) => {
    if (!id || !patch || typeof patch !== 'object') {
      return { ok: false, error: 'invalid patch' };
    }
    if (offlineRef.current) return { ok: false, error: OFFLINE_REFUSAL };
    const prev = itemsRef.current;
    const beforeItem = prev.find((it) => it.id === id);
    if (!beforeItem) return { ok: false, error: 'item not found' };

    // Register as pending so WS snapshots arriving mid-flight can overlay it
    pendingOpsRef.current.set(id, patch);
    // Undo this edit only: the rest of the list may be newer by now. `newer` is the item a refusal brought.
    const undo = (newer) => {
      pendingOpsRef.current.delete(id);
      setItems((cur) => cur.map((it) => (it.id === id ? newer ?? { ...it, ...fieldsOf(beforeItem, patch) } : it)));
    };

    const optimistic = prev.map((it) => it.id === id ? { ...it, ...patch } : it);
    setItems(optimistic);
    try {
      const res = await wsFetch(`/api/vision/items/${id}`, {
        method: 'PATCH',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ ...patch, was: was ?? fieldsOf(beforeItem, patch) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const newer = refusedForChange(data) ? data.item : undefined;
        undo(newer);
        return { ok: false, error: data?.error || `HTTP ${res.status}`, ...(newer && { item: newer }) };
      }
      // Settle: clear pending, merge server response if provided
      pendingOpsRef.current.delete(id);
      // COMP-UI-AUDIT-FIXES-1 (row 29): PATCH /api/vision/items/:id answers the bare item
      // (server/vision-routes.js res.json(item)); the old read of data.item / data.updated never matched.
      const serverItem = data && typeof data === 'object' && data.id ? data : null;
      if (serverItem && serverItem.id === id) {
        // A message may have brought a later change while this answer was on its way.
        setItems((cur) => cur.map((it) => (it.id === id && !(it.updatedAt > serverItem.updatedAt) ? { ...it, ...serverItem } : it)));
      }
      return { ok: true, item: serverItem || optimistic.find((it) => it.id === id) };
    } catch (err) {
      undo();
      return { ok: false, error: err?.message || 'Network error' };
    }
  }, [offlineRef]);

  /**
   * createItem(fields) — POST /api/vision/items with type:'feature' forced.
   * Optimistically prepends with a tmp-<counter> id, swaps to server id on 2xx,
   * removes on error. `fields.requestKey` names the wish: sent again with it, the server answers with the item it made then.
   */
  const createItem = useCallback(async (fields) => {
    if (!fields || typeof fields !== 'object') return { ok: false, error: 'invalid fields' };
    if (offlineRef.current) return { ok: false, error: OFFLINE_REFUSAL };
    const tmpId = `tmp-${++tmpCounterRef.current}`;
    const { requestKey: _key, ...shown } = fields;
    const optimisticItem = { ...shown, type: 'feature', id: tmpId };
    pendingCreatesRef.current.set(tmpId, optimisticItem);
    setItems((prev) => [optimisticItem, ...prev]);
    try {
      const res = await wsFetch('/api/vision/items', {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ ...fields, type: 'feature' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pendingCreatesRef.current.delete(tmpId);
        setItems((prev) => prev.filter((it) => it.id !== tmpId));
        return { ok: false, error: data?.error || `HTTP ${res.status}`, ...(data?.code && { code: data.code }) };
      }
      // POST /api/vision/items returns the created item object directly
      // (vision-routes.js:91); tolerate a wrapped { item } shape too.
      const serverItem = data?.item || (data?.id ? data : null);
      pendingCreatesRef.current.delete(tmpId);
      setItems((prev) => {
        // If the WS snapshot already delivered the server item, just drop the tmp row.
        if (serverItem && prev.some((it) => it.id === serverItem.id)) {
          return prev.filter((it) => it.id !== tmpId);
        }
        return prev.map((it) => it.id === tmpId ? (serverItem ? { ...it, ...serverItem } : it) : it);
      });
      return { ok: true, item: serverItem };
    } catch (err) {
      pendingCreatesRef.current.delete(tmpId);
      setItems((prev) => prev.filter((it) => it.id !== tmpId));
      return { ok: false, error: err?.message || 'Network error' };
    }
  }, [offlineRef]);

  /**
   * deleteItem(id) — optimistic removal, DELETE /api/vision/items/:id, rollback on error.
   */
  const deleteItem = useCallback(async (id) => {
    if (!id) return { ok: false, error: 'id required' };
    if (offlineRef.current) return { ok: false, error: OFFLINE_REFUSAL };
    const prev = itemsRef.current;
    pendingDeletesRef.current.add(id);
    setItems((cur) => cur.filter((it) => it.id !== id));
    try {
      const res = await wsFetch(`/api/vision/items/${id}`, {
        method: 'DELETE',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        pendingDeletesRef.current.delete(id);
        setItems(prev);
        return { ok: false, error: data?.error || `HTTP ${res.status}` };
      }
      pendingDeletesRef.current.delete(id);
      return { ok: true };
    } catch (err) {
      pendingDeletesRef.current.delete(id);
      setItems(prev);
      return { ok: false, error: err?.message || 'Network error' };
    }
  }, [offlineRef]);

  /**
   * addConnection({ fromId, toId, type }) — POST /api/vision/connections.
   * No optimistic item-state change; connections are sheet-local.
   */
  const addConnection = useCallback(async ({ fromId, toId, type }) => {
    if (offlineRef.current) return { ok: false, error: OFFLINE_REFUSAL };
    try {
      const res = await wsFetch('/api/vision/connections', {
        method: 'POST',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ fromId, toId, type }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data?.error || `HTTP ${res.status}` };
      return { ok: true, connection: data?.connection || data };
    } catch (err) {
      return { ok: false, error: err?.message || 'Network error' };
    }
  }, [offlineRef]);

  /**
   * removeConnection(id) — DELETE /api/vision/connections/:id.
   */
  const removeConnection = useCallback(async (id) => {
    if (offlineRef.current) return { ok: false, error: OFFLINE_REFUSAL };
    try {
      const res = await wsFetch(`/api/vision/connections/${id}`, {
        method: 'DELETE',
        headers: withComposeToken({ 'Content-Type': 'application/json' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data?.error || `HTTP ${res.status}` };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err?.message || 'Network error' };
    }
  }, [offlineRef]);

  /**
   * fetchItemDetail(id) — GET /api/vision/items/:id; returns { ok, item | error }.
   * Used by ItemDetailSheet for lazy connections load.
   */
  const fetchItemDetail = useCallback(async (id) => {
    try {
      const res = await wsFetch(`/api/vision/items/${id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data?.error || `HTTP ${res.status}` };
      return { ok: true, item: readableItem(data) };
    } catch (err) {
      return { ok: false, error: err?.message || 'Network error' };
    }
  }, []);

  // Every reader here searches and draws text: an old description that is not text is read as text.
  const readable = useMemo(() => items.map(readableItem), [items]);

  return { items: readable, records, recordsError, recordsAbsent, refetchRecords, loading, error, connected, offline, asOf, refetch, applyOptimisticEdit, createItem, deleteItem, addConnection, removeConnection, fetchItemDetail };
}
