// A past attempt and the Stratum run its own record names. The run id is the only link: never a title or a label.

export const attemptKey = (build) => JSON.stringify([build.featureCode ?? null, build.completedAt ?? null, build.flowId ?? null]);

export const canOpenRun = (nav, id) => Boolean(id && nav?.openRoom && nav.canNavigate?.('step', id) !== false);

export const openRun = (nav, id) => nav.openRoom('stratum', { kind: 'run', id });

export const runButton = (root, run) => [...(root?.querySelectorAll('button[data-run]') ?? [])].find((el) => el.dataset.run === run);
