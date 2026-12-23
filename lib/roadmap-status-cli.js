// `compose roadmap set-status` for an ordinary project: feature.json is the source, ROADMAP.md is generated from it.
// The change goes through the one status writer. This file only reads the arguments and words the answer.
import { setFeatureStatus } from './feature-writer.js';

const USAGE = 'usage: compose roadmap set-status <CODE> <STATUS> [--note "..."]';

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
