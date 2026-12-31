/** Holds or awaits a test slot until it is killed: slot-holder.mjs <project>. Says "held" once it has one. */
import { withTestSlot } from '../../lib/build-work/test-slot.js';

await withTestSlot({ project: process.argv[2], say: () => {} }, async slot => {
  process.stdout.write('held ' + slot.DEMO_SLOT + '\n');
  await new Promise(done => setTimeout(done, 60_000));
});
