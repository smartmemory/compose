/** One wording for "being stopped" on the build card and the build page. */
export function stopWords(status, asking) {
  if (asking) return { status: 'stopping', button: 'Stopping…', note: 'Asked to stop. Waiting for its program to end.' };
  if (status === 'stopping') return { status, button: 'Stop again', note: 'Asked to stop. Its program is still running.' };
  return { status, button: 'Abort', note: null };
}
