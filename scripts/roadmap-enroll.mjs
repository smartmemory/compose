// Private host operation. The caller pins the workspace and exact preview digest.
import { readFileSync } from 'node:fs';
import { prepareEnrollment, enroll, refreshEnrollment, rollbackEnrollment } from '../lib/roadmap-enrollment.js';
const [operation, root, path, digest, approved] = process.argv.slice(2);
if (!root || !path || !['preview', 'apply', 'rollback', 'refresh'].includes(operation))
  throw Error(
    'preview ROOT REVIEW | apply ROOT REVIEW DIGEST | rollback ROOT DIGEST | refresh ROOT REVIEW OLD [NEW]',
  );
const review = operation !== 'rollback' && JSON.parse(readFileSync(path, 'utf8'));
const result =
  operation === 'refresh'
    ? refreshEnrollment(root, review, digest, approved)
    : operation === 'preview'
      ? prepareEnrollment(root, review).receipt
      : operation === 'apply'
        ? enroll(root, review, digest)
        : rollbackEnrollment(root, path);
console.log(JSON.stringify(result, null, 2));
