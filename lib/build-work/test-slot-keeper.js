/**
 * Holds a test slot. The command that the person named starts this program once it has a slot, and gives the slot back when this
 * program ends. It ends when Compose closes its input, so also when Compose was killed, and when the command that holds the slot is
 * gone. Started by test-slot.js only. Loads no code but its own.
 */
import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';

const [mark] = process.argv.slice(2);
const parent = process.ppid;
const hash = value => createHash('sha256').update(mark + value).digest('hex');
const say = value => process.stdout.write(mark + ' ' + JSON.stringify(value) + '\n');

/** What the command added to the environment. Compose sends hashes of its own, so that no value passes through the command. */
function added(known) {
  return Object.fromEntries(Object.entries(process.env).filter(([name, value]) => known[name] !== hash(value)));
}

process.stdout.on('error', () => process.exit(0)); // nobody listens any more
const leaveWithParent = () => { if (process.ppid !== parent) process.exit(1); };
setInterval(leaveWithParent, 200).unref();
createInterface({ input: process.stdin }).on('line', line => {
  leaveWithParent(); // no answer once the slot is lost
  const { known, ask } = JSON.parse(line);
  say(known ? { env: added(known) } : { answer: ask });
}).on('close', () => process.exit(0));
