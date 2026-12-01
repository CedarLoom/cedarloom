// Usage, the paths absolute, each flag once unless it says "repeated":
//   node commit-push.mjs sync --project <path> --worktree <path> --branch <name> [--merge]
//   node commit-push.mjs commit --project <path> --worktree <path> --repo <owner/name> --branch <name> --default-branch <name> --message <file> --file <path> (repeated) --owned <path> (repeated) [--merged <sha>] [--title <text> --body <file> | --dry-run]
//   node commit-push.mjs supervised --project <path> --worktree <path> --repo <owner/name> --branch <name> --default-branch <name> --commit <sha> --owned <path> (repeated) [--title <text> --body <file>]
//   node commit-push.mjs owned --clone <path> --branch <name> --default-branch <name> --owned <path> (repeated) [--origin]
//   node commit-push.mjs remove --project <path> --worktree <path> [--force]
// Commit and push of commit-and-push.md for a worker's worktree. sync is steps 4 and 5: it merges origin's branch (with --merge, origin's default branch, without a commit) into the worktree and prints { merged, conflicts }. commit is steps 1 to 3 for an automatic worker: it checks the base and the staged files, commits from the message file, checks that commit, pushes it (--dry-run: git push --dry-run), opens the draft pull request when --title and --body are given (the first round) and prints { commit, pullRequest }; --merged names the sha sync merged, for a merge round. supervised checks a supervised worker's reported commit and every file it publishes, then pushes and opens the pull request the same way.
// owned checks that every file a branch of a clone publishes, against origin's default branch, is owned and outside .github/, and prints { commit, files }: the local branch, or with --origin origin's. remove removes an automatic worker's worktree of the project, after the same reads as the other modes, and prints { removed }.
// commit and supervised run their fetches and the push against origin's URL, checked to name --repo on gh's host over https or ssh, never against the name origin.
// Every refusal, and every failed command, prints one line naming its step and exits 1; nothing is pushed before every check passed.
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { devNull } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { gitProgram } from '../../hooks/git-program.mjs';
import { REPO } from './approval.mjs';
import { escaped, hostOf, isMain, json, OWN, plainSsh, redacted, redirecting, repoOf, settings, sh, sshHostName } from './policy.mjs';
import { linkedWorktree } from './worker-settings.mjs';

const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\.)(?!.*\.lock$)(?!HEAD$)[A-Za-z0-9._/-]+$/;
const COMMIT = /^[0-9a-f]{40}$/;

// A check that fails names the step of commit-and-push.md it belongs to.
class Refused extends Error {
  constructor(step, message) {
    // Escaped here, so a path with a line break still ends as one line.
    super(escaped(message));
    this.step = step;
  }
}
const refuse = (step, message) => { throw new Refused(step, message); };
// A command that fails is a refusal of the step that ran it, with git's own reason: a push or fetch prints its remote's URL before it.
const failure = (e) => {
  const lines = (e.stderr?.toString().trim() || e.message).split('\n');
  // origin's own error (remote: error: cannot lock ref ...) comes before its ! [remote rejected] summary.
  return (lines.find((line) => /^\s*(!|(remote: )?(error|fatal):)/.test(line)) ?? lines[0]).trim();
};
const during = (step, fn) => { try { return fn(); } catch (e) { if (e instanceof Refused) throw e; return refuse(step, failure(e)); } };

// Missing gives undefined; a link, a FIFO or a folder is refused, so the read neither follows nor waits. One descriptor for the check and the read: the worker can swap the path between two calls.
const plainFile = (step, path) => {
  let fd;
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); } catch (e) {
    if (e.code === 'ENOENT') return undefined;
    if (e.code === 'ELOOP') refuse(step, `${path} is not a regular file`);
    throw e;
  }
  try {
    if (!fstatSync(fd).isFile()) refuse(step, `${path} is not a regular file`);
    return readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
};

// The worktree's folder in the shared .git, after the reads of commit-and-push.md: git would otherwise load configuration, and so commands, that the worker wrote.
export function checkWorktree(project, worktree) {
  const step = 'commondir';
  during(step, () => {
    // The folder git opens, each link followed before a `..` applies: a lexical resolve could read a decoy.
    const { commonDir: common, folder } = linkedWorktree(worktree, project, (path) => plainFile(step, path) ?? refuse(step, `${path} is missing`));
    if (plainFile(step, join(folder, 'commondir'))?.replace(/\n$/, '') !== '../..') refuse(step, "the worktree's commondir does not hold ../..");
    // An empty file is accepted: it holds no configuration.
    if (plainFile(step, join(folder, 'config.worktree'))) refuse(step, "the worktree's config.worktree is not empty");
    if (lstatSync(join(common, 'commondir'), { throwIfNoEntry: false })) refuse(step, 'the shared .git holds a commondir');
  });
}

