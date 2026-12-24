/** job-life.js: does a started job still run on this computer? One reading of the program list answers it, never the time that went by. */
import { spawnSync } from 'node:child_process';

const START_SLACK_S = 5; // ps tells the start to the second, the job record to the fraction

/** Every program of this computer as `{pid, group, started, command}`, or null when the list cannot be read. Never printed: a command line can carry a secret. */
export function readPrograms() {
  const { stdout, status, error } = spawnSync('ps', ['-axww', '-o', 'pid=,pgid=,lstart=,command='],
    { encoding: 'utf8', timeout: 10_000, maxBuffer: 64 * 1024 * 1024, env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' } });
  if (error || status !== 0) return null;
  const rows = stdout.split('\n').map((line) => /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]+\s+\d{4})\s(.*)$/.exec(line))
    .filter(Boolean).map((m) => ({ pid: Number(m[1]), group: Number(m[2]), started: Date.parse(m[3] + ' UTC') / 1000, command: m[4] }));
  return rows.some((r) => r.pid === process.pid) ? rows : null; // a list without this very program is not the whole list
}

/** A job is alive while anything is left in its process group. A leader that began at another moment only took over the number. */
export function jobAlive(programs, job) {
  if (programs.some((p) => p.command.includes(`detach-job-mark ${job.mark};`))) return true;
  const group = programs.filter((p) => p.group === job.pid);
  const leader = group.find((p) => p.pid === job.pid);
  return group.length > 0 && !(leader && Math.abs(leader.started - job.started_ts) > START_SLACK_S);
}
