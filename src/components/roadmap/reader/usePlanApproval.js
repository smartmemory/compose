// Send one approval, and keep the exact request until the saved record answers for it.
import { useRef, useState } from 'react';
import { draftSlot, dropDraft, readDraft, saveDraft } from '../../../lib/formDraft.js';
import { post } from './useRoadmapCommand.js';
import { approvalCommand, confirms, historyCommand } from './planRevision.js';

const ABSENT = 'That reviewed revision is unavailable';

export function usePlanApproval(subject, onSaved) {
  const { workspace, owner, target } = subject;
  const slot = draftSlot(workspace, 'plan approval', target.project, target.work, owner);
  const [pending, setPending] = useState(() => readDraft(slot));
  const [state, set] = useState({});
  const sending = useRef(false);

  function settle(message = '') {
    dropDraft(slot);
    setPending(null);
    set({ error: message });
  }
  async function once(work) {
    if (sending.current) return;
    sending.current = true;
    set({ busy: true });
    try { await work(); } finally { sending.current = false; }
  }
  function saved(revision) {
    settle();
    onSaved(revision);
  }
  const send = (command, first) => once(async () => {
    try {
      const result = await post(workspace, 'roadmap/apply', command);
      if (!confirms(result, command)) throw Error('The saved receipt does not match this approval.');
      saved(result);
    } catch (error) {
      // Only the first answer can prove nothing was saved. A refused retry says nothing about the first try.
      if (first && error.status >= 400 && error.status < 500) return settle('Not approved. ' + error.message);
      set({ error: 'Approval unconfirmed. ' + error.message });
    }
  });
  const check = () => once(async () => {
    try {
      const version = pending.scope.baseVersion + 1;
      const { revision } = await post(workspace, 'roadmap/preview', historyCommand(subject, version));
      if (confirms(revision, pending)) return saved(revision);
      settle('That approval was not saved. Another revision was recorded instead. Compare again.');
    } catch (error) {
      set({ error: error.message === ABSENT ? 'No saved approval found yet.' : 'Could not check history. ' + error.message });
    }
  });
  function approve(review) {
    if (pending || sending.current) return;
    const command = approvalCommand(review);
    saveDraft(slot, command, 'pending');
    setPending(command);
    send(command, true);
  }
  return { pending, busy: state.busy, error: state.error, approve, check,
    retry: () => send(pending, false), discard: () => settle('Stopped checking. This does not undo an approval that was saved.') };
}