// git in the worktree with no hook, no fsmonitor, no ext:: remote and no replace object: each would run or show what the worker wrote.
export const gitIn = (worktree, program = gitProgram()) => {
  if (!program) refuse('git', 'git is in no absolute folder of PATH');
  return (...args) => sh(worktree, program, ['--no-replace-objects', '-C', worktree, '-c', `core.hooksPath=${devNull}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', ...args]);
};
// Keys of the repository's own config, which the worker shares, that make a merge, commit or push run a command or send it elsewhere, beside those the policy reader refuses.
const RUNS = /^(hook\..*|filter\..*|merge\..*\.driver|diff\.external|diff\..*\.(command|textconv)|gpg(\..*)?\.program|gpg\.ssh\.defaultkeycommand|core\.(pager|editor|askpass|alternaterefscommand|gitproxy)|remote\.origin\.(pushurl|push))$/i;
const gh = () => (process.env.GH_HOST || 'github.com').toLowerCase();
// ssh.github.com is github.com's ssh endpoint on port 443.
const github = (host) => host === gh() || (gh() === 'github.com' && host === 'ssh.github.com');
// origin's first URL, once every remote.origin.url names repo on gh's host by the rules of repoOf, names no ssh user but git, and an ssh alias resolves to that host with the plain ssh. The worker can rewrite them: another repository would get the change, and a local one runs its receive hooks as the coordinator. The repository's own insteadOf and pushurl are refused, and the caller uses the returned URL, never the name origin, which a rewrite after this listing would move. An insteadOf, or a remote named as the URL, cannot be pinned with -c (a key with a subsection), so checkConfig compares them again right before each call that names the URL; one written between that read and git's own still applies, as in the policy reader. Plain http and git:// send a credential header unencrypted.
function checkOrigin(found, repo, ssh, dir) {
  const urls = found.filter(([, key]) => /^remote\.origin\.url$/i.test(key)).map(([, , url = '']) => url.trim());
  if (!urls.length) refuse('config', 'git config gives origin no URL');
  for (const url of urls) {
    // A leading - would be read as an option of git, and <name>:: selects git's remote helper <name> for the address after it, which repoOf would read as an ssh alias.
    if (url.startsWith('-') || /^[a-z0-9+.-]+::/i.test(url) || (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^(https|ssh):\/\//i.test(url))) refuse('config', "origin's URL is refused: only https, ssh:// and host:path URLs are pushed to");
    // git gets the URL as an argument, which the process list shows.
    if (/^[a-z][a-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/i.test(url)) refuse('config', "origin's URL holds a password, which the push's command line would show: use a credential helper");
    let named;
    try { named = repoOf(url); } catch (e) { refuse('config', `origin's URL is refused, as it may name another repository than --repo ${repo}: ${e.message}`); }
    if (named.toLowerCase() !== repo.toLowerCase()) refuse('config', `origin's URL names ${named}, not --repo ${repo}`);
    // repoOf accepts any host:path host without a dot as an ssh alias, but such a name can also reach this machine, a DNS search domain or another Host entry: the push goes where ssh resolves it.
    const { host, scp } = hostOf(url);
    // GitHub's ssh user is always git; another one can select a Match user block of the ssh config that sends the push to another host.
    const user = (scp ? /^([^@/:\\\s]+)@/ : /^ssh:\/\/([^@/?#\\\s]*)@/i).exec(url)?.[1];
    if ((scp || /^ssh:\/\//i.test(url)) && user !== undefined && user !== 'git') refuse('config', "origin's URL names another ssh user than git, which the ssh config can send to another host");
    // ssh gets [user@]host as git passes it: a Match user or Host pattern of the ssh config can depend on either.
    if (scp && !github(host)) {
      if (!plainSsh(ssh)) refuse('config', `origin's ssh host ${host} is an alias, which only the plain ssh resolves: GIT_SSH_COMMAND, GIT_SSH or core.sshCommand sets another ssh command`);
      if (!github(sshHostName(sh, dir, url.slice(0, url.indexOf(':'))))) refuse('config', `origin's ssh host ${host} does not resolve to ${gh()} in the user's ssh config`);
    }
  }
  // git takes a configured remote of the name it is given before the URL itself.
  if (found.some(([, key]) => /^remote\./i.test(key) && key.slice('remote.'.length, key.lastIndexOf('.')) === urls[0])) refuse('config', "git config defines a remote named as origin's URL, which git would use in place of that URL");
  return urls[0];
}
// The settings that can still send a call naming url elsewhere after the listing: an insteadOf or pushInsteadOf at any scope, and a remote named as url.
const routes = (found, url) => JSON.stringify(found.filter(([, key]) => /^url\..*\.(insteadof|pushinsteadof)$/is.test(key) || key.startsWith(`remote.${url}.`)));
// { git, remote }: git with each hook.<name> of the user's or system's config turned off (core.hooksPath does not reach those, git 2.54), and the remote its fetches and pushes name: with repo, the repository a push goes to, origin's checked URL, else origin. With repo, git re-reads the config right before each call that names the URL and refuses one whose routes changed since the check.
function checkConfig(git, repo, dir) {
  const found = settings(during('config', () => git('config', '--show-scope', '-z', '--list')));
  const refused = [...new Set([...redirecting(found), ...found.filter(([scope, key]) => OWN.includes(scope) && RUNS.test(key)).map(([, key]) => redacted(key))])];
  if (refused.length) refuse('config', `the repository's own git config sets ${refused.join(', ')}, which can run a command or send the push elsewhere`);
  const hooks = [...new Set(found.map(([, key]) => /^hook\.(.+)\.[^.]+$/is.exec(key)?.[1]).filter((name) => name !== undefined))];
  // -c splits at the first =, so such a name could not be turned off.
  if (hooks.some((name) => name.includes('='))) refuse('config', 'git config defines a hook whose name holds =, which -c cannot turn off');
  // The repository's own core.sshCommand is refused above, but one written after the listing would run on the fetch and the push: -c pins the user's or system's, else GIT_SSH (which git ranks below any core.sshCommand) quoted for the shell, else ssh.
  const ssh = found.filter(([scope, key]) => !OWN.includes(scope) && /^core\.sshcommand$/i.test(key)).at(-1)?.[2] ?? (process.env.GIT_SSH ? `'${process.env.GIT_SSH.replaceAll("'", String.raw`'\''`)}'` : 'ssh');
  const off = [...hooks.flatMap((name) => ['-c', `hook.${name}.enabled=false`]), '-c', `core.sshCommand=${ssh}`];
  const pinned = (...args) => git(...off, ...args);
  if (repo === undefined) return { git: pinned, remote: 'origin' };
  const remote = checkOrigin(found, repo, ssh, dir);
  const checked = routes(found, remote);
  const same = () => routes(settings(git('config', '--show-scope', '-z', '--list')), remote) === checked;
  return { git: (...args) => (!args.includes(remote) || same() ? pinned(...args) : refuse('config', "git config changed an insteadOf, or a remote named as origin's URL, after the check, which would send the fetch or push elsewhere")), remote };
}
const names = (output) => output.split('\0').filter(Boolean);
const sameSet = (a, b) => { const x = new Set(a), y = new Set(b); return x.size === y.size && [...x].every((v) => y.has(v)); };
const under = (file, entry) => { const folder = entry.replace(/\/$/, ''); return file === folder || file.startsWith(`${folder}/`); };

// Step 2's rule: no path under .github/ (in any letter case, as macOS opens it), every path under an owned entry.
function ownedOnly(step, files, owned) {
  const github = files.find((file) => file.toLowerCase().startsWith('.github/'));
  if (github !== undefined) refuse(step, `${github} is under .github/, which is the owner's`);
  const outside = files.find((file) => !owned.some((entry) => under(file, entry)));
  if (outside !== undefined) refuse(step, `${outside} is in no owned path`);
}

// The sha origin's branch points at, or undefined while origin has no such branch.
const remoteTip = (git, remote, branch) => git('ls-remote', remote, `refs/heads/${branch}`).split('\n').find((line) => line.endsWith(`\trefs/heads/${branch}`))?.split('\t')[0];

// GitHub's compare of sha with ref: identical or ahead means origin's ref holds sha.
const onOrigin = (exec, repo, sha, ref) => ['identical', 'ahead'].includes(exec('gh', ['api', `repos/${repo}/compare/${sha}...${ref}`, '--jq', '.status']).trim());

// Steps 4 and 5: origin's branch (or default branch) merged into the worktree, the sha ls-remote printed and not a ref the worker can move.
export function sync({ project, worktree, branch, merge = false }, gitInW = gitIn(worktree)) {
  checkWorktree(project, worktree);
  const step = merge ? 'step 5' : 'step 4';
  const { git, remote } = checkConfig(gitInW);
  const sha = during(step, () => remoteTip(git, remote, branch)) ?? refuse(step, `origin has no branch ${branch}`);
  during(step, () => git('fetch', '--quiet', '--no-tags', '--no-recurse-submodules', remote, `refs/heads/${branch}`));
  if (!merge) {
    during(step, () => git('merge', '--quiet', '--ff-only', sha));
    return { merged: sha, conflicts: false };
  }
  // Already in HEAD: --no-ff would have nothing to merge, so there is no merge round.
  try { git('merge-base', '--is-ancestor', sha, 'HEAD'); return { merged: null, conflicts: false }; } catch (e) { if (e.status !== 1) refuse(step, failure(e)); }
  // --no-ff: a fast-forward would leave no merge to commit, and step 3 checks two parents.
  let conflicts = false;
  // Exit 1 is a conflict for the worker to resolve; the MERGE_HEAD check below tells it from a merge that did not start.
  try { git('merge', '--quiet', '--no-commit', '--no-ff', sha); } catch (e) { if (e.status !== 1) refuse(step, failure(e)); conflicts = true; }
  const head = during(step, () => git('rev-parse', '--verify', 'MERGE_HEAD').trim());
  if (head !== sha) refuse(step, `MERGE_HEAD is ${head}, not the merged ${sha}`);
  return { merged: sha, conflicts };
}

// The end of step 3: the checked sha pushed, never HEAD, and on the first round the draft pull request.
function publish(git, remote, exec, { repo, branch, defaultBranch, title, body, dryRun }, sha) {
  // No tag and no submodule commit beside the checked one, whatever push.followTags or push.recurseSubmodules say. The line names the sha: after commit's step 3, supervised --commit <sha> retries the push.
  during(`push of ${sha}`, () => git('push', '--quiet', ...(dryRun ? ['--dry-run'] : []), '--no-follow-tags', '--no-recurse-submodules', remote, `${sha}:refs/heads/${branch}`));
  if (title === undefined) return { commit: sha, pullRequest: null };
  // The push is done by now, so the line names the pushed sha.
  const url = during(`pull request after the push of ${sha}`, () => exec('gh', ['pr', 'create', '-R', repo, '--draft', '--base', defaultBranch, '--head', branch, '--title', title, '--body-file', body]).trim());
  return { commit: sha, pullRequest: url };
}

// gh runs in the run folder, never the worktree: it reads the git config of its working folder, and -R and --head name all it needs.
const ghOutside = (options) => (cmd, args) => sh(dirname(options.body ?? options.message), cmd, args);

// Steps 1 to 3 for an automatic worker's staged change. exec runs gh, gitInW runs git in the worktree (gitIn).
export function commit(options, exec = ghOutside(options), gitInW = gitIn(options.worktree)) {
  const { project, worktree, repo, branch, defaultBranch, message, files, owned, merged } = options;
  checkWorktree(project, worktree);
  const { git, remote } = checkConfig(gitInW, repo, worktree);
  const base = during('step 1', () => git('rev-parse', '--verify', 'HEAD^{commit}').trim());
  const ref = during('step 1', () => remoteTip(git, remote, branch)) === undefined ? defaultBranch : branch;
  if (!during('step 1', () => onOrigin(exec, repo, base, ref))) refuse('step 1', `HEAD ${base} is no commit of origin's ${ref}`);
  if (merged !== undefined) {
    const head = during('step 1', () => git('rev-parse', '--verify', 'MERGE_HEAD').trim());
    if (head !== merged) refuse('step 1', `MERGE_HEAD is ${head}, not the merged ${merged}`);
    if (!during('step 1', () => onOrigin(exec, repo, merged, defaultBranch))) refuse('step 1', `the merged ${merged} is no commit of origin's ${defaultBranch}`);
  }
  const against = merged ?? base;
  // --ignore-submodules=none: the worker's .gitmodules or a diff.ignoreSubmodules would hide a changed gitlink.
  const staged = names(during('step 2', () => git('diff', '--cached', '--no-renames', '--ignore-submodules=none', '--name-only', '-z', ...(merged ? [merged] : []))));
  if (!staged.length) refuse('step 2', 'nothing is staged');
  // git commit would take the author of the commit a CHERRY_PICK_HEAD names, which the worker can write.
  let picking = true;
  try { git('rev-parse', '-q', '--verify', 'CHERRY_PICK_HEAD'); } catch (e) { if (e.status !== 1) refuse('step 2', failure(e)); picking = false; }
  if (picking) refuse('step 2', 'a CHERRY_PICK_HEAD is set, whose author git commit would take');
  ownedOnly('step 2', staged, owned);
  if (!sameSet(staged, files)) refuse('step 2', `the staged files ${staged.join(', ')} are not the reported ${files.join(', ')}`);
  during('step 3', () => git('commit', '--quiet', '-F', message));
  // Read once: the worker can move HEAD, so every check and the push take this sha.
  const sha = during('step 3', () => git('rev-parse', '--verify', 'HEAD^{commit}').trim());
  // The raw commit, never rev-list or log: a grafts file changes the parents they show.
  const raw = during('step 3', () => git('cat-file', 'commit', sha));
  const parents = raw.slice(0, raw.indexOf('\n\n')).split('\n').filter((line) => line.startsWith('parent ')).map((line) => line.slice('parent '.length));
  const want = merged ? [base, merged] : [base];
  if (parents.join(' ') !== want.join(' ')) refuse('step 3', `commit ${sha} has the parents ${parents.join(' ') || 'none'}, not ${want.join(' ')}`);
  const committed = names(during('step 3', () => git('diff', '--no-renames', '--ignore-submodules=none', '--name-only', '-z', against, sha)));
  if (!sameSet(committed, staged)) refuse('step 3', `commit ${sha} changes ${committed.join(', ')}, not the checked ${staged.join(', ')}`);
  return publish(git, remote, exec, options, sha);
}

// Every file a push of sha publishes against origin's default branch, each owned and none under .github/.
function published(step, git, remote, { defaultBranch, owned }, sha) {
  // The sha ls-remote printed, not the tracking ref, which the worker can move.
  const tip = during(step, () => remoteTip(git, remote, defaultBranch)) ?? refuse(step, `origin has no branch ${defaultBranch}`);
  during(step, () => git('fetch', '--quiet', '--no-tags', '--no-recurse-submodules', remote, `refs/heads/${defaultBranch}`));
  // The diff covers the branch as a whole; the log covers a file one commit adds and a later one removes, and with --cc the files a merge's resolution changed.
  const files = [...new Set([
    ...names(during(step, () => git('diff', '--no-renames', '--ignore-submodules=none', '--name-only', '-z', `${tip}...${sha}`))),
    // --no-show-signature: log.showSignature would add lines read as file names.
    ...names(during(step, () => git('log', '--format=', '--name-only', '--cc', '--no-renames', '--ignore-submodules=none', '--no-show-signature', '-z', `${tip}..${sha}`))),
  ])];
  if (!files.length) refuse(step, `${sha} changes no file against origin's ${defaultBranch}`);
  ownedOnly(step, files, owned);
  return files;
}

// The supervised paragraph: the reported commit is the branch's, and every file any of its commits touches is owned.
export function supervised(options, exec = ghOutside(options)) {
  const { project, worktree, repo, branch, commit: reported } = options;
  const step = 'supervised';
  checkWorktree(project, worktree);
  const { git, remote } = checkConfig(gitIn(worktree), repo, worktree);
  const sha = during(step, () => git('rev-parse', '--verify', `refs/heads/${branch}^{commit}`).trim());
  if (sha !== reported) refuse(step, `refs/heads/${branch} is ${sha}, not the reported ${reported}`);
  published(step, git, remote, options, sha);
  return publish(git, remote, exec, options, sha);
}

// A build chat's branch in its clone before its push, or origin's branch in a new clone before the draft opens: the supervised rule, without a push.
function branchOwned(options) {
  const { clone, branch, origin } = options;
  const step = 'owned';
  const { git, remote } = checkConfig(gitIn(clone));
  let sha;
  if (origin) {
    sha = during(step, () => remoteTip(git, remote, branch)) ?? refuse(step, `origin has no branch ${branch}`);
    during(step, () => git('fetch', '--quiet', '--no-tags', '--no-recurse-submodules', remote, `refs/heads/${branch}`));
  } else sha = during(step, () => git('rev-parse', '--verify', `refs/heads/${branch}^{commit}`).trim());
  return { commit: sha, files: published(step, git, remote, options, sha) };
}

// An automatic worker's worktree, removed by git with the pins: worktree remove runs git status in it, which a hook, a monitor or a filter there would run in.
function remove({ project, worktree, force }) {
  checkWorktree(project, worktree);
  const { git } = checkConfig(gitIn(project));
  during('remove', () => git('worktree', 'remove', ...(force ? ['--force'] : []), worktree));
  return { removed: worktree };
}

const FLAGS = {
  project: { type: 'string' }, worktree: { type: 'string' }, repo: { type: 'string' }, branch: { type: 'string' }, 'default-branch': { type: 'string' },
  message: { type: 'string' }, file: { type: 'string', multiple: true }, owned: { type: 'string', multiple: true }, merged: { type: 'string' },
  commit: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' }, merge: { type: 'boolean' },
  'dry-run': { type: 'boolean' }, clone: { type: 'string' }, origin: { type: 'boolean' }, force: { type: 'boolean' },
};
const NEEDS = {
  sync: ['project', 'worktree', 'branch'],
  commit: ['project', 'worktree', 'repo', 'branch', 'default-branch', 'message', 'file', 'owned'],
  supervised: ['project', 'worktree', 'repo', 'branch', 'default-branch', 'commit', 'owned'],
  owned: ['clone', 'branch', 'default-branch', 'owned'],
  remove: ['project', 'worktree'],
};
const ALLOWED = {
  sync: [...NEEDS.sync, 'merge'], commit: [...NEEDS.commit, 'merged', 'title', 'body', 'dry-run'], supervised: [...NEEDS.supervised, 'title', 'body'],
  owned: [...NEEDS.owned, 'origin'], remove: [...NEEDS.remove, 'force'],
};
const PATHS = ['project', 'worktree', 'message', 'body', 'clone'];

// The options of one mode, each checked where it enters: a value git or gh would read as an option, or a path that is not absolute, is refused.
export function optionsOf(argv) {
  const { values, positionals } = parseArgs({ args: argv, options: FLAGS, allowPositionals: true, strict: true });
  const usage = (message) => refuse('usage', message);
  if (positionals.length !== 1 || !Object.hasOwn(NEEDS, positionals[0])) usage('the first argument is sync, commit, supervised, owned or remove');
  const [mode] = positionals;
  const extra = Object.keys(values).find((k) => !ALLOWED[mode].includes(k));
  if (extra) usage(`--${extra} is no option of ${mode}`);
  const missing = NEEDS[mode].find((k) => values[k] === undefined);
  if (missing) usage(`${mode} needs --${missing}`);
  if ((values.title === undefined) !== (values.body === undefined)) usage('--title and --body go together');
  if (values['dry-run'] && values.title !== undefined) usage('--dry-run opens no pull request, so it takes no --title');
  for (const k of PATHS) if (values[k] !== undefined && !isAbsolute(values[k])) usage(`--${k} must be an absolute path`);
  // gh runs in the folder of --body, else --message (ghOutside), and reads the git config there. Resolved folders: `..`, a link, another letter case or a trailing slash can name the worktree too.
  for (const k of ['message', 'body']) if (values[k] !== undefined && under(realpathSync.native(dirname(values[k])), realpathSync.native(values.worktree))) usage(`--${k} is under --worktree`);
  if (values.repo !== undefined && !REPO.test(values.repo)) usage('--repo must be owner/name');
  for (const k of ['branch', 'default-branch']) if (values[k] !== undefined && !BRANCH.test(values[k])) usage(`--${k} is no plain branch name`);
  // sync --merge takes the default branch as --branch; commit and supervised push to --branch, and owned checks a branch a worker pushes.
  if (mode !== 'sync' && values.branch !== undefined && values.branch === values['default-branch']) usage(`--branch is the default branch ${values.branch}, which no worker pushes to`);
  for (const k of ['merged', 'commit']) if (values[k] !== undefined && !COMMIT.test(values[k])) usage(`--${k} must be a full commit id, 40 hex characters`);
  if (values.title !== undefined && !values.title.trim()) usage('--title is empty');
  const { 'default-branch': defaultBranch, 'dry-run': dryRun, file: files, ...rest } = values;
  return { mode, options: { ...rest, defaultBranch, files, merge: values.merge ?? false, dryRun: dryRun ?? false } };
}

if (isMain(import.meta.url)) {
  try {
    const { mode, options } = optionsOf(process.argv.slice(2));
    console.log(json({ sync, commit, supervised, owned: branchOwned, remove }[mode](options)));
  } catch (e) {
    console.error(escaped(`${e.step ?? 'usage'}: ${e.message.split('\n')[0]}`));
    process.exitCode = 1;
  }
}
