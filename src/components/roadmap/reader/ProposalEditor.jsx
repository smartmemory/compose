import React, { useState } from 'react';
import { Places } from './WaveDetails.jsx';
import { workName } from './proposalApi.js';

const owner = id => id.workspace + '/' + id.project;
const field = (label, value, update, maxLength = 200, attrs = {}) => <label>{label}
  <input required {...attrs} {...{ value, maxLength }} onChange={e => update(e.target.value)} /></label>;

function Pick({ label, ids, value, set, optional }) {
  const name = workName(value);
  const missing = value && !ids.has(name);
  return <label>{label}
    <select required={!optional} value={name} onChange={e => set(ids.get(e.target.value)?.id ?? null)}>
      <option value="">Choose work</option>
      {missing && <option value={name}>{name} · Unavailable</option>}
      {[...ids].map(([key, row]) => <option key={key} value={key}>{key}{row.title && ' · ' + row.title}</option>)}
    </select>
  </label>;
}

function start(graph, { target, simulation, machineSlots }, workspace, seed) {
  const goal = graph.records.find(({ id }) => id.workspace === workspace &&
    (id.project + ':' + id.work === target || (id.project === workspace && id.work === target)))?.id;
  const limit = (value, fallback) => Number.isInteger(+value) && +value > 0 && +value <= 32 ? +value : fallback;
  return { name: seed?.name ?? '', brief: seed?.brief ?? '', alternatives: seed?.alternatives ?? [],
    target: goal ?? null, workers: limit(simulation, 3), machine: limit(machineSlots, null), items: [], outputs: [] };
}

// Keep references to a proposed feature intact while its author edits its code.
function rename(content, index, next, records) {
  const old = content.items[index].id;
  const unique = old.work && !records.some(row => workName(row.id) === workName(old))
    && !content.items.some((row, i) => i !== index && workName(row.id) === workName(old));
  const replace = id => unique && workName(old) === workName(id) ? next : id;
  const items = content.items.map((item, i) => ({ ...item, id: index === i ? next : item.id, needs: item.needs.map(replace) }));
  const outputs = content.outputs.map(row => ({ ...row, producer: replace(row.producer), consumer: replace(row.consumer) }));
  return { items, outputs, target: replace(content.target) };
}

