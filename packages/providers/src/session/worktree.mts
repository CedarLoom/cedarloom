// The worktree of a plain or terminal job: a slot with a linked worktree of the clone or, for a sandboxed job, a clone of its own; or
// one its caller made, which the job adopts.
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { credentialed, refuseOtherOrigin, sandboxOrigin } from './origin.mts';
import { mainCheckout } from './pinned-env.mts';
import { readSmall } from './salvage.mts';
import { forgetWorktree, git, inside, mergeInto, otherHolder, realOr, refusal } from './worker.mts';
import { clearRun } from './worker-files.mts';

// A sandboxed job's worktree is a clone of its own (prepareJob); every other job's is a linked worktree of the clone.
export const cloned = (job: { sandbox?: string }) => job.sandbox !== undefined && job.sandbox !== 'none';

// Removes a job's worktree after its checks: a clone of its own as a folder, a linked worktree through git with --force (salvage.mts
// decide), or git's record of one that is gone: there says whether the checks saw it, as a start can have taken its slot since.
export function dropWorktree(repo: string, worktree: string, clone: boolean, there: boolean) {
  if (there && clone) rmSync(worktree, { recursive: true, force: true });
  else if (there) git(repo, 'worktree', 'remove', '--force', worktree);
  // A clone that is gone too holds no record.
  else if (existsSync(repo)) forgetWorktree(repo, worktree);
}

// Where worktree is, by its real path, of the places a start makes one: state, the job folder id of root or root's slots, or clone,
// <clone>.worktrees; null for another. A link or a .. on the way could lead to the user's own.
export function placed(root: string, id: string, { repo, worktree }: { repo: string; worktree: string }): 'state' | 'clone' | null {
  const top = realOr(worktree);
  // A worktree that is gone has no real path, so the place counts as written too.
  const below = (place: string) => [resolve(place), realOr(place)].some((dir) => top !== dir && inside(top, dir));
  if (below(join(root, id)) || below(join(root, 'slots'))) return 'state';
  let clone = repo;
  try { clone = git(repo, 'rev-parse', '--show-toplevel'); } catch { /* gone or unusable: the path as the job names it */ }
  return below(`${clone}.worktrees`) ? 'clone' : null;
}

// The git folder of a job whose job.json names none (gitDir), or '' when it is not certain: the .git of a clone of its own, which
// foreignGit has checked, else the one linked worktree of the clone whose record names this worktree. It reads the clone's side alone,
// never the worktree's .git file, which a command in the worktree can rewrite.
export function gitFolder(job: { repo: string; worktree: string; sandbox?: string }): string {
  const { repo, worktree } = job;
  const own = join(realpathSync(worktree), '.git');
  if (cloned(job)) return own;
  if (!existsSync(repo)) return '';
  const records = join(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'worktrees');
  const found = (existsSync(records) ? readdirSync(records) : []).map((name) => join(records, name)).filter((dir) => {
    const file = readSmall(join(dir, 'gitdir'))?.trim();
    return file ? join(realOr(dirname(resolve(dir, file))), basename(file)) === own : false;
  });
  return found.length === 1 ? found[0] as string : '';
}

