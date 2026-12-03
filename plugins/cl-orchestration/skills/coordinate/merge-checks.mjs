// Usage: node merge-checks.mjs <project path> <owner/repo> <scratch path> <default branch> <reviewed head> <head> <risk class>. Decides steps 1 to 3 of Merge (merge.md) for one pull request head in its scratch clone and prints { next, ownerReasons, afterOwner, allowed, requiredChecks, reviewer, ownerOnly, unsafePaths, sensitive, risky, risk, pin, upToDate, shared } as JSON, exit 0. ownerReasons lists why next is owner, each of owner-only, class (the risk class above merge.autoMergeMax) and unsafe-path, else it is empty; afterOwner is the next step once the owner's Orca yes lifts owner-only and class (merge.mjs): re-review, ready, merge, update, or owner while unsafe-path holds, never trial; null unless next is owner. requiredChecks is the policy's merge.requiredChecks, which merge.mjs requires green on the head, and with none listed the head is ready, not merged: CI is the landing gate; reviewer is the policy's review.reviewer, the login whose approval of the reviewed head merge.mjs requires, or null.
// Exit 2 with one line on stderr is no verdict (a refused policy, an origin that names another repository than <owner/repo>, a failed git command, a bad argument, a scratch path that is no clone of its own, a head with several merge bases): nothing merges. It runs no fetch of the default branch, so fetch in the clone first: a clone whose default branch differs from the remote's gets no verdict. It changes no working file and no ref but the policy reader's refs/cedarloom/policy in the clone.
import { realpathSync } from 'node:fs';
import { errorLine, escaped, isMain, json, read, sh } from './policy.mjs';

// A path entry covers the file or folder it names and everything below it.
const under = (file, entry) => { const folder = entry.replace(/\/$/, ''); return file === folder || file.startsWith(`${folder}/`); };
// One fold for the path tests: a checkout on macOS or Windows opens .Claude, a long s (U+017F) in place of an s and a decomposed accent as the files the entries name.
const fold = (path) => path.normalize('NFKC').toUpperCase().toLowerCase();
// A file that can define a container by its name alone, in any folder (Container files in trial-merge.md): a container's own commands run on the host.
const CONTAINER = /^(\.env.*|.*(dockerfile|containerfile).*|.*compose.*\.ya?ml)$/;
// lefthook's config and its -local overlay in every format it reads: the hooks it installs run these commands on the host.
const LEFTHOOK = /^\.?lefthook(-local)?\.(ya?ml|toml|jsonc?)$/;
// codeowners.txt copies CONTAINER and LEFTHOOK as GitHub code owner patterns: change it with them.
const named = (paths, names, byName = false) => {
  const entries = paths.map(fold), segments = names.map(fold);
  return (file) => {
    const path = fold(file), parts = path.split('/');
    return entries.some((entry) => under(path, entry)) || parts.some((segment) => segments.includes(segment)) || (byName && [CONTAINER, LEFTHOOK].some((re) => re.test(parts.at(-1))));
  };
};