export function ProposalEditor({ graph, route, workspace, seed, selected, submit, locked, cancel,
  draft, update, canSave, titles }) {
  const [initial] = useState(() => selected?.content ?? start(graph, route, workspace, seed));
  const value = draft ?? initial;
  const patch = fields => update({ ...value, ...fields });
  const { name, brief, alternatives, items, outputs, target } = value;
  const owners = new Map(graph.records.map(({ id }) => [owner(id), { workspace: id.workspace, project: id.project }]));
  const ids = new Map([...graph.records, ...items].filter(row => row.id.work)
    .map(row => [workName(row.id), { id: row.id, title: row.title || titles.get(workName(row.id)) }]));
  const change = (list, i, fields) => patch({ [list]: value[list].map((row, n) => n === i ? { ...row, ...fields } : row) });
  const remove = (list, i) => patch({ [list]: value[list].filter((_, n) => n !== i) });
  const addItem = () => patch({ items: [...items, { id: { ...(owners.get(target && owner(target)) ?? owners.values().next().value), work: '' },
    title: '', needs: [] }] });
  const addOutput = () => patch({ outputs: [...outputs, { name: '', producer: null, consumer: null, check: seed?.check ?? '' }] });
  return <form aria-label="Proposal editor" onSubmit={e => { e.preventDefault(); submit(value); }}>
    <fieldset disabled={locked} className="rp-grid">
      <div className="rr-panel rr-pad rp-fields">
        <h2>{selected ? 'Edit proposal' : 'New proposal'}</h2>
        {field('Proposal name', name, name => patch({ name }))}
        <label>Brief<textarea required rows={3} maxLength={4000} value={brief} onChange={e => patch({ brief: e.target.value })} /></label>
        <small>Write “API-1 needs WEB-1” on its own line to suggest a dependency between two existing items. Review it after saving.</small>
        <Pick label="Proposal target" ids={ids} value={target} set={target => patch({ target })} />
        <div className="rp-pair">
          <Places title="Workers" value={value.workers} set={workers => patch({ workers: Number(workers) })} />
          <Places title="Machine slots" value={value.machine ?? ''} optional set={n => patch({ machine: n ? Number(n) : null })} />
        </div>
        {alternatives.map((text, i) => <div key={i} className="rr-line">
          {field('Alternative ' + (i + 1), text, val => patch({ alternatives: alternatives.map((x, n) => i === n ? val : x) }), 2000)}
          <button type="button" onClick={() => remove('alternatives', i)}>Remove alternative {i + 1}</button>
        </div>)}
        <button type="button" disabled={alternatives.length >= 8} onClick={() => patch({ alternatives: [...alternatives, ''] })}>Add alternative</button>
      </div>
      <div className="rr-panel rr-pad rp-fields">
        <div className="rr-line rr-between"><h3>Proposed work</h3>
          <button type="button" disabled={!owners.size || items.length >= 50} onClick={addItem}>Add feature</button></div>
        {!items.length && <p>Choose a target above or propose new work here. Use a distinct code for each feature.</p>}
        {items.map(({ id, title, needs, remainingMinutes }, i) => <div key={i} className="rr-inset rp-fields">
          <label>Owner {i + 1}<select value={owner(id)} onChange={e => patch(rename(value, i, { ...id, ...owners.get(e.target.value) }, graph.records))}>
            {!owners.has(owner(id)) && <option value={owner(id)}>{owner(id)} · Unavailable</option>}
            {[...owners.keys()].map(key => <option key={key}>{key}</option>)}</select></label>
          <div className="rp-pair">
            {field('Code ' + (i + 1), id.work, work => patch(rename(value, i, { ...id, work: work.trim().toUpperCase() }, graph.records)), 160,
              { pattern: '[A-Z][A-Z0-9\\-]{0,158}[A-Z0-9]', title: 'Use an uppercase code such as REPORT-1' })}
            {field('Title ' + (i + 1), title, title => change('items', i, { title }))}
          </div>
          {field('Remaining minutes ' + (i + 1), remainingMinutes ?? '',
            value => change('items', i, { remainingMinutes: value === '' ? null : Number(value) }), 7,
            { required: false, type: 'number', min: 0, step: 1, max: 5256000, placeholder: 'Unknown' })}
          {needs.map((dep, n) => <div className="rr-line" key={n}>Needs {workName(dep)}
            <button type="button" onClick={() => change('items', i, { needs: needs.filter((_, j) => j !== n) })}>Remove prerequisite</button></div>)}
          <Pick label={'Add prerequisite for ' + (id.work || 'feature ' + (i + 1))} optional
            ids={new Map([...ids].filter(([key]) => key !== workName(id) && !needs.some(dep => workName(dep) === key)))}
            set={dep => dep && change('items', i, { needs: [...needs, dep] })} />
          <button type="button" onClick={() => remove('items', i)}>Remove feature {i + 1}</button>
        </div>)}
        <div className="rr-line rr-between"><h3>Required outputs</h3>
          <button type="button" disabled={outputs.length >= 50} onClick={addOutput}>Add output</button></div>
        <small>Each consumer would need the producer’s output. Describe how someone could verify it.</small>
        {outputs.map(({ name, producer, consumer, check }, i) => <div key={i} className="rr-inset rp-fields">
          {field('Output ' + (i + 1), name, name => change('outputs', i, { name }))}
          <Pick label={'Producer ' + (i + 1)} ids={ids} value={producer} set={producer => change('outputs', i, { producer })} />
          <Pick label={'Consumer ' + (i + 1)} ids={ids} value={consumer} set={consumer => change('outputs', i, { consumer })} />
          {field('Acceptance check ' + (i + 1), check, check => change('outputs', i, { check }), 2000)}
          <button type="button" onClick={() => remove('outputs', i)}>Remove output {i + 1}</button>
        </div>)}
      </div>
      <div className="rr-line rp-submit">
        <button type="submit" className="rr-primary" disabled={!canSave}>{selected ? 'Save revision' : 'Save proposal'}</button>
        <button type="button" onClick={cancel}>{draft ? 'Discard edits' : 'Cancel'}</button>
      </div>
    </fieldset>
  </form>;
}
