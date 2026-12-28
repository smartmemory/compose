/**
 * A project that has no roadmap yet: a normal state, never a failed read. The reader route answers 404 for it and 500 when a
 * roadmap is there and could not be read (server/roadmap-reader.js). The history reading keeps only the status.
 */
export const noRoadmapYet = (error) => error === 'HTTP 404';
export const NO_CHANGES_YET = 'This project has no roadmap yet, so no change is recorded. It starts with its first item: run "compose feature" in the project folder, with a code and a short description.';