// Why the git of a job's own clone at worktree points elsewhere, or null: the worktree is no real folder, its .git is a link, a file or
// missing, its objects are a link, hold one or borrow another repository's, or git's top, git folder or common git folder is not the
// worktree's own.
export function foreignGit(worktree: string) {
  // A slot that is a link would send the checks, the salvage and the removal to the folder it names.
  if (!lstatSync(worktree).isDirectory()) return 'its worktree is no folder: a link or a file points elsewhere';
  const top = realpathSync(worktree);
  let folder = false;
  try { folder = lstatSync(join(worktree, '.git')).isDirectory(); } catch { /* none: git would find a repository above it */ }
  if (!folder) return 'its .git is no folder: a link, a file or its absence points git elsewhere';
  // The salvage's git add writes loose objects: a link in the object folder would send them elsewhere.
  const objects = join(worktree, '.git', 'objects');
  const link = (path: string) => { try { return lstatSync(path).isSymbolicLink(); } catch { return false; } };
  let entries: string[] = [];
  try { entries = readdirSync(objects); } catch { /* checked below */ }
  if ([objects, ...entries.map((name) => join(objects, name))].some(link)) return 'its .git/objects holds a link, which would send git\'s writes elsewhere';
  // prepareJob writes no alternates file: one, a broken link too, reads objects another repository's gc can delete.
  let alternates = false;
  try { lstatSync(join(objects, 'info', 'alternates')); alternates = true; } catch { /* none */ }
  if (alternates) return 'its .git/objects/info/alternates borrows objects from another repository, which a job clone never does: salvage or remove it by hand';
  let real = '';
  try { real = realpathSync(objects); } catch { /* none: refused below */ }
  if (dirname(real) !== join(top, '.git')) return 'its .git/objects is not its own folder';
  if (git(worktree, 'rev-parse', '--show-toplevel') !== top || git(worktree, 'rev-parse', '--absolute-git-dir') !== join(top, '.git')) return 'its git config moves its work tree or git folder elsewhere (core.worktree)';
  // A commondir file makes git read and write the objects, refs and config of the folder it names.
  if (git(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir') !== join(top, '.git')) return 'its .git/commondir sends git\'s objects, refs and config elsewhere';
  return null;
}

// The lowest free slot of parent: the folder slot(n) names that this call makes, so two starts never take one. A slot frees when its
// worktree is removed (dropWorktree), so a later job gets the same path and the compile caches keyed by it hit.
function claimSlot(parent: string, slot: (n: number) => string) {
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  for (let n = 1; ; n++) {
    try {
      mkdirSync(join(parent, slot(n)), { mode: 0o700 });
      return join(parent, slot(n));
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  }
}

// A job's agent-free part: fetches from, adds the job's detached worktree at it in the lowest free slot of the clone, slots/<clone>/<n>
// under root (the clone's folder name and a hash of its path), or with beside <repo>.worktrees/slot-<n>, beside a new job folder under
// root, with merge merges that commit in (mergeInto), adds excluded (paths in the worktree) to its info/exclude, then runs launch. With
// clone the worktree is a repository of its own, with origin's URL and a fetch of the clone's remote-tracking refs alone. It holds
// every object those refs reach, so no gc in the clone breaks it. What the worker writes, objects and refs included, stays in its own git
// folder, and the clone is never written. Otherwise it is a linked worktree, which shares the clone's git folder. launch gets the
// worktree's git folder, read before anything runs in it, for job.json's gitDir (salvage.mts Checkout). A launch that throws takes
// the worktree and the job folder with it, unless its error sets keepJob.
export function prepareJob({ repo, from, merge, beside, root, excluded, clone }: { repo: string; from: string; merge: string | undefined; beside: boolean | undefined; root: string; excluded: string[]; clone: false | { clone: true; provider: string } }, launch: (job: string, dir: string, worktree: string, gitDir: string) => void) {
  // The explicit refspec updates the remote-tracking ref whatever fetch refspec the clone has, and never takes a tag of that name.
  git(repo, 'fetch', '--quiet', 'origin', `+refs/heads/${from}:refs/remotes/origin/${from}`);

  const job = randomUUID();
  const dir = join(root, job);
  // The job's own clone takes origin's URL into its config, which its worker reads: one that carries a credential is refused, and a
  // GitHub SSH origin whose ssh -G target matches the gh host is rewritten to its HTTPS clone URL so the job token pushes.
  const rawOrigin = clone ? git(repo, 'remote', 'get-url', 'origin') : '';
  if (credentialed(rawOrigin)) throw refusal('refused start: the origin URL of the clone carries a user name or password, which the sandboxed worker would read: remove it from the URL');
  const origin = clone ? sandboxOrigin(repo, rawOrigin, clone.provider) : rawOrigin;
  if (clone) refuseOtherOrigin(origin, clone.provider);
  // The checkout's top folder as git resolves it, never a subfolder --repo may name.
  const top = git(repo, 'rev-parse', '--show-toplevel');
  // The job folder first, private, before git makes anything in it; then the slot, which git takes as the empty folder it is.
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let worktree: string;
  try {
    worktree = beside ? claimSlot(`${top}.worktrees`, (n) => `slot-${n}`) : claimSlot(join(root, 'slots', `${basename(top)}-${createHash('sha256').update(top).digest('hex').slice(0, 12)}`), String);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e;
  }
  try {
    if (!clone) git(repo, 'worktree', 'add', '--quiet', '--detach', worktree, `refs/remotes/origin/${from}`);
    if (clone) {
      const head = git(repo, 'rev-parse', '--verify', `refs/remotes/origin/${from}^{commit}`);
      git(repo, 'init', '--quiet', worktree);
      git(worktree, 'remote', 'add', 'origin', origin);
      // Only the clone's remote-tracking refs and the objects they reach, from its top, as git fetch takes no subfolder of a checkout.
      // No local branch, tag or alternates file of the clone comes along.
      git(worktree, 'fetch', '--quiet', '--no-tags', top, '+refs/remotes/origin/*:refs/remotes/origin/*');
      git(worktree, 'update-ref', `refs/remotes/origin/${from}`, head);
      // The clone's own origin/HEAD where the job has its ref, else the base, which salvage needs.
      let originHead = `refs/remotes/origin/${from}`;
      try {
        const own = git(repo, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD');
        if (own.startsWith('refs/remotes/origin/')) {
          git(worktree, 'rev-parse', '--verify', '--quiet', `${own}^{commit}`);
          originHead = own;
        }
      } catch { /* no origin/HEAD in the clone, or none the job has: the base */ }
      git(worktree, 'symbolic-ref', 'refs/remotes/origin/HEAD', originHead);
      git(worktree, 'checkout', '--quiet', '--detach', head);
    }
    const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir');
    if (merge !== undefined) mergeInto(worktree, merge);
    excludeIn(worktree, excluded);
    launch(job, dir, worktree, gitDir);
  } catch (e) {
    // A launch whose provider may still run the worker throws with keepJob set: its job.json stays, for stop and cleanup.
    if ((e as { keepJob?: unknown }).keepJob) throw e;
    // No job.json means no later call can reach this job: undo it here. Nothing ran in the worktree yet, and the slot may be an empty
    // folder git never took: it goes as a folder, and git forgets a linked worktree it added.
    try {
      rmSync(worktree, { recursive: true, force: true });
      if (!clone) forgetWorktree(repo, worktree);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    throw e;
  }
  return { job, worktree };
}

// Keeps the provider's files (excluded, paths in the worktree) out of the worker's commits through the worktree's info/exclude, which a
// linked worktree shares with every worktree of the repository.
export function excludeIn(worktree: string, excluded: string[]) {
  const exclude = resolve(worktree, git(worktree, 'rev-parse', '--git-path', 'info/exclude'));
  let text = '';
  try {
    text = readFileSync(exclude, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const lines = text.split(/\r?\n/);
  const missing = excluded.map((path) => `/${path}`).filter((line) => !lines.includes(line));
  if (!missing.length) return;
  mkdirSync(dirname(exclude), { recursive: true });
  // No link in its place is followed: the worker shares this git directory.
  const fd = openSync(exclude, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0));
  try {
    appendFileSync(fd, `${text && !text.endsWith('\n') ? '\n' : ''}${missing.map((line) => `${line}\n`).join('')}`);
  } finally {
    closeSync(fd);
  }
}

// A job in worktree, a worktree its caller made (start --worktree), which the job never removes: no fetch, no slot and no git work but
// the exclude lines and, under a sandbox, the origin URL. worktree must be the top folder of a git worktree, no link, outside the
// session providers' own folders (every built-in provider's job folders and slots, and the slots beside the clone, whose git folders a
// sandboxed worker may have written), and no other job of the provider may hold it, ended or not, until its cleanup. With clone (a sandbox) it must be a repository of its own (foreignGit) that is not repo's clone and has no
// linked worktree, as the sandboxed worker writes its git folder, hooks and config included, and git outside the sandbox must never
// read them; its origin URL carries no credential, and a GitHub SSH origin becomes its HTTPS URL as prepareJob gives a job clone, back
// as it was when the launch fails. Otherwise it may be a linked worktree of repo's clone too. A repository of its own has repo's origin,
// which the tokens and the result's pull request are for. The brief and result an earlier job left go (clearRun). A launch that throws
// takes the job folder alone.
export function adoptJob({ repo, worktree, root, excluded, clone }: { repo: string; worktree: string; root: string; excluded: string[]; clone: false | { clone: true; provider: string } }, launch: (job: string, dir: string, worktree: string, gitDir: string) => void) {
  let top = '';
  try { if (lstatSync(worktree).isDirectory()) top = realpathSync(git(worktree, 'rev-parse', '--show-toplevel')); } catch { /* refused below */ }
  if (top !== realOr(worktree)) throw new Error(`--worktree ${worktree} is no top folder of a git worktree`);
  // The session providers' folders hold every built-in provider's job folders and slots.
  if ([dirname(root), `${mainCheckout(repo)}.worktrees`].some((own) => inside(top, realOr(own)))) throw new Error(`--worktree ${worktree} lies in the session providers' own folders`);
  const foreign = foreignGit(worktree);
  const common = (path: string) => git(path, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  if (clone && foreign) throw new Error(`--worktree ${worktree}: a sandboxed worker needs a repository of its own, and ${foreign}`);
  if (clone) {
    let linked: string[] = [];
    try { linked = readdirSync(join(top, '.git', 'worktrees')); } catch { /* none */ }
    if (common(worktree) === common(repo) || linked.length) throw new Error(`--worktree ${worktree}: a sandboxed worker needs a repository of its own, and this one is ${linked.length ? 'shared by linked worktrees' : `${repo}'s clone`}, whose git folder git outside the sandbox reads`);
  }
  if (!clone && foreign && common(worktree) !== common(repo)) throw new Error(`--worktree ${worktree} is no worktree of ${repo} and no repository of its own`);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  // A job that ended still reads its result there until its cleanup.
  const holder = otherHolder(root, '', top);
  if (holder) throw new Error(`--worktree ${worktree}: job ${holder} holds it; clean it up first`);
  const raw = git(worktree, 'remote', 'get-url', 'origin');
  const https = (url: string) => (clone ? sandboxOrigin(repo, url, clone.provider) : url);
  const origin = https(raw);
  if (!foreign && origin !== https(git(repo, 'remote', 'get-url', 'origin'))) throw new Error(`--worktree ${worktree}: its origin is not ${repo}'s`);
  if (clone && credentialed(raw)) throw refusal('refused start: the origin URL of the worktree carries a user name or password, which the sandboxed worker would read: remove it from the URL');
  if (clone) refuseOtherOrigin(origin, clone.provider);
  if (origin !== raw) git(worktree, 'remote', 'set-url', 'origin', origin);
  const job = randomUUID();
  const dir = join(root, job);
  try {
    const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir');
    excludeIn(worktree, excluded);
    clearRun(worktree);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    launch(job, dir, worktree, gitDir);
  } catch (e) {
    if (!(e as { keepJob?: unknown }).keepJob) {
      rmSync(dir, { recursive: true, force: true });
      if (origin !== raw) git(worktree, 'remote', 'set-url', 'origin', raw);
    }
    throw e;
  }
  return { job, worktree };
}
