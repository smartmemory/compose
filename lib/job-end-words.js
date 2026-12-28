/** job-end-words.js: how a job came to its end, in the words every page says. `end` comes from lib/job-life.js. Pure: the browser reads it too. */
export const JOB_END_WORDS = { stopped: 'stopped by a person', failed: 'ended with an error', ended: 'ended', lost: 'ended without a result' };

/**
 * The same for a wave step that is still taken: `{ok, text}`. The launcher frees a taken step only when it is told how it went, so
 * the end of its job is not yet the end of the step.
 */
export const takenStepWords = (label, end, at) => (end === 'unseen' ? {
  ok: false, unknown: true,
  text: `${at ? 'started at ' + new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : 'marked as started'}, no sign of its job${label ? ' ' + label : ''}, and the step is still taken`,
} : {
  ok: end === 'ended',
  text: `its job${label ? ' ' + label : ''} ${end === 'stopped' ? 'was ' : ''}${JOB_END_WORDS[end]}` +
    (end === 'ended' ? ', and its result is not taken over yet, so the step is still taken' : ', and the step is still taken'),
});
