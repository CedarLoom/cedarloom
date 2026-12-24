// cedarloom ready: adds the ready label once the start checks pass.
import { modeOf } from '@cedarloom/shared/order';
import { exactly, issueArg } from '../arguments.mts';
import { command } from '../command.mts';
import { host, repoConfigOf } from '../plugin.mts';
import { labelled } from '../pulls.mts';
import { cedarloomFile, type Listed, ownerRepositories, PUSH, watched } from '../repositories.mts';
import { same } from '../values.mts';
import { wake } from '../wake.mts';

// Adds the ready label of the issue's repository, as the watcher reads its config, once the start checks pass: the issue open,
// without the session or needs-human label, the default trigger implement on, the repository watched and the host login able to push there, since the
// watcher starts only on a label set with write access. Else it prints each failed check and adds nothing.
async function ready(issue: string) {
  const [repo = '', n = ''] = issue.split('#');
  const owner = repo.split('/')[0] ?? '';
  const [file, item, permission] = await Promise.all([
    cedarloomFile(repo),
    host<{ state: string; labels: { name: string }[] }>('issues', 'view', repo, repo, Number(n)),
    host<string>('repository', 'viewerPermission', repo, repo),
  ]);
  const cfg = await repoConfigOf(repo, file);
  // An owner's listing tells whether its discovery watches the repository (watched), and names it as the host does.
  const listing = Object.keys(cfg.watch.owners).some((o) => same(o, owner)) ? (await ownerRepositories(owner)).find((l) => same(l.nameWithOwner, repo)) : undefined;
  const r: Listed = listing ?? { nameWithOwner: repo, isArchived: false, isFork: false, viewerPermission: permission || null };
  const { ready: label, session, needsHuman } = cfg.labels;
  const failed = [
    item.state !== 'OPEN' && `${issue} is not open`,
    labelled(item, session) && `${issue} has ${session}: work on it runs`,
    labelled(item, needsHuman) && `${issue} has ${needsHuman}: it waits for you to remove the label`,
    !cfg.flow.triggers.implement.enabled && `the default trigger implement is off for ${r.nameWithOwner}: cedarloom triggers enable implement`,
    !watched(cfg, r) && `${r.nameWithOwner} is not watched: cedarloom watch add`,
    !PUSH.includes(r.viewerPermission ?? '') && `the host login's access to ${r.nameWithOwner} is ${r.viewerPermission ?? 'none'}, not write: the watcher starts only on a label set with write access`,
  ].filter((f) => typeof f === 'string');
  if (failed.length) throw new Error(`${issue}: no label added:\n${failed.join('\n')}`);
  await host('issues', 'addLabel', r.nameWithOwner, r.nameWithOwner, Number(n), label);
  console.log(`${r.nameWithOwner}#${n}: labelled ${label}`);
  const mode = modeOf(cfg.watch, r.nameWithOwner);
  if (mode !== 'build') console.log(`${r.nameWithOwner} is in work mode ${mode}: the issue waits until cedarloom mode ${r.nameWithOwner} build`);
  wake();
}

export default command({
  help: { order: 140, text: `  ready <owner/repo#n>             add the ready label to an open issue without the session or needs-human label, in a watched
                                   repository with the default trigger implement on that you can push to, and wake the watcher; else print why and add none` },
  parse(args) { exactly(args, 1, 'ready'); return { name: 'ready', issue: issueArg(args[0]) }; },
  run: (c) => ready(c.issue),
  action: (c) => ({ command: c.name, target: c.issue }),
});