// The files that are the owner's: under a merge.ownerOnlyPaths entry, with a merge.ownerOnlyNames entry as a path segment, or named like a container file or a lefthook config.
export const ownerOnly = (policy, files) => files.filter(named(policy.merge.ownerOnlyPaths, policy.merge.ownerOnlyNames, true));
export const sensitive = (policy, files) => files.filter(named([...policy.review.sensitivePaths, ...policy.riskyPaths, ...policy.merge.ownerOnlyPaths], policy.merge.ownerOnlyNames, true));
export const risky = (policy, files) => files.filter(named(policy.riskyPaths, []));
const RISKS = ['routine', 'elevated', 'critical'];
// A file under riskyPaths makes the class at least elevated (risk.md of the workflow skill), whatever class the coordinator gave.
export const riskClass = (stated, riskyFiles) => (riskyFiles.length && stated === 'routine' ? 'elevated' : stated);
// The files of the pull request that the default branch changed too.
export const both = (files, theirs) => { const changed = new Set(theirs.map(fold)); return files.filter((file) => changed.has(fold(file))); };
// Paths nobody types into a command: a single quote ends the quotes a path stands in, and a control character or a line break starts another line.
export const unsafe = (files) => files.filter((file) => /['\p{Cc}\p{Zl}\p{Zp}]/u.test(file));
// Docs are Markdown, MDX and raster pictures (an .svg can carry a script); a file that steers an agent, a hook or a workflow is none, by its name or a folder above it.
const DOCS = /\.(md|mdx|png|jpe?g|gif|webp)$/;
const STEERING = ['.github', '.claude', 'skills', 'agents', 'rules', 'hooks', 'agents.md', 'claude.md', 'skill.md'];
export const docsOnly = (files) => files.length > 0 && files.map(fold).every((file) => DOCS.test(file) && !file.split('/').some((segment) => STEERING.includes(segment)));

// 'reviewed', 'clean-merges', 'docs-only' or 'fail'. lines: what `git rev-list --first-parent --reverse --parents <reviewed>..<head>` printed, each split into [commit, ...parents]. facts: { base, docs, ancestor(a, b), cleanTree(first, second), tree(commit) }, base naming the default branch's tip, docs true for a routine pull request whose files are all docs, and cleanTree giving null for a conflict.
export function pin(reviewed, head, lines, facts) {
  const pinned = merges(reviewed, head, lines, facts);
  // A routine docs-only pull request had its one review pass: what follows lands on green checks (Review loop in review.md).
  return pinned === 'fail' && facts.docs && facts.ancestor(reviewed, head) ? 'docs-only' : pinned;
}

function merges(reviewed, head, lines, facts) {
  if (head === reviewed) return 'reviewed';
  // A branch pushed back to an older commit is no descendant of the reviewed head.
  if (!facts.ancestor(reviewed, head) || !lines.length) return 'fail';
  let accepted = reviewed;
  for (const [commit, ...parents] of lines) {
    const [first, second] = parents;
    if (parents.length !== 2 || first !== accepted || !facts.ancestor(second, facts.base)) return 'fail';
    // A worker's own conflict resolution has the right parents and another tree: only the tree shows that the merge added no line.
    const tree = facts.cleanTree(first, second);
    if (!tree || tree !== facts.tree(commit)) return 'fail';
    accepted = commit;
  }
  return accepted === head ? 'clean-merges' : 'fail';
}

// Why the head is the owner's: 'owner-only' (an owner-only file), 'class' (a class above autoMergeMax, and critical always) and 'unsafe-path'.
export function ownerReasons({ ownerOnlyFiles, unsafePaths = [], risk, autoMergeMax }) {
  // Named cases, so a missing or unknown class or limit leaves the head for the owner.
  const below = risk === 'routine' || (risk === 'elevated' && autoMergeMax === 'elevated');
  return [...(ownerOnlyFiles.length ? ['owner-only'] : []), ...(below ? [] : ['class']), ...(unsafePaths.length ? ['unsafe-path'] : [])];
}

// What happens to the head, the first that applies: 'owner' (left for the owner: ownerReasons), 're-review', 'ready' (no merge.allowed, or no merge.requiredChecks: left ready for the owner), 'merge', 'update' (the default branch is merged in first) or 'trial' (a trial merge decides).
export function next(facts) {
  const { pin: pinned, allowed, upToDate, mode, shared = [], additive = [] } = facts;
  if (ownerReasons(facts).length) return 'owner';
  if (!['reviewed', 'clean-merges', 'docs-only'].includes(pinned)) return 're-review';
  if (allowed !== true) return 'ready';
  if (upToDate) return 'merge';
  // Not folded: an additive entry widens what merges without an update, so a file that differs from it in case or form takes the update.
  return mode !== 'disjoint' || shared.some((file) => !additive.some((entry) => under(file, entry))) ? 'update' : 'trial';
}

const BRANCH = /^(?!-)(?!.*\.\.)(?!HEAD$)[A-Za-z0-9._/-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;

function verdict(project, repo, scratch, branch, reviewed, head, stated) {
  if (!RISKS.includes(stated)) throw new Error(`the risk class must be one of ${RISKS.join(', ')}`);
  if (!BRANCH.test(branch)) throw new Error('the default branch is no plain name: letters, digits, . _ / and -, no - at the start, no .., not HEAD');
  if (!COMMIT.test(reviewed) || !COMMIT.test(head)) throw new Error('the reviewed head and the head must be full commit ids, 40 hex characters each');
  // Every git call runs in the clone: the project's checkout shares its git directory with the workers. The clone is blobless and no worker writes it, so a merge-tree may fetch the files it compares from origin.
  const git = (...args) => sh(scratch, 'git', args, undefined, { GIT_NO_LAZY_FETCH: '0' });
  // In a folder without a repository of its own, a clone that failed, git answers from the repository above it.
  if (git('rev-parse', '--git-dir').trim() !== '.git') throw new Error('the scratch path is not the top folder of a clone of its own');
  // The project's checkout passes that test too, and so does a folder whose repository the project path lies in.
  const store = (dir) => realpathSync(sh(dir, 'git', ['rev-parse', '--path-format=absolute', '--git-common-dir']).trim());
  if (store(scratch) === store(project)) throw new Error('the scratch path and the project path are one repository: the clone must be a repository of its own');
  // A second worktree shares the clone's refs and settings with whoever works there.
  if (git('worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')).length !== 1) throw new Error('the scratch clone has more than one worktree');
  // The policy too is read in the clone: a url.*.insteadOf in the project's shared config would send the reader to another repository, and a global one to another repository on gh's host, which the expected owner/repo refuses.
  const { policy, errors } = read(scratch, sh, process.env, repo);
  if (!policy) throw new Error(errors.map(errorLine).join('; '));
  const base = `refs/remotes/origin/${branch}`;
  // A verdict on old refs could say merge: the clone's default branch must be the remote's now.
  const remote = git('ls-remote', 'origin', `refs/heads/${branch}`).split('\n').find((line) => line.endsWith(`\trefs/heads/${branch}`))?.split('\t')[0];
  if (remote !== git('rev-parse', '--verify', base).trim()) throw new Error('the clone does not hold the default branch as the remote has it: fetch first');
  // merge-base and merge-tree say no with exit 1; any other failure is no answer.
  const passes = (...args) => { try { return git(...args); } catch (e) { if (e.status === 1) return null; throw e; } };
  // With several merge bases the three-dot diff starts at one of them and hides what the head takes back from the others: main = merge(m, a) and a head with the parents m and a and m's tree lists none of a's files.
  const bases = (passes('merge-base', '--all', base, head) ?? '').split('\n').filter(Boolean).length;
  if (bases !== 1) throw new Error(`the head has ${bases ? 'several merge bases' : 'no merge base'} with the default branch and is the owner's to judge`);
  // --no-renames: a moved file counts at its old and at its new path. -z: git prints every path as it is, so no path reaches the tests in a quoted form.
  const changed = (range) => git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', '-z', range).split('\0').filter(Boolean);
  const files = changed(`${base}...${head}`);
  const riskyFiles = risky(policy, files), risk = riskClass(stated, riskyFiles);
  const facts = {
    base,
    docs: risk === 'routine' && docsOnly(files),
    ancestor: (a, b) => passes('merge-base', '--is-ancestor', a, b) !== null,
    cleanTree: (first, second) => passes('merge-tree', '--write-tree', first, second)?.split('\n')[0] ?? null,
    tree: (commit) => git('rev-parse', `${commit}^{tree}`).trim(),
  };
  const lines = head === reviewed ? [] : git('rev-list', '--first-parent', '--reverse', '--parents', `${reviewed}..${head}`).split('\n').filter(Boolean).map((line) => line.split(' '));
  const pinned = pin(reviewed, head, lines, facts);
  const upToDate = facts.ancestor(base, head);
  const shared = both(files, policy.merge.mode === 'disjoint' ? changed(`${head}...${base}`) : []);
  const owners = ownerOnly(policy, files), unsafePaths = unsafe(files), { allowed, autoMergeMax, requiredChecks } = policy.merge;
  const judged = { ownerOnlyFiles: owners, unsafePaths, risk, autoMergeMax, pin: pinned, allowed: allowed && requiredChecks.length > 0, upToDate, mode: policy.merge.mode, shared, additive: policy.merge.additivePaths };
  const step = next(judged);
  // In strict mode, so an owner verdict never reaches a trial merge (Container files in trial-merge.md).
  const afterOwner = step === 'owner' ? next({ ...judged, ownerOnlyFiles: [], risk: 'routine', mode: 'strict' }) : null;
  return { next: step, ownerReasons: ownerReasons(judged), afterOwner, allowed, requiredChecks, reviewer: policy.review.reviewer, ownerOnly: owners, unsafePaths, sensitive: sensitive(policy, files), risky: riskyFiles, risk, pin: pinned, upToDate, shared };
}

if (isMain(import.meta.url)) {
  try {
    if (process.argv.length !== 9) throw new Error('usage: node merge-checks.mjs <project path> <owner/repo> <scratch path> <default branch> <reviewed head> <head> <risk class>');
    console.log(json(verdict(...process.argv.slice(2))));
  } catch (e) {
    console.error(escaped(e.message.split('\n')[0]));
    process.exitCode = 2;
  }
}
