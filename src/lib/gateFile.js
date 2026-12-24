/**
 * gateFile.js: the text a gate shows, and what to say when its file is no longer the one the gate was opened with.
 * The service adds `artifactChange` ('changed' | 'missing' | 'unreadable') and `artifactNow` (server/gate-review.js).
 */
const NOTES = {
  changed: 'The file changed after this gate was opened. You see the file as it is now.',
  missing: 'The file of this gate is no longer there. You see it as it was when the gate was opened.',
  unreadable: 'The file of this gate can no longer be read. You see it as it was when the gate was opened.',
};

export const gateText = (gate) => gate?.artifactNow ?? gate?.artifactSnapshot ?? null;

export const gateFileNote = (gate) => NOTES[gate?.artifactChange] ?? null;

/** For the places that offer a decision without showing the file. Null when nothing changed. */
export const unreadChange = (gate) => (gate?.artifactChange
  ? 'The file of this gate changed after the gate was opened. Open the gate under Alerts, read the file there, then decide.'
  : null);
