/**
 * ProjectNotice: the computer shows another project than this page. The page keeps its own (what is listed, typed and saved
 * here) and says so; it goes to the other one only when the person asks for it.
 */
import React, { useSyncExternalStore } from 'react';
import { useWorkspace } from '../../contexts/WorkspaceContext.jsx';
import { useConfirm } from '../ui/DialogProvider.jsx';
import { hasRetainedDrafts } from './IdeaCapture.jsx';
import { projectOf } from '../popoutName.js';
import { OTHER_PROJECT_CHANGED, OTHER_PROJECT_REFUSAL, otherProject } from '../../lib/compose-api.js';

const watchOtherProject = (changed) => {
  window.addEventListener(OTHER_PROJECT_CHANGED, changed);
  return () => window.removeEventListener(OTHER_PROJECT_CHANGED, changed);
};

const TYPED = 'textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=hidden]):not([type=range])';
const somethingTyped = () => [...document.querySelectorAll(TYPED)].some((field) => field.value.trim());
// A draft whose form is not on the page is lost with the page too.
const typedHere = () => somethingTyped() || hasRetainedDrafts();

/** `onLeave` runs before the page opens again; `stay`: a window that belongs to one project only offers no way out of it. */
export default function ProjectNotice({ className = 'border-b border-border bg-muted px-4 py-2 text-sm text-foreground', onLeave, stay = false }) {
  const { workspace, elsewhere, showOther } = useWorkspace();
  const confirm = useConfirm();
  const notPaired = useSyncExternalStore(watchOtherProject, otherProject);
  const own = projectOf(workspace);
  if (notPaired) {
    const pair = async () => {
      if (typedHere() && !await confirm({
        title: 'Pair with the other project?', body: 'What is typed on this page and not saved yet is lost.', confirmLabel: 'Pair',
      })) return;
      window.location.href = '/m/pair';
    };
    return (
      <div role="status" data-testid="project-not-paired" className={className}>
        {OTHER_PROJECT_REFUSAL} Its access to {own || 'the earlier project'} is kept: this page goes on by itself when that project is
        open on the computer again.
        {!stay && <>{' '}<button type="button" className="underline" onClick={pair}>Pair with the other project</button></>}
      </div>
    );
  }
  if (!elsewhere) return null;
  const other = projectOf(elsewhere.workspace);
  const go = async () => {
    if (typedHere() && !await confirm({
      title: `Show ${other}?`, body: `What is typed on this page and not saved yet is lost.`, confirmLabel: `Show ${other}`,
    })) return;
    onLeave?.();
    showOther();
  };
  return (
    <div role="status" data-testid="project-elsewhere" className={className}>
      {elsewhere.served
        ? `The computer now shows ${other}. This page stays on ${own}, and what you save goes there.`
        : `${own} is no longer open on the computer, so nothing can be saved here. The computer shows ${other}.`}
      {!stay && <>{' '}<button type="button" className="underline" onClick={go}>Show {other}</button></>}
    </div>
  );
}
