import { notify } from '../../cockpit/NotificationBar.jsx';

export async function runVisionMutation(label, mutate) {
  try {
    const result = await mutate();
    if (result?.error) throw new Error(result.error);
    if (result?.alreadyResolved) throw new Error('This gate is no longer pending');
    return result ?? true;
  } catch (error) {
    notify(`${label} failed. ${error.message || 'Request failed'}`, 'error');
    return null;
  }
}
