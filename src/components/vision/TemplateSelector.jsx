import React, { useState, useEffect } from 'react';
import { FileText, Clock, Layers, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { TEMPLATE_CATEGORY_COLORS } from './constants.js';
import { wsFetch } from '../../lib/wsFetch.js';
import { lostWords } from '../../lib/sourceWords.js';

/**
 * TemplateSelector — Grid of pipeline template cards.
 *
 * Fetches /api/pipeline/templates and renders each as a clickable card.
 * On click, creates a draft via POST /api/pipeline/draft with { templateId }.
 *
 * COMP-PIPE-1-3: Pipeline authoring loop — template selection entry point.
 */

export default function TemplateSelector({ onRefreshDraft }) {
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(null);

  const [error, setError] = useState('');
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    wsFetch('/api/pipeline/templates')
      .then(r => {
        if (!r.ok) throw new Error(`Template list unavailable (${r.status})`);
        return r.json();
      })
      .then(data => {
        if (current) setTemplates(data.templates || []);
      })
      .catch(err => { if (current) setError(lostWords('The list of templates', err.message)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [visit]);

  const handleSelect = async ({ id, revision }) => {
    setCreating(id);
    setError('');
    try {
      const res = await wsFetch('/api/pipeline/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templateId: id, templateRevision: revision }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        console.error('[TemplateSelector] No draft was made:', res.status, data);
        setError(data.error || 'No draft was made. Refresh, then choose the template again.');
      }
    } catch {
      setError('Draft creation was not confirmed. Refresh to check for a saved draft.');
    } finally {
      await onRefreshDraft?.();
      setCreating(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin mr-2" />
        Loading templates...
      </div>
    );
  }

  if (error) return (
    <div role="alert" className="p-4 text-sm">
      {error}
      <button className="ml-2 underline" onClick={() => {
        onRefreshDraft?.();
        setVisit(v => v + 1);
      }}>Refresh</button>
    </div>
  );

  if (templates.length === 0) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground text-sm">
        No pipeline templates found
      </div>
    );
  }

  return (
    <div className="p-4 space-y-3">
      <div className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
        Choose a pipeline template
      </div>
      <p className="text-xs text-muted-foreground">Choose a template to create a draft. Review its steps before approval. Starting a run is separate.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {templates.map(t => (
          <button
            key={t.id + t.revision}
            onClick={() => handleSelect(t)}
            disabled={creating !== null}
            className={cn(
              'flex flex-col gap-2 p-3 rounded-lg border text-left transition-all',
              'hover:ring-1 hover:ring-accent/50',
              creating === t.id && 'opacity-60',
              TEMPLATE_CATEGORY_COLORS[t.category] || 'border-border bg-card',
            )}
          >
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 shrink-0" />
              <span className="text-sm font-medium text-foreground truncate">{t.label}</span>
            </div>
            {t.tsCompatible === false && (
              <span className="text-xs text-amber-500" title={t.tsIncompatibleReason}>Cannot run on this engine</span>
            )}
            <p className="text-xs text-muted-foreground line-clamp-2">{t.description}</p>
            <div className="flex items-center gap-3 text-[10px] text-muted-foreground mt-auto">
              <span className="flex items-center gap-1">
                <Layers className="w-3 h-3" /> {t.steps} {t.steps === 1 ? 'step' : 'steps'}
              </span>
              {t.estimated_minutes > 0 && <span className="flex items-center gap-1">
                <Clock className="w-3 h-3" /> ~{t.estimated_minutes}m
              </span>}
              <span className="ml-auto capitalize">{t.category}</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
