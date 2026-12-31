// Holds the start of a worker in a branch that changed files an agent takes hooks or servers from (WorkerProvider hookFiles) since it left
// the default branch: the owner is asked once per state of those files, and their label hooksOk lets it go on
// (docs/watcher/start-order.md#changed-hook-files).
import { createHash } from 'node:crypto';
import { lstatSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { agent as providerOf } from '@cedarloom/hosts/agent/contract';
import { type Agent, AGENTS, HOSTS } from '@cedarloom/hosts/registry';
import { escaped } from '@cedarloom/shared/child';
import { fold } from '@cedarloom/shared/fold';
import { hookFreeGit } from '@cedarloom/shared/git';
import { writers } from '@cedarloom/shared/precheck';
import { sameRepo } from '@cedarloom/shared/repository';
import { agentPost } from '@cedarloom/shared/thread';
import { comment, committedConfig, defaultBranch, DIR, dropLabel, edited, HOUR, type Item, key, labelsOf, log, note, ownedFor, ownerLabel, ownerLift, type Poll, readJson, repositoryOf, sameLabel, trackerOf, writeJson } from '../common.mts';
import { issueTrust } from '../issue-trust.mts';
import { fenced } from '../merge/comments.mts';
import { ranAt } from '../records/ran.mts';

// hook-files.json: what the owner was asked, by the item asked on and the branch or worktree, for 90 days. files: a hash of the changed files;
// at: when it was asked (ISO); lifts: needsHuman was set for it alone; ok: the owner's label counts for these files.
const ASKS = join(DIR, 'hook-files.json');
type Ask = { repo: string; files: string; at: string; lifts: boolean; ok?: true };
const save = (change: (all: Record<string, Ask>) => void) => edited(ASKS, () => {
  const all = readJson<Record<string, Ask>>(ASKS, {}), since = new Date(Date.now() - 90 * 24 * HOUR).toISOString();
  change(all);
  writeJson(ASKS, Object.fromEntries(Object.entries(all).filter(([, ask]) => ask.at >= since)));
});
export const REASON = 'its branch changed hook files';
// The agents whose starts it holds, each for the files of all of them: the next worker of a task may run on another one.
const HELD = AGENTS.filter((name) => providerOf(name).hookFiles), isHookFile = (path: string) => HELD.some((name) => providerOf(name).hookFiles?.test(fold(path)));

// A path of a worktree as git ls-tree gives a commit's: mode, type and object; '' where nothing is there.
function onDisk(git: (...args: string[]) => string, tree: string, path: string): string {
  const file = join(tree, path), stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return '';
  if (!stat.isFile()) return stat.isSymbolicLink() ? `link ${readlinkSync(file)}` : 'folder';
  return `${stat.mode & 0o111 ? '100755' : '100644'} blob ${git('hash-object', '--no-filters', '--', path).trim()}`;
}
// The hook files that the branch on origin, or the worktree tree with its uncommitted files, holds otherwise than both the tip of the
// default branch and the commit it left it at, each with its object, and that branch's name. A removed one runs nothing and is left out.
// Null where neither holds a file or folder of such a name, which asks no host, or the repository has no default branch.
function changedFiles({ repo, clone, branch, tree }: Omit<Start, 'agent' | 'place'>): { base: string; changed: [string, string][] } | null {
  const main = hookFreeGit(clone), ref = (name: string) => `refs/remotes/origin/${name}`;
  const fetch = (name: string) => main('fetch', '--quiet', 'origin', `+refs/heads/${name}:${ref(name)}`);
  const named = (paths: string) => paths.split('\0').map((path) => path.replace(/\/$/, '')).filter(isHookFile);
  const heads: { git: typeof main; head: string; loose: string[] }[] = [];
  if (branch !== undefined) {
    fetch(branch);
    heads.push({ git: main, head: ref(branch), loose: [] });
  }
  if (tree !== undefined) {
    const git = hookFreeGit(tree);
    // Not the ignored ones: a session provider keeps the settings of its worker as one.
    heads.push({ git, head: 'HEAD', loose: named(git('ls-files', '-z', '-m', '-o', '--exclude-standard')) });
  }
  const holding = heads.filter(({ git, head, loose }) => loose.length || named(git('ls-tree', '-z', '--name-only', '--full-tree', head)).length);
  const base = holding.length ? defaultBranch(repositoryOf(repo).defaultBranch(repo, [])) : null;
  if (base === null) return null;
  fetch(base);
  const tip = main('rev-parse', '--verify', `${ref(base)}^{commit}`).trim(), found = new Map<string, string>();
  for (const { git, head, loose } of holding) {
    // A worktree that is a repository of its own has the default branch only as it was when it was made.
    try { git('cat-file', '-e', `${tip}^{commit}`); } catch { git('fetch', '--quiet', '--no-tags', main('rev-parse', '--show-toplevel').trim(), ref(base)); }
    const at = (commit: string, path: string) => git('ls-tree', '-z', '--full-tree', commit, '--', path).split('\t')[0] ?? '';
    const fork = git('merge-base', tip, head).trim();
    const now = new Map(named(git('diff-tree', '-r', '-z', '--name-only', '--no-renames', fork, head)).map((path) => [path, at(head, path)]));
    for (const path of loose) now.set(path, onDisk(git, tree!, path));
    for (const [path, id] of now) if (id !== '' && id !== at(fork, path) && id !== at(tip, path)) found.set(path, id);
  }
  return { base, changed: [...found].sort(([a], [b]) => (a < b ? -1 : 1)) };
}

// Where the owner is asked: issue or pull request n of home, a repository or an outside tracker.
type Place = { home: string; n: number; on: Item };
// The last addition of label name to the item, null where the item does not have it.
function lastAdded({ home, n, on }: Place, name: string): { at: string; by: string | null; changed?: boolean } | null {
  if (on === 'pull request') {
    const last = repositoryOf(home).pullRequestLabelEvents(home, n, true).findLast((e) => sameLabel(e.label, name));
    return last?.event === 'labeled' ? last : null;
  }
  const item = trackerOf(home).labelled([{ repo: home, number: n }])[0];
  const added = item?.labels.some((l) => sameLabel(l, name)) ? item.added.findLast((e) => sameLabel(e.label, name)) : undefined;
  return added ? { at: added.at, by: added.actor, changed: Date.parse(added.labelUpdatedAt) > Date.parse(added.at) } : null;
}
// Whether the owner's label name lets the start go on since ask: its last addition came after it, from an account with write access or in
// trustedAuthors, while no job of the task ran, which one that waits does not, and the label was not changed (renamed, say) after it.
function allowed(poll: Poll, repo: string, place: Place, name: string, ask: Ask): boolean {
  const added = lastAdded(place, name), { home, n, on } = place;
  if (!added || !(Date.parse(added.at) > Date.parse(ask.at))) return false;
  const trust = issueTrust({ repo, home, cfg: committedConfig(poll, repo), appBot: poll.appBot, writes: writers((login) => repositoryOf(repo).permission(repo, login)) });
  const why = added.changed ? 'the label was changed after its addition, as a rename to it would'
    : !trust.account(added.by) ? `added by ${added.by ?? 'no actor'}, who has no write access`
    : ranAt(home, n, on, poll.jobs.filter((j) => !j.asked && !j.limited))(added.at) ? 'added while a job of its task ran, as a worker could have' : null;
  if (why) note(poll, `${key(home, n)} ${name}`, `ignored: ${why}`, 'warn');
  return why === null;
}

// The start of a worker on agent, or on any where none is given, in branch, as origin has it, in a worktree that is already there (tree), or
// both. place: null for a run of no issue or pull request.
type Start = { repo: string; clone: string; agent?: Agent; branch?: string; tree?: string; place: Place | null };
// Why the start waits for the owner, or null where it goes on. The first call for a state of the files comments them on place and sets
// needsHuman; later ones only read whether the label is on. Once nothing holds the start any more, that needsHuman goes.
export function heldByHooks(poll: Poll, start: Start): string | null {
  const { repo, place } = start;
  if (start.agent && !HELD.includes(start.agent)) return null;
  const { base, changed } = changedFiles(start) ?? { base: '', changed: [] }, files = createHash('sha256').update(JSON.stringify(changed)).digest('hex');
  const line = `waits for you: ${REASON}: ${changed.map(([path]) => escaped(path)).join(', ')}`;
  if (!place) {
    // No item takes a comment or the label: the note is the owner's step, until nothing holds the start.
    const run = `${repo} hook files of ${start.branch ?? start.tree}`, merge = `${line}; merge them into ${base} first`;
    if (changed.length) note(poll, run, merge, 'warn', 'owner');
    else if (poll.seen.has(run)) note(poll, run, 'hold no start any more');
    return changed.length ? merge : null;
  }
  const { home, n, on } = place, { hooksOk, needsHuman } = labelsOf(home), at = `${on} ${key(home, n)} ${start.branch ?? start.tree}`;
  const asks = readJson<Record<string, Ask>>(ASKS, {}), ask = asks[at];
  const known = Object.values(asks).some((a) => a.ok && a.files === files && sameRepo(a.repo, repo));
  if (!changed.length || known || (ask?.files === files && allowed(poll, repo, place, hooksOk, ask))) {
    if (!ask || ask.ok) return null;
    if (ask.lifts && (on === 'issue' || ownedFor(home, n) === REASON)) ownerLift(home, n, on);
    save((all) => { if (changed.length) all[at] = { ...ask, files, ok: true }; else delete all[at]; });
    log(`${key(home, n)}: ${changed.length ? `its workers start with the hook files as ${hooksOk} found them` : 'its branch changes no hook file any more'}`);
    return null;
  }
  if (ask?.files === files) return line;
  // A label set for other files counts no more.
  dropLabel(home, n, on, hooksOk);
  const lifts = ask?.lifts === true || lastAdded(place, needsHuman) === null, asked = new Date().toISOString();
  const text = `CedarLoom starts no ${HELD.map((name) => HOSTS[name].name).join(' or ')} worker on this ${on} for now: since its branch left \`${base}\`, it changed files that run hooks or start servers on the machine of the worker.\n\n${fenced(changed.map(([path]) => escaped(path)).join('\n'))}\n\nRead them, then add the label \`${hooksOk}\` while no worker of this task runs, and CedarLoom goes on. The label is yours: agents may not set it. It counts for these files as they are now, and a later change of them asks again. Files that \`${base}\` holds too need no label.`;
  if (on === 'issue') trackerOf(home).comment(home, n, agentPost(text)); else comment(home, n, text);
  // One it already has keeps its own reason, and stays when the files hold no start any more.
  if (lifts) ownerLabel(home, n, on, REASON);
  save((all) => { all[at] = { repo, files, at: asked, lifts }; });
  return line;
}
