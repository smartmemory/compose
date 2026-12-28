import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import StatusPill from './StatusPill.jsx';
import { itemCode, itemTitle, NOT_HERE_KEPT, notHereWords, separateDescription } from '../../../lib/item-record.js';
import { fieldsOf } from '../../lib/itemEdit.js';
import Refusal from '../../components/shared/Refusal.jsx';

// Server-validated statuses (vision-store.js:11). 'partial' is NOT valid.
const STATUS_OPTIONS = [
  'planned',
  'ready',
  'in_progress',
  'review',
  'complete',
  'blocked',
  'parked',
  'killed',
  'superseded',
];

// Server-validated connection types (vision-store.js:12).
const CONNECTION_TYPES = ['informs', 'blocks', 'supports', 'contradicts', 'implements'];

export default function ItemDetailSheet({
  item,
  onClose,
  onSave,
  onDelete,
  allItems = [],
  addConnection,
  removeConnection,
  fetchItemDetail,
  offline = false,
}) {
  const initial = useMemo(() => ({
    status: item?.status || 'planned',
    group: item?.group || '',
    confidence: item?.confidence ?? '',
  }), [item]);

  // Only what the person changed. A field nobody touched follows the item, one that was touched stays until it is saved.
  const [edits, setEdits] = useState({});
  const { status, group, confidence } = { ...initial, ...edits };
  const was = useRef({}); // what a touched field was when it was first touched
  const edit = (name, value) => {
    if (!Object.hasOwn(edits, name)) was.current[name] = item?.[name] ?? null;
    setEdits((now) => ({ ...now, [name]: value }));
  };
  const [saving, setSaving] = useState(false);

  // Delete two-tap state
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deleteTimerRef = useRef(null);

  // Connections local state
  const [connections, setConnections] = useState([]);
  const [detail, setDetail] = useState(null);
  const [retry, setRetry] = useState(0);
  const connLoading = Boolean(fetchItemDetail) && detail?.id !== item?.id;
  const [showConnPicker, setShowConnPicker] = useState(false);
  const [connSearch, setConnSearch] = useState('');
  const [connType, setConnType] = useState('informs');
  const [addingConn, setAddingConn] = useState(false);
  const [connError, setConnError] = useState(null);
  // Two-tap for each connection remove: stores the index of the armed connection
  const [armedConnIdx, setArmedConnIdx] = useState(null);
  const connArmTimerRef = useRef(null);

  // Reset form when item identity changes.
  useEffect(() => {
    setEdits({});
    setDeleteArmed(false);
    setConnections([]);
    setConnError(null);
    setShowConnPicker(false);
    setConnSearch('');
    setConnType('informs');
    setArmedConnIdx(null);
    if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
    if (connArmTimerRef.current) clearTimeout(connArmTimerRef.current);
  }, [item?.id]);

  // An absent or malformed reply cannot tell us whether the item has links.
  useEffect(() => {
    if (!item?.id || !fetchItemDetail) return;
    const id = item.id;
    let current = true;
    async function load() {
      try {
        const result = await fetchItemDetail(id);
        if (!current) return;
        if (!result?.ok || !Array.isArray(result.item?.connections)) {
          setDetail({ id, failed: true });
          return;
        }
        setConnections(result.item.connections);
        setDetail({ id, keptByFiles: result.item.keptByFiles === true });
      } catch { if (current) setDetail({ id, failed: true }); }
    }
    load();
    return () => { current = false; };
  }, [item?.id, fetchItemDetail, retry]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
      if (connArmTimerRef.current) clearTimeout(connArmTimerRef.current);
    };
  }, []);

  const dirty = (
    status !== initial.status ||
    group !== initial.group ||
    String(confidence) !== String(initial.confidence)
  );

  function disarmDelete() {
    setDeleteArmed(false);
    if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
  }

  function handleAnyFieldInteraction() {
    if (deleteArmed) disarmDelete();
    if (armedConnIdx !== null) {
      setArmedConnIdx(null);
      if (connArmTimerRef.current) clearTimeout(connArmTimerRef.current);
    }
  }

  const handleSave = async () => {
    if (!dirty || saving || offline) return;
    const patch = {};
    if (status !== initial.status) patch.status = status;
    if (group !== initial.group) patch.group = group;
    if (String(confidence) !== String(initial.confidence)) {
      const num = confidence === '' ? null : Number(confidence);
      if (num !== null && Number.isFinite(num)) patch.confidence = num;
      else if (confidence === '') patch.confidence = null;
    }
    setSaving(true);
    try {
      const answer = await onSave?.(item.id, patch, fieldsOf(was.current, patch));
      // Also when it was refused because the item changed: the edit stays, and the next save starts from the item as it is now.
      if (answer?.item) Object.assign(was.current, fieldsOf(answer.item, patch));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteClick = async () => {
    if (offline) return;
    if (!deleteArmed) {
      setDeleteArmed(true);
      deleteTimerRef.current = setTimeout(() => {
        setDeleteArmed(false);
      }, 3000);
    } else {
      // Second tap: perform delete
      if (deleteTimerRef.current) clearTimeout(deleteTimerRef.current);
      setDeleteArmed(false);
      setDeleting(true);
      try {
        await onDelete?.(item.id);
      } finally {
        setDeleting(false);
      }
    }
  };

  // Filtered items for connection picker (exclude self)
  const pickerItems = useMemo(() => {
    const q = connSearch.toLowerCase();
    return allItems.filter((it) => {
      if (it.id === item?.id) return false;
      if (!q) return true;
      return it.id.toLowerCase().includes(q) || (it.title || '').toLowerCase().includes(q);
    });
  }, [allItems, item?.id, connSearch]);

  if (!item) return null;

  const handleAddConn = async (targetItem) => {
    if (offline) return;
    setAddingConn(true);
    setConnError(null);
    const result = await addConnection?.({ fromId: item.id, toId: targetItem.id, type: connType });
    if (result?.ok) {
      const newConn = result.connection || { id: `local-${Date.now()}`, fromId: item.id, toId: targetItem.id, type: connType };
      setConnections((prev) => [...prev, newConn]);
      setShowConnPicker(false);
      setConnSearch('');
      setConnType('informs');
    } else {
      setConnError(result?.error || 'The connection was not added.');
    }
    setAddingConn(false);
  };

  const handleConnRemoveClick = async (conn, idx) => {
    if (offline) return;
    if (armedConnIdx !== idx) {
      // First tap: arm
      if (connArmTimerRef.current) clearTimeout(connArmTimerRef.current);
      setArmedConnIdx(idx);
      connArmTimerRef.current = setTimeout(() => {
        setArmedConnIdx(null);
      }, 3000);
    } else {
      // Second tap: remove
      if (connArmTimerRef.current) clearTimeout(connArmTimerRef.current);
      setArmedConnIdx(null);
      setConnError(null);
      const result = await removeConnection?.(conn.id);
      if (result?.ok) {
        setConnections((prev) => prev.filter((c) => c.id !== conn.id));
      } else {
        setConnError(result?.error || 'The connection was not removed.');
      }
    }
  };

  function resolveItemTitle(id) {
    const found = allItems.find((it) => it.id === id);
    return found?.title || id;
  }

  return (
    <div className="m-sheet-overlay" role="dialog" aria-modal="true" data-testid="mobile-item-sheet">
      <div className="m-sheet">
        <header className="m-sheet-header">
          <button
            type="button"
            className="m-sheet-close"
            onClick={onClose}
            data-testid="mobile-item-sheet-close"
            aria-label="Close"
          >
            ×
          </button>
          <div className="m-sheet-title-row">
            <div className="m-sheet-title">{itemTitle(item) || 'Untitled'}</div>
            <StatusPill status={status} />
          </div>
        </header>
        <div className="m-sheet-body">
          {offline && <div className="m-form-error" role="status">Connection lost. This item can be changed again when the connection is back.</div>}
          {item.notHere && <p className="m-sheet-desc" role="status" data-testid="mobile-item-not-here">{notHereWords(itemCode(item))} {NOT_HERE_KEPT}</p>}
          {item.description ? (
            <section className="m-sheet-section">
              <div className="m-sheet-label">{separateDescription(item) ? 'Card notes' : 'Description'}</div>
              <p className="m-sheet-desc">{item.description}</p>
              {separateDescription(item) && <>
                <div className="m-sheet-label">Feature description</div>
                <p className="m-sheet-desc">{item.recordFields.description}</p>
              </>}
            </section>
          ) : null}

          <section className="m-sheet-section">
            <label className="m-sheet-label" htmlFor="m-sheet-status">Status</label>
            <select
              id="m-sheet-status"
              className="m-sheet-input"
              data-testid="mobile-item-sheet-status"
              value={status}
              disabled={saving}
              onChange={(e) => { handleAnyFieldInteraction(); edit('status', e.target.value); }}
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </section>

          <section className="m-sheet-section">
            <label className="m-sheet-label" htmlFor="m-sheet-group">Group</label>
            <input
              id="m-sheet-group"
              type="text"
              className="m-sheet-input"
              data-testid="mobile-item-sheet-group"
              value={group}
              disabled={saving}
              onChange={(e) => { handleAnyFieldInteraction(); edit('group', e.target.value); }}
            />
          </section>

          <section className="m-sheet-section">
            <label className="m-sheet-label" htmlFor="m-sheet-confidence">Confidence (0–4)</label>
            <input
              id="m-sheet-confidence"
              type="number"
              min="0"
              max="4"
              step="1"
              className="m-sheet-input"
              data-testid="mobile-item-sheet-confidence"
              value={confidence}
              disabled={saving}
              onChange={(e) => { handleAnyFieldInteraction(); edit('confidence', e.target.value); }}
            />
          </section>

          {/* Connections section */}
          <section className="m-sheet-section m-sheet-connections">
            <div className="m-sheet-connections-header">
              <span className="m-sheet-label">Connections</span>
              {!showConnPicker && (
                <button
                  type="button"
                  className="m-conn-add-btn"
                  data-testid="mobile-item-conn-add"
                  disabled={offline || connLoading || detail?.failed}
                  onClick={() => { handleAnyFieldInteraction(); setShowConnPicker(true); }}
                >+ Add</button>
              )}
            </div>

            {connError && <div className="m-form-error" role="alert"><Refusal text={connError} /></div>}
            {!fetchItemDetail ? (
              <div className="m-conn-empty">Connections unavailable</div>
            ) : connLoading ? (
              <div className="m-conn-loading">Loading…</div>
            ) : detail?.failed ? (
              <div className="m-form-error" role="alert">
                Connections could not be loaded.{' '}
                <button type="button" className="m-conn-add-btn"
                  onClick={() => { disarmDelete(); setDetail(null); setRetry((count) => count + 1); }}>
                  Retry connections
                </button>
              </div>
            ) : connections.length === 0 && !showConnPicker ? (
              <div className="m-conn-empty">No connections</div>
            ) : (
              <ul className="m-conn-list">
                {connections.map((conn, idx) => {
                  const isOut = conn.fromId === item.id;
                  const otherId = isOut ? conn.toId : conn.fromId;
                  const otherTitle = resolveItemTitle(otherId);
                  const armed = armedConnIdx === idx;
                  return (
                    <li key={conn.id} className="m-conn-row">
                      <span className="m-conn-dir">{isOut ? '→' : '←'}</span>
                      <span className="m-conn-title">{otherTitle}</span>
                      <span className="m-conn-type">{conn.type}</span>
                      <button
                        type="button"
                        disabled={offline}
                        className={`m-conn-remove${armed ? ' m-conn-remove--armed' : ''}`}
                        data-testid={`mobile-item-conn-remove-${idx}`}
                        aria-label={armed ? 'Confirm remove connection' : 'Remove connection'}
                        onClick={() => { handleAnyFieldInteraction(); handleConnRemoveClick(conn, idx); }}
                      >{armed ? '✓' : '×'}</button>
                    </li>
                  );
                })}
              </ul>
            )}

            {showConnPicker && (
              <div className="m-conn-picker">
                <div className="m-conn-picker-row">
                  <input
                    type="text"
                    className="m-sheet-input m-conn-search"
                    placeholder="Search items…"
                    value={connSearch}
                    onChange={(e) => setConnSearch(e.target.value)}
                    data-testid="mobile-item-conn-search"
                    autoFocus
                  />
                  <select
                    className="m-sheet-input m-conn-type-select"
                    value={connType}
                    onChange={(e) => setConnType(e.target.value)}
                    data-testid="mobile-item-conn-type"
                  >
                    {CONNECTION_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <ul className="m-conn-picker-list">
                  {pickerItems.map((it) => (
                    <li key={it.id}>
                      <button
                        type="button"
                        className="m-conn-picker-item"
                        disabled={addingConn || offline}
                        onClick={() => handleAddConn(it)}
                        data-testid={`mobile-item-conn-pick-${it.id}`}
                      >
                        <span className="m-conn-picker-title">{it.title || 'Untitled'}</span>
                      </button>
                    </li>
                  ))}
                  {pickerItems.length === 0 && (
                    <li className="m-conn-picker-empty">No items found</li>
                  )}
                </ul>
                <button
                  type="button"
                  className="m-sheet-btn m-sheet-btn-secondary"
                  onClick={() => { setShowConnPicker(false); setConnSearch(''); setConnType('informs'); }}
                >Cancel</button>
              </div>
            )}
          </section>
        </div>

        <footer className="m-sheet-footer">
          {detail?.keptByFiles ? (
            <span className="m-sheet-label">Kept by project files</span>
          ) : <button
            type="button"
            className={`m-sheet-btn m-sheet-btn-danger${deleteArmed ? ' m-sheet-btn-danger--armed' : ''}`}
            onClick={handleDeleteClick}
            disabled={deleting || offline || connLoading || detail?.failed}
            data-testid="mobile-item-sheet-delete"
          >
            {deleting ? 'Deleting…' : deleteArmed ? 'Confirm delete' : 'Delete'}
          </button>}
          <div className="m-sheet-footer-right">
            <button
              type="button"
              className="m-sheet-btn m-sheet-btn-secondary"
              onClick={onClose}
              data-testid="mobile-item-sheet-cancel"
            >
              Cancel
            </button>
            <button
              type="button"
              className="m-sheet-btn m-sheet-btn-primary"
              onClick={handleSave}
              disabled={!dirty || saving || offline}
              data-testid="mobile-item-sheet-save"
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
