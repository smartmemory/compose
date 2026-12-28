/**
 * StepInspector — COMP-PIPE-EDIT-2 / T5.
 *
 * Side panel that edits the editor's currently selected step. Structure follows
 * SettingsPanel.jsx (persistent side panel); field widgets follow
 * ItemFormDialog.jsx (controlled inputs, Tailwind HSL tokens, cn()).
 *
 * Fields: id, agent, intent (textarea), inputs (key/value add/remove rows),
 * output_contract (select of the spec's contracts + TaskGraph + (none)), ensure
 * (rows), retries (number), on_fail (select of other step ids + (none)).
 * An input or a check that is not a text keeps its kind (ValueField): a check of a
 * v1 workflow is an object, `{ expr }` is edited as its expression, any other as YAML.
 *
 * Every edit routes through the store: updateStep(id, patch), except an id edit
 * which routes through renameStep(oldId, newId) so all reference fields are
 * rewritten and the _renamedFrom save hint is set. Inline errors come from
 * editorErrors.warningsByStepId[stepId]. Editing is disabled for read-only
 * (v0.1) specs.
 */
import React, { useState, useEffect } from 'react';
import { Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { useVisionStore } from './useVisionStore.js';
import { flowSteps, stepKindWords } from '../../lib/pipeline-model.js';
import { isStructured, valueToText } from '../../lib/value-text.js';
import { CommitInput, INPUT_CLS, ValueField } from './editorFields.jsx';
import PipelineRunnerFacts from './PipelineRunnerFacts.jsx';

const LABEL_CLS = 'text-[10px] text-muted-foreground uppercase tracking-wider';

function Field({ label, children, hint }) {
  return (
    <label className="flex flex-col gap-1">
      <span className={LABEL_CLS}>{label}</span>
      {children}
      {hint && <span className="text-[10px] text-muted-foreground/70">{hint}</span>}
    </label>
  );
}

// A check written as { expr: "..." } is edited as the expression alone.
const isExprCheck = (check) => isStructured(check) && Object.keys(check).length === 1 && typeof check.expr === 'string';
/** The options of a select plus the value the file has, so an unknown one is shown as it is and not as "(none)". */
const withCurrent = (options, value) => (value == null || options.includes(value) ? options : [...options, value]);

// A v1 workflow spells these three `with`, `out` and `attempts`, which the form cannot write yet. It shows what
// the file has and says where to change it: writing the old names would make a workflow no save accepts.
const V1_FIELDS = { inputs: 'with', output_contract: 'out', retries: 'attempts' };
const isSet = (value) => value != null && !(typeof value === 'object' && Object.keys(value).length === 0);

function ShownValue({ label, value }) {
  return (
    <Field label={label} hint="Change this in the YAML text.">
      <div className="text-xs text-foreground whitespace-pre-wrap break-words">{isSet(value) ? valueToText(value) : '(none)'}</div>
    </Field>
  );
}

export default function StepInspector() {
  const model = useVisionStore(s => s.editorModel);
  const selectedFlow = useVisionStore(s => s.editorSelectedFlow);
  const selectedStepId = useVisionStore(s => s.editorSelectedStep);
  const errors = useVisionStore(s => s.editorErrors);
  const readOnly = useVisionStore(s => s.editorReadOnly);
  const updateStep = useVisionStore(s => s.updateStep);
  const renameStep = useVisionStore(s => s.renameStep);

  const steps = model && selectedFlow ? flowSteps(model, selectedFlow) : [];
  const step = steps.find(s => s.id === selectedStepId) || null;

  // Local id buffer so a half-typed id doesn't rename on every keystroke; commit
  // the rename on blur / Enter.
  const [idDraft, setIdDraft] = useState('');
  useEffect(() => { setIdDraft(step?.id ?? ''); }, [step?.id]);

  if (!step) {
    return (
      <div className="p-4 text-sm text-muted-foreground">
        Select a step on the canvas to edit it.
      </div>
    );
  }

  const stepWarnings = errors?.warningsByStepId?.[step.id] || [];
  // Built-in TaskGraph is always offered, but if the spec already defines a
  // TaskGraph contract (legacy specs do), don't add a second built-in option.
  const contractNames = Object.keys(model.contracts || {});
  const contractOptions = [
    ...contractNames,
    ...(contractNames.includes('TaskGraph') ? [] : ['TaskGraph']),
    '(none)',
  ];
  const otherStepIds = steps.filter(s => s.id !== step.id).map(s => s.id);

  const commitId = () => {
    const next = idDraft.trim();
    if (next && next !== step.id) renameStep(step.id, next);
    else setIdDraft(step.id);
  };

  // ── inputs (key/value rows) ────────────────────────────────────────────────
  const inputs = step.inputs || {};
  const setInputs = (next) => updateStep(step.id, { inputs: next });
  const addInputRow = () => {
    let key = 'key';
    let n = 1;
    while (Object.prototype.hasOwnProperty.call(inputs, key)) { key = `key_${++n}`; }
    setInputs({ ...inputs, [key]: '' });
  };
  const renameInputKey = (oldKey, newKey) => {
    // A name in use is refused: taking it would drop the other input.
    if (Object.prototype.hasOwnProperty.call(inputs, newKey)) return false;
    const next = {};
    for (const [k, v] of Object.entries(inputs)) next[k === oldKey ? newKey : k] = v;
    setInputs(next);
    return true;
  };
  const setInputValue = (key, value) => setInputs({ ...inputs, [key]: value });
  const removeInputRow = (key) => {
    const next = { ...inputs };
    delete next[key];
    setInputs(next);
  };

  // ── ensure (string rows) ───────────────────────────────────────────────────
  const ensure = Array.isArray(step.ensure) ? step.ensure : [];
  const setEnsure = (next) => updateStep(step.id, { ensure: next });
  const setEnsureAt = (i, value) => setEnsure(ensure.map((e, idx) => (idx === i ? value : e)));
  const addEnsureRow = () => setEnsure([...ensure, model.version === 1 ? { expr: '' } : '']);
  const removeEnsureRow = (i) => setEnsure(ensure.filter((_, idx) => idx !== i));

  const disabled = readOnly;
  // An old name the file already has stays editable, so it can be taken out.
  const kindWords = stepKindWords(step);
  const shownOnly = (field) => model.version === 1 && !isSet(step[field]);

  return (
    <div className="h-full overflow-y-auto p-4 space-y-4" data-testid="step-inspector">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Step</h3>
        {readOnly && <span className="text-[10px] text-muted-foreground/70">read-only</span>}
      </div>

      {stepWarnings.length > 0 && (
        <div className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1.5 space-y-0.5">
          {stepWarnings.map((w, i) => (
            <p key={i} className="text-[10px] text-destructive">{w}</p>
          ))}
        </div>
      )}

      {/* id */}
      <Field label="ID">
        <input
          type="text"
          value={idDraft}
          disabled={disabled}
          onChange={e => setIdDraft(e.target.value)}
          onBlur={commitId}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); commitId(); } }}
          className={cn(INPUT_CLS, disabled && 'opacity-60 cursor-not-allowed')}
        />
      </Field>

      {/* agent, or what the step is when it has none of its own; an agent written there by mistake can still be removed */}
      {kindWords && <ShownValue label="Kind" value={kindWords} />}
      {(!kindWords || step.agent !== undefined) && (
      <Field label="Agent" hint="provider:template:tier">
        <input
          type="text"
          value={step.agent ?? ''}
          disabled={disabled}
          placeholder={model.version === 1 ? 'claude' : 'claude:design:opus'}
          onChange={e => updateStep(step.id, { agent: e.target.value || undefined })}
          className={cn(INPUT_CLS, disabled && 'opacity-60 cursor-not-allowed')}
        />
      </Field>
      )}

      <PipelineRunnerFacts step={step} />

      {/* intent */}
      <Field label="Intent">
        <textarea
          value={step.intent ?? ''}
          disabled={disabled}
          rows={3}
          onChange={e => updateStep(step.id, { intent: e.target.value })}
          className={cn(INPUT_CLS, 'resize-none', disabled && 'opacity-60 cursor-not-allowed')}
        />
      </Field>

      {/* inputs */}
      {shownOnly('inputs') ? <ShownValue label="Inputs" value={step._extra?.[V1_FIELDS.inputs]} /> : (
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className={LABEL_CLS}>Inputs</span>
          {!disabled && (
            <button type="button" onClick={addInputRow}
              className="text-muted-foreground hover:text-foreground" title="Add input">
              <Plus className="h-3 w-3" />
            </button>
          )}
        </div>
        {Object.entries(inputs).length === 0 && (
          <span className="text-[10px] text-muted-foreground/70">No inputs</span>
        )}
        {Object.entries(inputs).map(([key, value]) => (
          <div key={key} className="flex items-center gap-1">
            <CommitInput
              value={key} disabled={disabled} placeholder="key"
              onCommit={next => renameInputKey(key, next)}
              className={cn(INPUT_CLS, 'w-1/3')}
            />
            <ValueField
              key={`${step.id}:${key}`} value={value} disabled={disabled} placeholder="$.input.x"
              onChange={next => setInputValue(key, next)} className="flex-1"
            />
            {!disabled && (
              <button type="button" onClick={() => removeInputRow(key)}
                className="text-muted-foreground hover:text-destructive" title="Remove">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        ))}
      </div>
      )}

      {/* output_contract */}
      {shownOnly('output_contract') ? <ShownValue label="Output Contract" value={step._extra?.[V1_FIELDS.output_contract]} /> : (
      <Field label="Output Contract">
        <select
          value={step.output_contract ?? '(none)'}
          disabled={disabled}
          onChange={e => updateStep(step.id, {
            output_contract: e.target.value === '(none)' ? undefined : e.target.value,
          })}
          className={cn(INPUT_CLS, 'cursor-pointer', disabled && 'opacity-60 cursor-not-allowed')}
        >
          {withCurrent(contractOptions, step.output_contract).map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      )}

      {/* ensure */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className={LABEL_CLS}>Ensure</span>
          {!disabled && (
            <button type="button" onClick={addEnsureRow}
              className="text-muted-foreground hover:text-foreground" title="Add ensure">
              <Plus className="h-3 w-3" />
            </button>
          )}
        </div>
        {ensure.length === 0 && (
          <span className="text-[10px] text-muted-foreground/70">No postconditions</span>
        )}
        {ensure.map((expr, i) => (
          <div key={i} className="flex items-center gap-1">
            <ValueField
              key={`${step.id}:${i}`} value={isExprCheck(expr) ? expr.expr : expr} disabled={disabled} placeholder="expression"
              onChange={next => setEnsureAt(i, isExprCheck(expr) ? { expr: next } : next)} className="flex-1"
            />
            {!disabled && (
              <button type="button" onClick={() => removeEnsureRow(i)}
                className="text-muted-foreground hover:text-destructive" title="Remove">
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* retries */}
      {shownOnly('retries') ? <ShownValue label="Attempts" value={step._extra?.[V1_FIELDS.retries]} /> : (
      <Field label="Retries">
        <input
          type="number" min={0}
          value={step.retries ?? ''}
          disabled={disabled}
          onChange={e => updateStep(step.id, {
            retries: e.target.value === '' ? undefined : Number(e.target.value),
          })}
          className={cn(INPUT_CLS, disabled && 'opacity-60 cursor-not-allowed')}
        />
      </Field>
      )}

      {/* on_fail */}
      <Field label="On Fail">
        <select
          value={step.on_fail ?? '(none)'}
          disabled={disabled}
          onChange={e => updateStep(step.id, {
            on_fail: e.target.value === '(none)' ? undefined : e.target.value,
          })}
          className={cn(INPUT_CLS, 'cursor-pointer', disabled && 'opacity-60 cursor-not-allowed')}
        >
          <option value="(none)">(none)</option>
          {withCurrent(otherStepIds, step.on_fail).map(id => <option key={id} value={id}>{id}</option>)}
        </select>
      </Field>
    </div>
  );
}
