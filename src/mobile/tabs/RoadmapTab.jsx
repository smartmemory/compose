import React, { useMemo, useState } from 'react';
import FilterBar from '../components/FilterBar.jsx';
import ItemCard from '../components/ItemCard.jsx';
import ItemDetailSheet from '../components/ItemDetailSheet.jsx';
import RecordSheet from '../components/RecordSheet.jsx';
import CreateItemSheet from '../components/CreateItemSheet.jsx';
import Toast from '../components/Toast.jsx';
import { codeBeside, itemTitle } from '../../../lib/item-record.js';
import ConnectionNotice from '../components/ConnectionNotice.jsx';
import { notLoadedWords } from '../../lib/sourceWords.js';

function uniqueGroups(items) {
  const set = new Set();
  for (const it of items) {
    const g = (it?.group || '').trim();
    if (g) set.add(g);
  }
  return Array.from(set).sort();
}

function matchesKeyword(item, kw) {
  if (!kw) return true;
  const needle = kw.toLowerCase();
  const t = `${item.title || ''} ${itemTitle(item) || ''} ${codeBeside(item) || ''}`.toLowerCase();
  const d = (item.description || '').toLowerCase();
  return t.includes(needle) || d.includes(needle);
}

/**
 * `records` are what an enrolled project keeps in its shared roadmap: listed with the items, opened to read.
 * RoadmapTab — receives items/loading/error/offline/asOf/applyOptimisticEdit/createItem/
 * deleteItem/addConnection/removeConnection/fetchItemDetail from the shell (MobileApp).
 */
export default function RoadmapTab({
  items: ownItems = [],
  records = [],
  recordsError = null,
  recordsAbsent = [],
  loading = false,
  error = null,
  offline = false,
  asOf = null,
  applyOptimisticEdit,
  createItem,
  deleteItem,
  addConnection,
  removeConnection,
  fetchItemDetail,
}) {

  const [statuses, setStatuses] = useState([]);
  const [group, setGroup] = useState('');
  const [keyword, setKeyword] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [toast, setToast] = useState(null);

  const items = useMemo(() => (records.length ? [...ownItems, ...records] : ownItems), [ownItems, records]);
  const groupOptions = useMemo(() => uniqueGroups(items), [items]);

  const filtered = useMemo(() => {
    return items.filter((it) => {
      if (statuses.length && !statuses.includes(it.status)) return false;
      if (group && it.group !== group) return false;
      if (!matchesKeyword(it, keyword)) return false;
      return true;
    });
  }, [items, statuses, group, keyword]);

  const selected = useMemo(
    () => items.find((it) => it.id === selectedId) || null,
    [items, selectedId],
  );

  const toggleStatus = (s) => {
    setStatuses((prev) => prev.includes(s) ? prev.filter((x) => x !== s) : [...prev, s]);
  };

  const handleSave = async (id, patch, was) => {
    const result = await applyOptimisticEdit(id, patch, was);
    if (result?.ok) {
      setSelectedId((open) => (open === id ? null : open));
    } else {
      setToast(result?.error || 'Save failed');
    }
    return result;
  };

  const handleCreate = async (fields) => {
    const result = await createItem?.(fields);
    if (!result?.ok) {
      throw Object.assign(new Error(result?.error || 'Create failed'), { code: result?.code });
    }
    // CreateItemSheet calls close() on resolved promise
  };

  const handleDelete = async (id) => {
    const result = await deleteItem?.(id);
    if (result?.ok) {
      setSelectedId((open) => (open === id ? null : open));
    } else {
      setToast(result?.error || 'Delete failed');
    }
  };

  return (
    <section className="m-roadmap" data-testid="mobile-tab-roadmap">
      <FilterBar
        statuses={statuses}
        onToggleStatus={toggleStatus}
        group={group}
        groupOptions={groupOptions}
        onChangeGroup={setGroup}
        keyword={keyword}
        onChangeKeyword={setKeyword}
      />

      {offline ? <ConnectionNotice asOf={asOf} /> : error ? (
        <div className="m-roadmap-error" data-testid="mobile-roadmap-error">{notLoadedWords('Could not load the items.', error)}</div>
      ) : null}

      {recordsError && !offline && (
        <div className="m-roadmap-error" data-testid="mobile-records-error">{notLoadedWords('Could not load the shared roadmap of this project, so its items can be missing here.', recordsError)}</div>
      )}

      {recordsAbsent.length > 0 && !recordsError && !offline && (
        <div className="m-roadmap-error" data-testid="mobile-records-absent">{recordsAbsent.join(', ')} {recordsAbsent.length === 1 ? 'is listed, but its roadmap folder does' : 'are listed, but their roadmap folders do'} not exist, so nothing of {recordsAbsent.length === 1 ? 'it' : 'them'} is shown here.</div>
      )}

      {loading ? (
        <div className="m-roadmap-skeleton" data-testid="mobile-roadmap-loading">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="m-skel-card" />
          ))}
        </div>
      ) : (offline || error || recordsError || recordsAbsent.length > 0) && !items.length ? null : filtered.length === 0 ? (
        <div className="m-roadmap-empty" data-testid="mobile-roadmap-empty">
          {items.length === 0 ? 'No roadmap items yet.' : 'No items match the current filters.'}
        </div>
      ) : (
        <ul className="m-roadmap-list" data-testid="mobile-roadmap-list">
          {filtered.map((it) => (
            <li key={it.id}>
              <ItemCard item={it} onSelect={(item) => setSelectedId(item.id)} />
            </li>
          ))}
        </ul>
      )}

      {selected?.enrolled ? <RecordSheet item={selected} onClose={() => setSelectedId(null)} /> : selected ? (
        <ItemDetailSheet
          key={selected.id}
          item={selected}
          onClose={() => setSelectedId(null)}
          onSave={handleSave}
          onDelete={handleDelete}
          offline={offline}
          allItems={ownItems}
          addConnection={addConnection}
          removeConnection={removeConnection}
          fetchItemDetail={fetchItemDetail}
        />
      ) : null}

      <CreateItemSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreate={handleCreate}
        offline={offline}
        groupOptions={groupOptions}
      />

      <button
        type="button"
        className="m-fab"
        data-testid="mobile-roadmap-fab"
        aria-label="Create new roadmap item"
        disabled={offline}
        onClick={() => setCreateOpen(true)}
      >+</button>

      <Toast message={toast} onDismiss={() => setToast(null)} />
    </section>
  );
}
