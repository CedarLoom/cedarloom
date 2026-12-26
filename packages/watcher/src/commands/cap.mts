// The subcommand cap: the owner's usage cap of a task (caps.mts).
import { readFileSync } from 'node:fs';
import { NAMES } from '@cedarloom/shared/metrics';
import { applied, capOf, type Caps, keysOf, next as nextCap, parse as parseCaps, VALUE } from '../caps.mts';
import { loginAt } from '../branch-rules.mts';
import { CAPS, edited, labelsOf, message, readJobs, unlabel, writeJson } from '../common.mts';
import { labelTimes, texts } from '../ends.mts';
import { entryOf } from '../queue.mts';
import { capStopped } from '../watch.mts';
import { metricsOf, metricsOn } from './read.mts';
import { CAP_USAGE } from './usage.mts';

// `cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>`: sets the owner's usage cap of a task, its issue (an outside tracker's too) or pull
// request (caps.mts), which the next
// poll enforces on its running job and the briefs of its later jobs carry, until its pull request merges or closes (pruneCaps). It
// refuses a task with no job in jobs.json, any value while no metric is on, a number while tokens is off or where its job stopped past
// another metric's cap, a cap at or under what its current job used by the last poll, and x2 where that job has no cap. On a pull request whose last worker the watcher stopped past its cap, it then removes needs-human where that stop alone
// set it (capStopped), and decide starts the follow-up that goes on; a failed removal exits 1 with the cap set.
export function capCommand(target: string, value: string) {
  const entry = entryOf(target);
  if (!entry || !VALUE.test(value)) throw new Error(`usage: cedarloom.mts ${CAP_USAGE}`);
  const key = `${entry.tracker.toLowerCase()}#${entry.n}`;
  const { jobs } = readJobs();
  const mine = jobs.filter((j) => !j.closed && keysOf(j, jobs).includes(key));
  const job = mine.findLast((j) => !j.handled) ?? mine.at(-1);
  if (!job) throw new Error(`${target}: no job of the watcher works on it`);
  const on = metricsOn();
  // Read, checked and written under the lock the watcher's own writes of caps.json take.
  const cap = edited(CAPS, () => {
    let caps: Caps = {};
    try { caps = parseCaps(readFileSync(CAPS, 'utf8')); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`${CAPS}: not read, fix or remove it first: ${message(e)}`); }
    if (!on.length) throw new Error(`${target}: no usage metric is on in the user config's caps`);
    if (!['x2', 'unlimited'].includes(value) && !on.includes('tokens')) throw new Error(`${target}: tokens is off in the user config's caps; give x2 or unlimited`);
    if (!['x2', 'unlimited'].includes(value) && job.capped !== undefined && job.capped.metric !== 'tokens') throw new Error(`${target}: its job ${job.job} stopped past its ${NAMES[job.capped.metric]} cap, which a number does not raise; give x2 or unlimited`);
    const now = Object.fromEntries(Object.entries(metricsOf(job, caps, jobs, on)).flatMap(([m, u]) => (u.cap === null ? [] : [[m, u.cap]])));
    const set = nextCap(value, now, new Date().toISOString(), capOf(caps, job, jobs));
    const cap = applied(set, job.caps ?? {}, on);
    // A job that runs spends on; the next one starts at 0.
    const under = job.handled || job.outOfTime ? undefined : on.find((m) => cap[m] !== undefined && job.used?.[m] !== undefined && cap[m] <= job.used[m]);
    if (under !== undefined) throw new Error(`${target}: a cap of ${cap[under]} ${NAMES[under]} is at or under the ${job.used?.[under]} its job ${job.job} used by the last poll`);
    writeJson(CAPS, { ...caps, [key]: set });
    return cap;
  });
  const out = { task: key, job: job.job, metrics: Object.fromEntries(on.map((m) => [m, { used: job.used?.[m] ?? null, cap: cap[m] ?? null }])) };
  if (job.capped === undefined || job.pr === undefined) return out;
  if (!job.handled) return { ...out, needsOwner: `not removed: the watcher still ends the stopped job; once its ${labelsOf(job.repo).needsHuman} is on, remove it yourself` };
  try {
    const self = loginAt(job.repo, {});
    const last = labelTimes(job.repo, job.pr);
    if (!capStopped(texts(job.repo, job.pr), self, { labelled: last('labeled', labelsOf(job.repo).needsHuman), unlabelled: last('unlabeled', labelsOf(job.repo).needsHuman) }, job.started)) return { ...out, needsOwner: 'kept: it is off, or a reason other than the cap stop set it' };
    unlabel(job.repo, job.pr, 'pull request');
    return { ...out, needsOwner: 'removed' };
  } catch (e) {
    process.exitCode = 1;
    return { ...out, needsOwner: `not removed: ${message(e)}` };
  }
}
