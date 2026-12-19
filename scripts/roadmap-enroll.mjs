// Private host operation. The caller pins the workspace and exact preview digest.
import { readFileSync } from 'node:fs';
import { prepareEnrollment, enroll, rollbackEnrollment } from '../lib/roadmap-enrollment.js';
const [operation, root, path, digest] = process.argv.slice(2);
if (!root || !path || !['preview', 'apply', 'rollback'].includes(operation))
  throw Error('preview ROOT REVIEW | apply ROOT REVIEW DIGEST | rollback ROOT DIGEST');
const review = operation !== 'rollback' && JSON.parse(readFileSync(path, 'utf8'));
const result =
  operation === 'preview'
    ? prepareEnrollment(root, review).receipt
    : operation === 'apply'
      ? enroll(root, review, digest)
      : rollbackEnrollment(root, path);
console.log(JSON.stringify(result, null, 2));
