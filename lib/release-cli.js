/**
 * release-cli.js: the command `compose release` (COMP-ROOM-REVIEW, B-RV). Every step it writes goes through release-record.js.
 * Nothing here builds, publishes, deploys or rolls back. Exit: 0 done, 1 refused, 2 wrong use, 3 the check did not find the version.
 */
import { readFileSync } from 'node:fs';
import { checkEvidence, recordEvidence } from './evidence.js';
import { packageFileIdentity } from './release-identity.js';
import { checkServer, handIn, recordPackage, STEPS } from './release-record.js';
import { readReleaseRecord } from './release-view.js';

export const RELEASE_USAGE = `Usage: compose release <command>

  packed <file.tgz>             record a package file that npm pack made: its commit and its fingerprint
  add <step> <version> [...]    record one step that another tool or a person saw
  check <address> <version>     ask a running Compose which version it is, and record the answer
  list [--json]                 every recorded version with its steps

A version is --commit <sha>, or --package <fingerprint> for one package of it.
Steps: ${STEPS.filter((s) => s !== 'packed').join(', ')}

Options of add:
  --by <name>                   who or which tool saw it
  --environment <name>          where (needed for installed, served, deployed, read_back and rolled_back)
  --receipt <json>              the receipt of a command: {"kind":"command","command","output_line","log","at","by","sha","repo"}, or - to read it
                                from input. Its line must be in the log. For merged: {"kind":"sha","sha","repo","at","by"}
  --ev <id>                     a receipt that is already recorded. Without a receipt the step is kept as a claim
  --failed                      the step was tried and failed
  --note <words>                what a reader should know
  --workspace=<id>              the project, when it is not the current folder`;

const VALUES = new Set(['commit', 'package', 'by', 'environment', 'ev', 'receipt', 'note']);
const wrong = (message) => Object.assign(new Error(message), { usage: true });

function parse(args) {
  const words = [], options = {};
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('--')) { words.push(args[i]); continue; }
    const [name, inline] = args[i].slice(2).split(/=(.*)/s);
    if (name === 'failed' || name === 'json') { options[name] = true; continue; }
    if (!VALUES.has(name)) throw wrong(`Unknown option --${name}`);
    const value = inline ?? args[++i];
    if (!value || (inline === undefined && value.startsWith('--'))) throw wrong(`--${name} needs a value`);
    options[name] = value;
  }
  return { words, options };
}

const label = ({ version, commit, fingerprint }) => [version ?? 'version unknown', `commit ${commit?.slice(0, 7) ?? 'unknown'}`, fingerprint ? `package ${fingerprint.slice(0, 12)}` : 'no package'].join(', ');
const said = ({ record, added }, words) => `${added ? words : 'Already recorded'}: ${label(record.data)}`;

/** Checks a receipt the way the state tools do, and records it. */
function recordedReceipt(text) {
  let evidence;
  try { evidence = JSON.parse(text === '-' ? readFileSync(0, 'utf8') : text); } catch { throw wrong('The receipt is not JSON.'); }
  try {
    const accepted = checkEvidence(evidence, 'compose release', {});
    return recordEvidence(accepted.evidence, { checks: accepted.checks }).id;
  } catch (error) { throw new Error(`the receipt was refused: ${(error.reasons ?? [error.message]).join('; ')}`); }
}

const STATE = { recorded: 'recorded', failed: 'FAILED', claimed: 'claimed, no receipt', only_here: 'only on this computer', not_recorded: 'not recorded' };
const stateText = ({ state, entries }) => (state === 'claimed' && entries[0].result === 'failed' ? 'claimed FAILED, no receipt' : STATE[state]);
function listLines(answer) {
  const lines = answer.packages.flatMap(({ name, versions, more, goBackTo }) => [name ?? 'This project',
    ...versions.flatMap((v) => [`  ${label(v)}`, ...v.steps.map((s) => `    ${s.step.replace('_', ' ').padEnd(12)}${stateText(s)}${s.entries.length > 1 ? ` (${s.entries.length} entries)` : ''}`)]),
    ...(more ? [`  ${more} older not listed`] : []), `  Go back to: ${goBackTo ? label(goBackTo) : 'not known'}`]);
  return lines.length ? lines : ['No version is recorded yet.'];
}

const COMMANDS = {
  packed(root, [file], _options, out) {
    if (!file) throw wrong('Name the package file.');
    const identity = packageFileIdentity(file, { project: root });
    out(said(recordPackage(root, identity), 'Recorded as packed'));
    out(`Fingerprint: ${identity.fingerprint}`);
    if (!identity.commit) out('WARNING: this package does not name its commit.');
    else if (identity.uncommitted) out('WARNING: it was packed with changes its commit does not have.');
    else if (identity.uncommitted === null) out('WARNING: it is unknown whether it was packed with changes its commit does not have.');
  },
  add(root, [step], { package: fingerprint, receipt, ...options }, out) {
    if (!step) throw wrong('Name the step.');
    if (receipt && options.ev) throw wrong('Give --receipt or --ev, not both.');
    if (receipt) options.ev = recordedReceipt(receipt);
    const saved = handIn(root, { step, fingerprint, ...options });
    out(said(saved, `Recorded ${step.replace('_', ' ')}`));
    const entry = saved.record.data.entries.at(-1);
    if (saved.added && entry.basis === 'claim') out('Kept as a claim: no receipt names this version.');
    if (saved.added && entry.local) out('On this computer only. Not a real deployment.');
  },
  async check(root, [url], { commit, package: fingerprint, environment, by }, out) {
    if (!URL.canParse(url ?? '')) throw wrong('Name the address of the running Compose, for example http://127.0.0.1:4001');
    const { passed, note, record } = await checkServer(root, { url, commit, fingerprint, environment, by });
    out(passed ? `It runs ${label(record.data)}` : `NOT the version asked for. ${note}`);
    return passed ? 0 : 3;
  },
  list(root, _words, { json }, out) {
    const answer = readReleaseRecord(root);
    if (json) out(JSON.stringify(answer.packages, null, 2)); else listLines(answer).forEach((line) => out(line));
  },
};

/** Runs the command for the project at `root` and answers its exit code. */
export async function runRelease(root, [name, ...args], { out = console.log, err = console.error } = {}) {
  if (!name || ['help', '--help', '-h'].includes(name) || args.includes('--help') || args.includes('-h')) { out(RELEASE_USAGE); return name ? 0 : 2; }
  try {
    if (!Object.hasOwn(COMMANDS, name)) throw wrong(`Unknown command: ${name}`);
    const { words, options } = parse(args);
    return await COMMANDS[name](root, words, options, out) ?? 0;
  } catch (error) {
    err(`compose release: ${error.message}`);
    if (error.usage) err('For the options, run: compose release --help');
    return error.usage ? 2 : 1;
  }
}
