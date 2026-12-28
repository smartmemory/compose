/** What the engine knows about the commands of a run. A finished flow does not imply that every command ended. */
import { withDeadline } from '../build-cancel.js';

/** Read steps and any surviving commands together. A build must not hang on this answer. */
export async function engineAuditOf(stratum, flowId) {
  if (!flowId) return null;
  try { return await withDeadline(stratum.audit(flowId), 5000); } catch (error) {
    console.warn(`[build] WARNING: the engine did not say what became of the steps and commands of run ${flowId}: ${error?.message ?? error}`);
    return null;
  }
}

/** No answer counts as "still running": a command that may write must not meet a merge. */
export const commandsLeft = audit => !audit || Boolean(audit.commands?.length);
