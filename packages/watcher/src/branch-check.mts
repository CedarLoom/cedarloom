// Checks a pull request, or a branch before its push, against the branch rules in force: what the repository's host has (branch-rules.mts),
// with the owner's branchRules setting (docs/watcher/config.md#branchrules). It only reads.
// Usage: node branch-check.mts <pull request> [-R <owner/repo>] [--json]
//        node branch-check.mts --branch <name> [--base <branch>] [-R <owner/repo>] [--json]
// The second form checks the commits of HEAD in the current folder that origin's base (by default origin's default branch) lacks, as a
// push to the branch <name> would send them. Without -R the repository is origin's.
// Prints a line per violation, `<rule> (<who meets it>): <where>: <what>`, and one per rule it could not check, `not checked: <what>`.
// Exit 0 every rule in force is met, 1 a violation, 2 a usage error or nothing could be read, 3 no violation but a rule was not checked.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runInNewContext } from 'node:vm';
import { originRepo } from '@cedarloom/config/config';
import { checkStates } from '@cedarloom/config/merge';
import { BRANCH } from '@cedarloom/config/policy';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { type BranchRules, noRules, type PullRequest, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { type BranchRuleName, inForce, joined, type NamePattern, type OwnBranchRules, rulePattern } from '@cedarloom/contracts/tracker-rules';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { hookFreeGit } from '@cedarloom/shared/git';
import { globMatcher } from '@cedarloom/shared/glob';
import { help } from '@cedarloom/shared/help';
import { keptBranchRules } from './branch-rules.mts';
import { headChecks, loader, message, repositoryOf } from './common.mts';

// A rule a pull request or branch breaks: at names the commit, file or field, by who can meet it (a worker; the owner; a check that
// still runs).
export type Violation = { rule: BranchRuleName | 'noForcePush'; at: string; text: string; by: 'worker' | 'owner' | 'check' };
// unchecked: what no check could judge, so no caller takes it for met.
export type Checked = { violations: Violation[]; unchecked: string[] };
type Commit = { sha: string; message: string; parents: number; signed: boolean };

// The time the patterns of one rule get on every text: a pattern is the host's, but a commit message may be anyone's.
const PATTERN_MS = 1000;
// Whether each of texts meets p; null where JavaScript cannot run p, or not in time.
function meets(p: NamePattern, texts: string[]): boolean[] | null {
  let found: boolean[];
  if (p.operator === 'regex') {
    const re = rulePattern(p.pattern);
    if (!re) return null;
    try { found = Array.from(runInNewContext('texts.map((text) => re.test(text))', { re, texts }, { timeout: PATTERN_MS }) as boolean[]); } catch { return null; }
  } else found = texts.map((text) => (p.operator === 'starts_with' ? text.startsWith(p.pattern) : p.operator === 'ends_with' ? text.endsWith(p.pattern) : text.includes(p.pattern)));
  return found.map((f) => f !== p.negate);
}
const WORDS = { starts_with: 'start with', ends_with: 'end with', contains: 'contain', regex: 'match' } as const;
const wanted = (p: NamePattern) => `must ${p.negate ? 'not ' : ''}${WORDS[p.operator]} ${p.pattern}`;
function patterns(rule: 'commitPattern' | 'branchPattern', list: NamePattern[], named: { at: string; text: string }[], out: Checked) {
  for (const p of list) {
    const met = meets(p, named.map((n) => n.text));
    if (!met) out.unchecked.push(`${rule}: the pattern ${p.pattern} runs here not at all, or not in time`);
    else named.forEach((n, i) => { if (!met[i]) out.violations.push({ rule, at: n.at, text: `${rule === 'commitPattern' ? 'its message' : 'its name'} ${wanted(p)}`, by: 'worker' }); });
  }
}

const short = (sha: string) => sha.slice(0, 7);
// Whether the watcher's squash merge, or the queue's own merge, lands the commits as they are.
const landsAll = (rules: BranchRules) => (rules.queue ? rules.queue.method === 'rebase' : rules.mergeMethods !== null && !rules.mergeMethods.includes('squash'));
// A host holds every commit of a pull request to its signature and message rules, also where a squash merge lands one commit alone
// (https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets).
const merges = (commits: Commit[]): Violation[] => commits.filter((c) => c.parents > 1).map((c) => ({ rule: 'linearHistory', at: short(c.sha), text: 'a merge commit', by: 'worker' }));

const listed = (names: string[]) => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}`;
// The path limits of rules on files; size gives a file's bytes, undefined where they are not read.
function files(limits: BranchRules['pathLimits'], paths: string[], size: ((path: string) => number) | undefined, out: Checked) {
  const add = (at: string, text: string) => out.violations.push({ rule: 'pathLimits', at, text, by: 'worker' });
  const globs = limits.paths.map((glob) => ({ glob, covers: globMatcher(glob) }));
  const endings = limits.extensions.map((e) => `.${e.replace(/^\*?\.?/, '')}`);
  for (const path of paths) {
    const glob = globs.find((g) => g.covers(path)), ending = endings.find((e) => path.endsWith(e));
    if (glob) add(path, `restricted by ${glob.glob}`);
    if (ending) add(path, `files that end in ${ending} are restricted`);
    if (limits.maxPathLength !== null && path.length > limits.maxPathLength) add(path, `its path is longer than ${limits.maxPathLength} characters`);
    if (limits.maxFileSize !== null && size && size(path) > limits.maxFileSize) add(path, `larger than ${limits.maxFileSize} bytes`);
  }
  if (limits.maxFileSize !== null && !size) out.unchecked.push('pathLimits: the sizes of the files');
}
const hasLimits = (l: BranchRules['pathLimits']) => l.paths.length > 0 || l.extensions.length > 0 || l.maxPathLength !== null || l.maxFileSize !== null;
// What the read of a branch's rules leaves open: sources the host does not show, and rule types without a check.
const gaps = (branch: string, rules: BranchRules) => [...rules.unread.map((u) => `${u} of ${branch}: not readable`), ...rules.other.map((o) => `the rule ${o} of ${branch}: no check of it here`)];

// Pull request pr of repo against host, the rules of its base, and own. The branch name and path limits of the host were judged at the
// push, so only own's are checked here. Each read is made for a rule in force alone.
export function checkPull(provider: RepositoryProvider, repo: string, pr: Pick<PullRequest, 'number' | 'headRefName' | 'headRefOid' | 'baseRefName' | 'reviewDecision'>, host: BranchRules, own: OwnBranchRules): Checked {
  const rules = inForce({ ...host, branchPattern: [], pathLimits: noRules().pathLimits }, own);
  const out: Checked = { violations: [], unchecked: gaps(pr.baseRefName, host) };
  const add = (rule: Violation['rule'], at: string, text: string, by: Violation['by']) => out.violations.push({ rule, at, text, by });
  let read: string[] | undefined;
  const shas = () => (read ??= provider.pullRequestCommits(repo, pr.number));
  if (rules.signedCommits) {
    const verified = provider.commitVerifications(repo, pr.number);
    verified.forEach((v, i) => { if (v !== 'true') add('signedCommits', short(shas()[i] ?? `commit ${i + 1}`), 'no verified signature', 'worker'); });
    // GitHub lists a pull request's first 250 commits only.
    if (verified.length >= 250) out.unchecked.push('signedCommits: the commits after the first 250');
  }
  if (rules.commitPattern.length) patterns('commitPattern', rules.commitPattern, shas().map((sha) => ({ at: short(sha), text: provider.commit(repo, sha).message.trimEnd() })), out);
  if (rules.linearHistory && landsAll(rules)) out.violations.push(...merges(shas().map((sha) => ({ sha, message: '', signed: true, parents: provider.commitParents(repo, sha).length }))));
  if (!rules.queue && rules.mergeMethods !== null && !rules.mergeMethods.includes('squash')) add('mergeMethods', pr.baseRefName, `takes ${rules.mergeMethods.join(' or ') || 'no merge method'} alone, and CedarLoom merges by squash`, 'owner');
  if (rules.upToDate && !['ahead', 'identical'].includes(provider.compareStatus(repo, pr.baseRefName, pr.headRefOid, true))) add('upToDate', short(pr.headRefOid), `does not hold the tip of ${pr.baseRefName}`, 'worker');
  if (rules.requiredChecks.length) {
    const all = headChecks(repo, pr.headRefOid, provider.commitChecks(repo, pr.headRefOid));
    for (const name of rules.requiredChecks) {
      const apps = rules.bound.filter((b) => b.check === name).map((b) => b.app);
      for (const app of apps.length ? apps : [undefined]) {
        const states = checkStates(all.filter((c) => c.name === name && (app === undefined || c.appId === app))).map((c) => c.state);
        const from = app === undefined ? '' : ` by the app ${app}`;
        if (states.includes('red')) add('requiredChecks', name, `failed${from}`, 'worker');
        else if (!states.length || states.includes('pending')) add('requiredChecks', name, `${states.length ? 'not finished' : 'not reported'}${from}`, 'check');
      }
    }
  }
  const asked = [...(rules.approvals ? [`${rules.approvals} approving review(s)`] : []), ...(rules.codeOwners ? ['a code owner\'s review'] : []), ...(rules.lastPushApproval ? ['an approval after the last push'] : []), ...(rules.requiredReviewers.length ? ['a review by a required team'] : [])];
  const reviewRule = (['approvals', 'codeOwners', 'lastPushApproval', 'requiredReviewers'] as const).find((r) => (r === 'requiredReviewers' ? rules[r].length : rules[r]));
  if (reviewRule && ['REVIEW_REQUIRED', 'CHANGES_REQUESTED'].includes(pr.reviewDecision)) add(reviewRule, 'reviews', `${pr.reviewDecision === 'CHANGES_REQUESTED' ? 'changes requested' : 'a review missing'}; the rules ask for ${asked.join(', ')}`, 'owner');
  // The host's own decision knows nothing of approvals the setting adds.
  else if ((own.add.approvals ?? 0) > host.approvals) {
    const states = new Map(provider.reviews(repo, pr.number, false).filter((r) => r.author && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map((r) => [r.author!.toLowerCase(), r.state]));
    const given = [...states.values()].filter((s) => s === 'APPROVED').length;
    if (given < rules.approvals) add('approvals', 'reviews', `${given} of ${rules.approvals} approving review(s)`, 'owner');
  }
  if (rules.resolvedThreads) {
    const open = provider.unresolvedThreads(repo, pr.number);
    if (open.length) add('resolvedThreads', listed(open.map((t) => t.path)), `${open.length} unresolved review thread(s)`, open.every((t) => t.bot) ? 'worker' : 'owner');
  }
  patterns('branchPattern', rules.branchPattern, [{ at: pr.headRefName, text: pr.headRefName }], out);
  if (hasLimits(rules.pathLimits)) files(rules.pathLimits, provider.pullRequestFiles(repo, pr.number), undefined, out);
  return out;
}

// The commits of range, by git's raw form: a header line gpgsig holds a commit's signature, whose worth the host alone judges.
function commitsOf(git: (...args: string[]) => string, range: string[]): Commit[] {
  return git('rev-list', '--header', ...range).split('\0').filter((c) => c.trim()).map((raw) => {
    const text = raw.replace(/^\n/, ''), end = text.indexOf('\n\n');
    const [sha = '', ...head] = text.slice(0, end < 0 ? undefined : end).split('\n');
    return { sha, message: end < 0 ? '' : text.slice(end + 2).replace(/^ {4}/gm, '').trimEnd(), parents: head.filter((l) => l.startsWith('parent ')).length, signed: head.some((l) => /^gpgsig(?:-sha256)? /.test(l)) };
  });
}
// The files the commits of range add or change, each with its contents by object name.
// shortcut: a file a merge commit's own resolution adds is not listed; read the merges by --remerge-diff once a host refuses one.
function changedFiles(git: (...args: string[]) => string, range: string[]): Map<string, string[]> {
  const fields = git('log', '--format=', '--no-show-signature', '--no-relative', '--raw', '--no-abbrev', '--no-renames', '--diff-filter=d', '-z', ...range).split('\0').filter(Boolean);
  const blobs = new Map<string, string[]>();
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, mode, , blob = ''] = fields[i]!.trim().split(' '), path = fields[i + 1]!;
    // A submodule's entry (160000) names a commit, which holds no bytes here.
    blobs.set(path, [...(blobs.get(path) ?? []), ...(mode === '160000' ? [] : [blob])]);
  }
  return blobs;
}
// The commits of HEAD in git that origin's base lacks, as a push to branch sends them: base and pushed are the host's rules of those two
// branches. What a review, a check or the merge decides is judged on the pull request; a base that moved on is merged in before the merge.
export function checkBranch(git: (...args: string[]) => string, base: { name: string; rules: BranchRules }, pushed: { name: string; rules: BranchRules }, own: OwnBranchRules): Checked {
  const onto = inForce(base.rules, own), here = inForce(pushed.rules, own);
  const both = joined({ signedCommits: onto.signedCommits, commitPattern: onto.commitPattern }, { signedCommits: here.signedCommits, commitPattern: here.commitPattern });
  const out: Checked = { violations: [], unchecked: [...gaps(base.name, base.rules), ...(pushed.name === base.name ? [] : gaps(pushed.name, pushed.rules))] };
  const range = ['HEAD', `^refs/remotes/origin/${base.name}`];
  const commits = commitsOf(git, range);
  if (both.signedCommits) out.violations.push(...commits.filter((c) => !c.signed).map((c): Violation => ({ rule: 'signedCommits', at: short(c.sha), text: 'no signature', by: 'worker' })));
  patterns('commitPattern', both.commitPattern ?? [], commits.map((c) => ({ at: short(c.sha), text: c.message })), out);
  if (here.linearHistory || (onto.linearHistory && landsAll(onto))) out.violations.push(...merges(commits));
  patterns('branchPattern', here.branchPattern, [{ at: pushed.name, text: pushed.name }], out);
  if (hasLimits(here.pathLimits)) {
    const blobs = changedFiles(git, range);
    files(here.pathLimits, [...blobs.keys()], (path) => Math.max(0, ...blobs.get(path)!.map((blob) => Number(git('cat-file', '-s', blob)))), out);
  }
  if (here.noForcePush) {
    const tip = git('for-each-ref', '--format=%(objectname)', `refs/remotes/origin/${pushed.name}`).trim();
    if (tip && Number(git('rev-list', '--count', tip, '^HEAD'))) out.violations.push({ rule: 'noForcePush', at: pushed.name, text: `HEAD lacks commits of origin/${pushed.name}, so only a forced push takes it`, by: 'worker' });
  }
  return out;
}

const lineOf = (v: Violation) => `${v.rule} (${v.by}): ${v.at}: ${v.text}`;
const USAGE = 'usage: node branch-check.mts <pull request> [-R <owner/repo>] [--json] | --branch <name> [--base <branch>] [-R <owner/repo>] [--json]';
function run(argv: string[]): number {
  let args: ReturnType<typeof parsed>;
  const parsed = () => parseArgs({ args: argv, allowPositionals: true, options: { repo: { type: 'string', short: 'R' }, base: { type: 'string' }, branch: { type: 'string' }, json: { type: 'boolean' } } });
  try { args = parsed(); } catch (e) { console.error(`${message(e)}\n${USAGE}`); return 2; }
  const { values: { repo: named, base: into, branch, json }, positionals: [pr, ...rest] } = args;
  if (rest.length || (pr === undefined) === (branch === undefined) || (pr !== undefined && (!/^[1-9]\d*$/.test(pr) || into !== undefined)) || (named !== undefined && !REPO_NAME.test(named)) || [into, branch].some((b) => b !== undefined && !BRANCH.test(b))) { console.error(USAGE); return 2; }
  const repo = named ?? originRepo(process.cwd());
  if (!repo) { console.error('the current folder has no origin that names a repository: give -R <owner/repo>'); return 2; }
  const provider = repositoryOf(repo);
  // A login that cannot be read (an Actions token has none) reads the host each time: what is kept is one login's.
  let login: string | undefined;
  try { login = provider.login(); } catch { /* not kept */ }
  const rulesOf = (name: string) => (login === undefined ? provider.branchRules(repo, name) : keptBranchRules(provider, login, repo, name));
  // The project's own rules are those of its default branch, never of the checkout, which the change under check may edit.
  const project = provider.defaultBranch(repo, ['cedarloom.json']);
  const file = project?.files[0];
  if (file === false) throw new Error('cedarloom.json of the default branch cannot be read as text');
  const own = loader(repo, file ?? undefined).branchRules;
  let checked: Checked;
  if (pr !== undefined) {
    const found = provider.pullRequest(repo, Number(pr));
    checked = checkPull(provider, repo, found, rulesOf(found.baseRefName), own);
  } else {
    const base = into ?? project?.name;
    if (!base) throw new Error(`${repo} has no default branch: give --base <branch>`);
    checked = checkBranch(hookFreeGit(process.cwd()), { name: base, rules: rulesOf(base) }, { name: branch!, rules: rulesOf(branch!) }, own);
  }
  if (json) console.log(printableJson({ repo, ...checked }, 2));
  else for (const line of [...checked.violations.map(lineOf), ...checked.unchecked.map((u) => `not checked: ${u}`)]) console.log(escaped(line));
  return checked.violations.length ? 1 : checked.unchecked.length ? 3 : 0;
}
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try { process.exitCode = run(process.argv.slice(2)); } catch (e) { console.error(message(e)); process.exitCode = 2; }
}
