// A genuine work journal in disposable repositories with bare local remotes (the repository's own fixtures, stub evaluator):
// one feature (RD-4), version 1 handed in and reviewed with two findings, then version 2 handed in.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dispatchWorkspace } from './work-dispatch-fixture.js';
import { listed } from './work-review-fixture.js';

export function prepareReviewProject() {
  const cleanups = [];
  const cleanup = () => { for (const fn of cleanups.splice(0).reverse()) fn(); };
  try {
    const w = dispatchWorkspace({ after: (fn) => cleanups.push(fn) }, { filed: ['RD-4'] });
    const first = w.propose(w.A);
    w.review(first, w.A, { report: w.report('# Review\n- M1: no test covers the filtered export\n'), verdict: 'findings',
      findings: listed({ id: 'L1', severity: 'LOW' }, { id: 'M1', severity: 'MEDIUM' }) });
    w.propose(w.B);
    w.system();
    return { root: w.root, cleanup, workDir: w.dir, w };
  } catch (error) {
    cleanup();
    throw error;
  }
}
