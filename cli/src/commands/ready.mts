// cedarloom ready: adds the ready label once the start checks pass, and takes it off again.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { withLockAsync } from '@cedarloom/shared/lock';
import { modeOf } from '@cedarloom/shared/order';
import { stateFolder } from '@cedarloom/shared/state';
import { entryArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { host, itemAt, labelsFor, repoConfigOf, watcher } from '../plugin.mts';
import { labelled } from '../pulls.mts';
import { cedarloomFile, type Listed, ownerRepositories, PUSH, watched } from '../repositories.mts';
import { jobsNow, jobsOn } from '../task-views.mts';
import { printable, same } from '../values.mts';
import { wake } from '../wake.mts';
import { notTaken } from '../whose.mts';

type Issue = { state: string; labels: { name: string }[] };
const view = (repo: string, n: number) => host<Issue>('issues', 'view', repo, repo, n);
// Takes those of names the issue has off, in their order, and answers them. The ready label goes first: alone it would start the work unrefined.
async function takeOff(repo: string, n: number, item: Issue, names: string[]) {
  const on = names.filter((name) => labelled(item, name));
  for (const name of on) await host('issues', 'removeLabel', repo, repo, n, name);
  return on;
}

// Runs fn while no other ready command on this machine reads or writes the issue's labels: a failed one would take off what another added.
function alone(issue: string, fn: () => Promise<void>) {
  const folder = join(stateFolder(), 'watcher');
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return withLockAsync(join(folder, `ready-${encodeURIComponent(issue.toLowerCase())}.lock`), fn, 30_000);
}

// With --refine, adds the refine label too, so the start refines the issue first. It adds only the labels the issue lacks and
// names them (--json: {"added"}), so they can be taken off again.
// Adds the ready label of the issue's repository, as the watcher reads its config, once the start checks pass: the issue open,
// without the session or needs-human label, the default trigger implement on, the repository watched and the host login able to push there, since the
// watcher starts only on a label set with write access. Else it prints each failed check and adds nothing.
// The watcher reads no ready label on an outside tracker: its open issue without those labels goes into the queue, which needs neither the
// trigger nor the access (--json: {"added": [], "queued": <issue>}).
async function ready(issue: string, refine: boolean, json: boolean) {
  const { home, n, repo } = await itemAt(issue), outside = !same(home, repo);
  if (outside && refine) throw new Error(`${issue}: --refine takes an issue of the repository's own tracker`);
  const owner = repo.split('/')[0] ?? '';
  const [file, item, permission] = await Promise.all([
    cedarloomFile(repo),
    view(home, n),
    outside ? null : host<string>('repository', 'viewerPermission', repo, repo),
  ]);
  const cfg = await repoConfigOf(repo, file);
  // An owner's listing tells whether its discovery watches the repository (watched), and names it as the host does.
  const listing = Object.keys(cfg.watch.owners).some((o) => same(o, owner)) ? (await ownerRepositories(owner)).find((l) => same(l.nameWithOwner, repo)) : undefined;
  const r: Listed = listing ?? { nameWithOwner: repo, isArchived: false, isFork: false, viewerPermission: permission || null };
  const { ready: label, refine: refineLabel, session, needsHuman } = cfg.labels;
  const failed = [
    item.state !== 'OPEN' && `${issue} is not open`,
    labelled(item, session) && `${issue} has ${session}: work on it runs`,
    labelled(item, needsHuman) && `${issue} has ${needsHuman}: it waits for you to remove the label`,
    !outside && !cfg.flow.triggers.implement.enabled && `the default trigger implement is off for ${r.nameWithOwner}: cedarloom triggers enable implement`,
    !watched(cfg, r) && `${r.nameWithOwner} is not watched: cedarloom watch add`,
    !outside && !PUSH.includes(r.viewerPermission ?? '') && `the host login's access to ${r.nameWithOwner} is ${r.viewerPermission ?? 'none'}, not write: the watcher starts only on a label set with write access`,
  ].filter((f) => typeof f === 'string');
  if (failed.length) throw new Error(`${issue}: ${outside ? 'not queued' : 'no label added'}:\n${failed.join('\n')}`);
  const mode = modeOf(cfg.watch, r.nameWithOwner);
  const waits = () => { if (mode !== 'build') console.log(`${r.nameWithOwner} is in work mode ${mode}: the issue waits until cedarloom mode ${r.nameWithOwner} build`); };
  if (outside) {
    watcher('queue', 'add', issue);
    if (json) console.log(JSON.stringify({ added: [], queued: issue }));
    else {
      console.log(`${issue}: queued for ${r.nameWithOwner}`);
      waits();
    }
    return wake(json ? console.error : console.log);
  }
  // The refine label first: the ready label alone would start the work without it.
  const added = [...(refine ? [refineLabel] : []), label].filter((name) => !labelled(item, name));
  try {
    for (const name of added) await host('issues', 'addLabel', r.nameWithOwner, r.nameWithOwner, n, name);
  } catch (e) {
    // All or none: a refine label left alone would start a refinement. Read anew, as a write whose answer was lost may have landed.
    try { await takeOff(repo, n, await view(repo, n), added.toReversed()); } catch (left) {
      throw new Error(`${(e as Error).message}\n${issue}: may keep ${added.join(', ')}, not taken off again: ${(left as Error).message}`, { cause: e });
    }
    throw e;
  }
  if (json) console.log(JSON.stringify({ added }));
  else {
    console.log(`${r.nameWithOwner}#${n}: ${added.length ? `labelled ${added.join(', ')}` : `already has ${label}`}`);
    waits();
  }
  // The label is on by now, so a failed read is no failure. On stderr, as --json has no field for it.
  const left = await notTaken(r.nameWithOwner, n).catch((e: Error) => `not read whether your watcher takes it: ${e.message}`);
  if (left !== null) console.error(`warning: ${r.nameWithOwner}#${n}: ${printable(left)}`);
  wake(json ? console.error : console.log);
}

// Takes labels ready added off again; refuses any other label, and an issue whose work the watcher or a session has begun, which goes on without them.
async function undo(issue: string, names: string[]) {
  const { home, n, repo } = await itemAt(issue);
  if (!same(home, repo)) throw new Error(`${issue}: ready queues an outside tracker's issue and adds no label: cedarloom queue remove ${issue}`);
  const [labels, item, jobs] = await Promise.all([labelsFor(repo), view(repo, n), jobsNow()]);
  const own = [labels.ready, labels.refine], other = names.find((name) => !own.some((o) => same(o, name)));
  if (other !== undefined) throw new Error(`${issue}: ${other} is neither ${own.join(' nor ')}`);
  if (labelled(item, labels.session) || jobsOn(jobs, repo, { issue: n }).length) throw new Error(`${issue}: no label removed: work on it runs, cedarloom cancel ${issue} stops it`);
  const off = await takeOff(repo, n, item, own.filter((o) => names.some((name) => same(o, name))));
  console.log(`${issue}: ${off.length ? `unlabelled ${off.join(', ')}` : `has no ${names.join(', ')}`}`);
  wake();
}

const USAGE = 'ready <owner/repo#n|KEY-n> [--refine] [--json] | ready <owner/repo#n> --undo <label>...';

export default command({
  help: { order: 140, text: `  ready <owner/repo#n|KEY-n> [--refine] [--json]
                                   add the ready label to an open issue without the session or needs-human label, in a watched
                                   repository with the default trigger implement on that you can push to, and wake the watcher; else print why and add none;
                                   --refine adds the refine label too, so the start refines the issue first; an outside tracker's
                                   issue (KEY-n) goes into the queue instead
  ready <owner/repo#n> --undo <label>...
                                   take the ready or refine label off again, unless work on the issue runs` },
  parse(args) {
    const s = scan(args, { refine: {}, json: {}, undo: { value: 'plain', multiple: true } }, USAGE, { max: 1 });
    if (s.has('undo') && (s.has('refine') || s.has('json'))) throw new Usage(USAGE);
    return { name: 'ready', issue: entryArg(s.positionals[0]), refine: s.has('refine'), json: s.has('json'), undo: s.all('undo') };
  },
  run: (c) => alone(c.issue, () => (c.undo.length ? undo(c.issue, c.undo) : ready(c.issue, c.refine, c.json))),
  action: (c) => ({ command: c.name, target: c.issue }),
});
