import { notify } from '../../cockpit/NotificationBar.jsx';
import { answeredFirstLine } from '../../../lib/gateAnswered.js';

export async function runVisionMutation(label, mutate) {
  try {
    const result = await mutate();
    // apiCall already toasted this failure (COMP-APICALL-ERRORS-1): report it, do not toast twice.
    if (result?.error && result.notified) return null;
    if (result?.error) throw new Error(result.error);
    if (result?.alreadyResolved) {
      notify(answeredFirstLine(result), 'warn', 12_000);
      return null;
    }
    return result ?? true;
  } catch (error) {
    notify(`${label} failed. ${error.message || 'Request failed'}`, 'error');
    return null;
  }
}
