/**
 * stratumProject.js — whose run or gate a Stratum answer is (COMP-V2-ACCEPTANCE-FIXES-1, A05-F3). Pure.
 *
 * Stratum keeps the runs of every project on this computer in one store, so its lists show them all. An answer names the
 * project as `project: {root, name}`: `root` is left out for a page that may not see paths, the whole field when the run
 * recorded none. The package's screens print `flowName` in the runs list, on the run page and on each gate beside its
 * buttons, and have no place of their own for a project: `withProjects` puts the words there. Only shown text changes; every
 * read and decision goes by run and step id. `projectShown` tells a newer package, which has its own place, to leave it out.
 */
export const NOT_RECORDED = 'project not recorded';

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const trimmed = (root) => str(root)?.replace(/(.)\/+$/, '$1') ?? null;
const lastPart = (root) => trimmed(root)?.split('/').pop() || null;

/** The project's name for a person, or null when the answer has none. */
export const projectName = (project) => str(project?.name) ?? lastPart(project?.root);

/**
 * True when the run belongs to another project than the chosen one (`{id, root}`). A run started in a folder of the chosen
 * project is that project's. Without both folders the names decide; nothing recorded, or nothing chosen, claims nothing.
 */
export function ofAnotherProject(project, chosen) {
  const root = trimmed(project?.root);
  const own = trimmed(chosen?.root);
  if (root && own) return root !== own && !root.startsWith(own === '/' ? own : `${own}/`);
  const name = projectName(project);
  const ownName = lastPart(own) ?? str(chosen?.id);
  return !!name && !!ownName && name !== ownName;
}

/** True only for a run recorded in the chosen project's own folder (by name where the page may not see folders). */
function sameFolder(project, chosen) {
  const [root, own] = [trimmed(project?.root), trimmed(chosen?.root)];
  return root && own ? root === own : !!projectName(project) && !ofAnotherProject(project, chosen);
}

/** "side-desk", "side-desk (another project)" or "project not recorded". */
export function projectWords(project, chosen) {
  const name = projectName(project);
  if (!name) return NOT_RECORDED;
  return ofAnotherProject(project, chosen) ? `${name} (another project)` : name;
}

/** The names of the other projects these gates belong to, each once. */
export const otherProjects = (gates, chosen) =>
  [...new Set((gates ?? []).filter((g) => ofAnotherProject(g?.project, chosen)).map((g) => projectName(g.project)))];

/**
 * The client with each run's and gate's project in its shown name; `onGates` gets every gate list as Stratum answered it. A gate
 * whose program is gone (`stopped`, server/gate-by-run.js) is not in the list: its buttons would promise what cannot happen.
 */
export function withProjects(client, chosen, onGates) {
  // A run's documents are paths in its own project, so only a run recorded for the chosen one may open them here.
  const here = new Map();
  // A row with no flow name (a run file Stratum could not read) says what it is itself.
  const named = (row) => { if (row?.id) here.set(row.id, sameFolder(row.project, chosen)); return words(row); };
  const words = (row) => (str(row?.flowName) ? { ...row, flowName: `${row.flowName} · ${projectWords(row.project, chosen)}`, projectShown: true } : row);
  // One run as it was just read, with the time of the reading for the run page (E-12).
  const read = (run) => (run ? { ...named(run), readAt: Date.now() } : run);
  const each = (rows) => (Array.isArray(rows) ? rows.map(named) : rows);
  return {
    ...client,
    documentsHere: (runId) => here.get(runId) === true,
    listRuns: async (...args) => each(await client.listRuns(...args)),
    getRun: async (...args) => read(await client.getRun(...args)),
    listGates: async (...args) => {
      const gates = await client.listGates(...args);
      if (Array.isArray(gates)) onGates?.(gates);
      return each(Array.isArray(gates) ? gates.filter((gate) => !gate?.stopped) : gates);
    },
    ...(client.subscribe && { subscribe: (runId, cb) => client.subscribe(runId, (run) => cb(read(run))) }),
  };
}
