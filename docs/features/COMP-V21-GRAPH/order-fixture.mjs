// Synthetic topology. Node 0 is done, 22 is the target, 23 is an optional follow-up.
export const needs = [[], [0], [], [], [1], [1], [1], [3, 1], [4, 5, 6], [8], [9], [10, 2],
  [1, 2], [11], [12, 13], [11], [11], [15], [16, 17], [7, 11], [10, 7, 12], [15, 16],
  [14, 18, 19, 20, 21], [22]];
export const code = i => 'DEMO-' + (100 + i);
