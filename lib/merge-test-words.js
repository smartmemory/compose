/** The same exception follows the saved revision into history, the CLI and Past builds. */
export function mergeTestWords(decision) {
  if (decision === 'project') return 'Merged without tests, allowed by the project.';
  if (decision === 'person') return 'Merged without tests, approved for this revision only.';
  return null;
}
