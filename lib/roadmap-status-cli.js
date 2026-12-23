// `compose roadmap set-status` for an ordinary project: feature.json is the source, ROADMAP.md is generated from it.
// The change goes through the one status writer. This file only reads the arguments and words the answer.
import { setFeatureStatus } from './feature-writer.js';

export const USAGE = `usage: compose roadmap set-status <CODE> <STATUS> [--note "..."] [--roadmap <ROADMAP.md> --features <dir>]
  --roadmap and --features go together and name a roadmap that keeps its own text (narrative or enrolled)
  COMPLETE needs commit and test evidence: use compose record-completion. A narrative roadmap is exempt and takes COMPLETE here`;

const PATH_OPTIONS = ['--roadmap', '--features'];

/** Why the path options cannot be honoured, or null. One alone would leave the other side pointing at another project. */
export function pathOptionFault(args) {
  const joined = args.find((arg) => PATH_OPTIONS.some((option) => arg.startsWith(option + '=')));
  if (joined) {
    const option = joined.slice(0, joined.indexOf('='));
    return `${joined} is not read. Write ${option} <path>`;
  }
  const given = PATH_OPTIONS.filter((option) => args.includes(option));
  for (const option of given) {
    const value = args[args.indexOf(option) + 1];
    if (!value?.trim() || value.startsWith('--')) return `${option} needs a value`;
  }
  if (given.length !== 1) return null;
  return `${given[0]} needs ${PATH_OPTIONS.find((option) => option !== given[0])} as well, so that the records and the roadmap belong together`;
}

/** @returns {Promise<number>} the exit code */
export async function setOrdinaryStatus(cwd, args) {
  const fail = (message) => {
    console.error(message);
    return 1;
  };
  const [code, status] = args;
  if (!code || !status || code.startsWith('--') || status.startsWith('--')) return fail(USAGE);
  if (args.includes('--dry-run'))
    return fail('compose roadmap set-status: --dry-run is not available in this project. Nothing was changed');
  const at = args.indexOf('--note');
  const note = at < 0 ? undefined : args[at + 1]?.trim();
  if (at >= 0 && (!note || note.startsWith('--'))) return fail('compose roadmap set-status: --note needs a value');
  try {
    const result = await setFeatureStatus(cwd, { code, status: status.toUpperCase(), reason: note });
    console.log(result.noop ? `${code} is already ${result.to}` : `set ${code} ${result.from} -> ${result.to}`);
    return 0;
  } catch (error) {
    return fail('Roadmap set-status failed: ' + readable(error, code));
  }
}

// The writer's messages name its module and its `force` argument, which this command does not have.
function readable(error, code) {
  if (error.code === 'COMPLETE_VIA_GATE_ONLY')
    return `COMPLETE needs a commit and test evidence. Use \`compose record-completion\` for ${code}`;
  return error.message.replace(/^feature-writer: /, '').replace(/ Pass force: true to override\.$/, '');
}
