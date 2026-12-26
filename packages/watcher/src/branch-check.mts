// Checks a pull request, or a branch before its push, against the branch rules in force: what the repository's host has (branch-rules.mts),
// with the owner's branchRules setting (docs/watcher/config.md#branchrules). It only reads.
// Usage: node branch-check.mts <pull request> [-R <owner/repo>] [--json]
//        node branch-check.mts --branch <name> [--base <branch>] [--refused] [-R <owner/repo>] [--json]
// The second form checks the commits of HEAD in the current folder that origin's base (by default origin's default branch) lacks, as a
// push to the branch <name> would send them; a line that ends in (already pushed) is of a commit origin's <name> holds. Without -R the repository is origin's.
// With --refused, stdin holds the output of a push to <name> that the host refused: the rules it names are kept for the workers of the same
// base (push-refusal.mts) and count in this check too, and a first line says which, `refused push: <rules>`.
// Prints a line per violation, `<rule> (<who meets it>): <where>: <what>`, and one per rule it could not check, `not checked: <what>`; the
// second form first one per rule a commit or the push must meet, `in force: <rule>: <what>`.
// Exit 0 every rule in force is met, 1 a violation, 2 a usage error or nothing could be read, 3 no violation but a rule was not checked.
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runInNewContext } from 'node:vm';
import { originRepo } from '@cedarloom/config/config';
import { checkStates } from '@cedarloom/config/merge';
import { BRANCH } from '@cedarloom/config/policy';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { type BranchRules, type Check, noRules, type PullRequest, type RepositoryProvider } from '@cedarloom/contracts/tracker';
import { BRANCH_RULE_NAMES, type BranchRuleName, inForce, joined, type NamePattern, type OwnBranchRules, rulePattern, withLearned } from '@cedarloom/contracts/tracker-rules';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { hookFreeGit, hookFreeGitBatch } from '@cedarloom/shared/git';
import { globMatcher } from '@cedarloom/shared/glob';
import { help } from '@cedarloom/shared/help';
import { keptBranchRules, learnedBranchRules, learnedPushRules, type PushRules } from './branch-rules.mts';
import { headChecks, loader, logAt, message, namesOf, repositoryOf } from './common.mts';
import { learnPush } from './push-refusal.mts';

// A rule a pull request or branch breaks: at names the commit, file or field, by who can meet it (a worker; the owner; a check that
// still runs).
export type Violation = { rule: BranchRuleName | 'noForcePush'; at: string; text: string; by: 'worker' | 'owner' | 'check' };
// unchecked: what no check could judge, so no caller takes it for met.
export type Checked = { violations: Violation[]; unchecked: string[] };
// The head of a pull request moved while its commits were read.
export class HeadMoved extends Error {}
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
// Whether text meets each of list; a pattern that cannot run counts as not met.
export const fits = (list: NamePattern[], text: string) => list.every((p) => [text, `${text}\n`].every((t) => meets(p, [t])?.[0] === true));
const WORDS = { starts_with: 'start with', ends_with: 'end with', contains: 'contain', regex: 'match' } as const;
const wanted = (p: NamePattern) => `must ${p.negate ? 'not ' : ''}${WORDS[p.operator]} ${p.pattern}`;
function patterns(rule: 'commitPattern' | 'branchPattern', list: NamePattern[], named: { at: string; text: string }[], out: Checked) {
  for (const p of list) {
    const met = meets(p, named.map((n) => n.text));
    // git ends a message with a line break, and a host may keep it or not.
    const ended = rule === 'commitPattern' ? meets(p, named.map((n) => `${n.text}\n`)) : met;
    if (!met || !ended) { out.unchecked.push(`${rule}: the pattern ${p.pattern} runs here not at all, or not in time`); continue; }
    const either = named.filter((_, i) => met[i] !== ended[i]);
    if (either.length) out.unchecked.push(`${rule}: ${listed(either.map((n) => n.at))}: whether the message ${wanted(p)} depends on its last line break; a regex that allows it ends in \\n?$`);
    named.forEach((n, i) => { if (!met[i] && !ended[i]) out.violations.push({ rule, at: n.at, text: `${rule === 'commitPattern' ? 'its message' : 'its name'} ${wanted(p)}`, by: 'worker' }); });
  }
}

const short = (sha: string) => sha.slice(0, 7);
// Whether the watcher's squash merge, or the queue's own merge, lands the commits as they are.
const landsAll = (rules: BranchRules) => (rules.queue ? rules.queue.method === 'rebase' : rules.mergeMethods !== null && !rules.mergeMethods.includes('squash'));
// A host holds every commit of a pull request to its signature and message rules, also where a squash merge lands one commit alone
// (https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets).
const merges = (commits: Commit[]): Violation[] => commits.filter((c) => c.parents > 1).map((c) => ({ rule: 'linearHistory', at: short(c.sha), text: 'a merge commit', by: 'worker' }));

const listed = (names: string[]) => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}`;
const ending = (extension: string) => `.${extension.replace(/^\*?\.?/, '')}`;
// The path limits of rules on files; gone: the files a change removes, which only a restricted path covers; size gives a file's bytes,
// undefined where they are not read.
function files(limits: BranchRules['pathLimits'], paths: string[], gone: Set<string>, size: ((path: string) => number) | undefined, out: Checked) {
  const add = (at: string, text: string) => out.violations.push({ rule: 'pathLimits', at, text, by: 'worker' });
  const globs = limits.paths.map((glob) => ({ glob, covers: globMatcher(glob) }));
  const endings = limits.extensions.map(ending);
  for (const path of paths) {
    const glob = globs.find((g) => g.covers(path)), end = endings.find((e) => path.endsWith(e));
    if (glob) add(path, `restricted by ${glob.glob}`);
    if (gone.has(path)) continue;
    if (end) add(path, `files that end in ${end} are restricted`);
    if (limits.maxPathLength !== null && path.length > limits.maxPathLength) add(path, `its path is longer than ${limits.maxPathLength} characters`);
    if (limits.maxFileSize !== null && size && size(path) > limits.maxFileSize) add(path, `larger than ${limits.maxFileSize} bytes`);
  }
  // A host reads a set ([ab]) or an escape in a path; globMatcher takes both as text.
  const sets = limits.paths.filter((glob) => /[[\\]/.test(glob));
  if (sets.length) out.unchecked.push(`pathLimits: the paths ${listed(sets)}: a set or an escape is not read here`);
  if (limits.maxFileSize !== null && !size) out.unchecked.push('pathLimits: the sizes of the files');
}
const hasLimits = (l: BranchRules['pathLimits']) => l.paths.length > 0 || l.extensions.length > 0 || l.maxPathLength !== null || l.maxFileSize !== null;
// What the read of a branch's rules leaves open: sources the host does not show, and rule types without a check.
const gaps = (branch: string, rules: BranchRules) => [...rules.unread.map((u) => `${u} of ${branch}: not readable`), ...rules.other.map((o) => `the rule ${o} of ${branch}: no check of it here`)];

const OTHER_REVIEWS = ['codeOwners', 'lastPushApproval', 'requiredReviewers'] as const;
const asksFor = (rules: BranchRules) => OTHER_REVIEWS.filter((r) => (r === 'requiredReviewers' ? rules[r].length > 0 : rules[r]));
// The review rules. The approvals are counted here, by the last word of each reviewer with write access, as not every host's decision
// counts them; what else the host asks for only its decision tells. GitHub's leaves out a required team alone
// (https://github.com/orgs/community/discussions/178776); another host's APPROVED may be one reviewer's word (github). counted: own sets
// approvals, which are counted whatever the host's rules, kept for a day, say of them.
function reviews(provider: RepositoryProvider, repo: string, pr: Pick<PullRequest, 'number' | 'reviewDecision'>, host: BranchRules, rules: BranchRules, counted: boolean, github: boolean, out: Checked) {
  const others = asksFor(rules), first = rules.approvals ? 'approvals' : others[0];
  if (!first) return;
  const add = (rule: BranchRuleName, text: string) => out.violations.push({ rule, at: 'reviews', text, by: 'owner' });
  if (pr.reviewDecision === 'CHANGES_REQUESTED') { add(first, 'changes requested'); return; }
  const met = github && pr.reviewDecision === 'APPROVED';
  // An app's approval counts at GitHub, but its permission cannot be read here.
  if (rules.approvals && (counted || !met)) {
    const last = new Map(provider.reviews(repo, pr.number, false).filter((r) => r.author && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state)).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map((r) => [r.author!.toLowerCase(), r]));
    const given = [...last.values()].filter((r) => r.state === 'APPROVED' && ['admin', 'write'].includes(provider.permission(repo, r.author!))).length;
    if (given < rules.approvals) { add('approvals', `${given} of ${rules.approvals} approving review(s) by who may write`); return; }
  }
  if (pr.reviewDecision === 'REVIEW_REQUIRED') {
    // The host may miss a review for a rule that is off here, and does not say which.
    if (host.approvals <= rules.approvals && asksFor(host).length === others.length) add(others[0] ?? 'approvals', 'the host still asks for a review');
    else if (others.length) out.unchecked.push(`${others.join(', ')}: the host asks for a review and does not say by which rule`);
  } else {
    const unsaid = met ? others.filter((r) => r === 'requiredReviewers') : others;
    if (unsaid.length) out.unchecked.push(`${unsaid.join(', ')}: the host does not say whether it is met`);
  }
}

// Pull request pr of repo against host, the rules of its base, and own. The branch name and path limits of the host were judged at the
// push, so only own's are checked here. Each read is made for a rule in force alone, and for one of only, where it is given. size: a file's
// bytes at the head, which no host's list of a pull request's files tells.
export function checkPull(provider: RepositoryProvider, repo: string, pr: Pick<PullRequest, 'number' | 'isCrossRepository' | 'headRefName' | 'headRefOid' | 'baseRefName' | 'reviewDecision'>, host: BranchRules, own: OwnBranchRules, github = namesOf(repo).repository === 'github', only: readonly BranchRuleName[] = BRANCH_RULE_NAMES, size?: (path: string) => number): Checked {
  const none = noRules(), whole = inForce({ ...host, branchPattern: none.branchPattern, pathLimits: none.pathLimits }, own);
  const rules: BranchRules = { ...whole, ...Object.fromEntries(BRANCH_RULE_NAMES.filter((name) => !only.includes(name)).map((name) => [name, none[name]])) };
  const out: Checked = { violations: [], unchecked: gaps(pr.baseRefName, host) };
  const add = (rule: Violation['rule'], at: string, text: string, by: Violation['by']) => out.violations.push({ rule, at, text, by });
  let read: string[] | undefined;
  const shas = () => (read ??= provider.pullRequestCommits(repo, pr.number));
  if (rules.signedCommits) {
    const verified = provider.commitVerifications(repo, pr.number);
    shas().forEach((sha, i) => { if (verified[i] !== 'true') add('signedCommits', short(sha), 'no verified signature', 'worker'); });
  }
  if (rules.commitPattern.length) patterns('commitPattern', rules.commitPattern, shas().map((sha) => ({ at: short(sha), text: provider.commit(repo, sha).message.replace(/\n$/, '') })), out);
  if (rules.linearHistory && landsAll(whole)) out.violations.push(...merges(shas().map((sha) => ({ sha, message: '', signed: true, parents: provider.commitParents(repo, sha).length }))));
  // GitHub lists a pull request's first 250 commits only, and Azure DevOps is read by its first page.
  const most = github ? 250 : 100;
  // Commits are read by number, oldest first: unless the judged head ends them they are another head's.
  if (read && read.length < most && read.at(-1) !== pr.headRefOid) throw new HeadMoved(`the head moved from ${pr.headRefOid} while its commits were read`);
  const perCommit = [...(rules.signedCommits ? ['signedCommits'] : []), ...(rules.commitPattern.length ? ['commitPattern'] : []), ...(rules.linearHistory && landsAll(whole) ? ['linearHistory'] : [])];
  if ((read?.length ?? 0) >= most) out.unchecked.push(`${perCommit.join(', ')}: the commits after the first ${most}`);
  if (!rules.queue && rules.mergeMethods !== null && !rules.mergeMethods.includes('squash')) add('mergeMethods', pr.baseRefName, `takes ${rules.mergeMethods.join(' or ') || 'no merge method'} alone, and CedarLoom merges by squash`, 'owner');
  // A queue brings each pull request onto the tip itself.
  if (rules.upToDate && !rules.queue && !['ahead', 'identical'].includes(provider.compareStatus(repo, pr.baseRefName, pr.headRefOid, true))) add('upToDate', short(pr.headRefOid), `does not hold the tip of ${pr.baseRefName}`, 'worker');
  if (rules.requiredChecks.length) {
    // headChecks leaves a fork's runs out, which are the own ones of a fork's pull request.
    const reported = provider.commitChecks(repo, pr.headRefOid), all = pr.isCrossRepository ? reported : headChecks(repo, pr.headRefOid, reported);
    for (const name of rules.requiredChecks) {
      const apps = rules.bound.filter((b) => b.check === name).map((b) => b.app);
      for (const app of apps.length ? apps : [undefined]) {
        const of = (own: (c: Check) => boolean) => checkStates(all.filter((c) => c.name === name && own(c))).map((c) => c.state);
        // A red commit status blocks beside the app's own check run, but a green one does not stand in for it.
        const states = app === undefined ? of(() => true) : [...of((c) => c.appId === app), ...of((c) => c.workflow === null && c.appId === undefined).filter((s) => s === 'red')];
        const from = app === undefined ? '' : ` by the app ${app}`;
        if (states.includes('red')) add('requiredChecks', name, `failed${from}`, 'worker');
        else if (!states.length || states.includes('pending')) add('requiredChecks', name, `${states.length ? 'not finished' : 'not reported'}${from}`, 'check');
      }
    }
  }
  reviews(provider, repo, pr, host, rules, own.add.approvals !== undefined, github, out);
  if (rules.resolvedThreads) {
    const open = provider.unresolvedThreads(repo, pr.number);
    if (open.length) add('resolvedThreads', listed(open.map((t) => t.path)), `${open.length} unresolved review thread(s)`, open.every((t) => t.bot) ? 'worker' : 'owner');
  }
  // A host closes a pull request whose branch is renamed, so the owner decides.
  const names: Checked = { violations: [], unchecked: out.unchecked };
  patterns('branchPattern', rules.branchPattern, [{ at: pr.headRefName, text: pr.headRefName }], names);
  out.violations.push(...names.violations.map((v): Violation => ({ ...v, by: 'owner' })));
  if (hasLimits(rules.pathLimits)) {
    const paths = provider.pullRequestFiles(repo, pr.number);
    if (shas().length < most && shas().at(-1) !== pr.headRefOid) throw new HeadMoved(`the head moved from ${pr.headRefOid} while its files were read`);
    // shortcut: a file the pull request removes is listed without a mark, so its extension counts too; read the marks once a removal is refused.
    files(rules.pathLimits, paths, new Set(), size, out);
    // GitHub lists a pull request's first 3,000 files only.
    if (paths.length >= 3000) out.unchecked.push('pathLimits: the files after the first 3,000');
  }
  return out;
}

// The commits shas, as git stores them: a header line gpgsig holds a commit's signature, whose worth the host alone judges.
function commitsOf(batch: (args: string[], input: string) => Buffer, shas: string[]): Commit[] {
  if (!shas.length) return [];
  const out = batch(['cat-file', '--batch'], `${shas.join('\n')}\n`);
  let at = 0;
  return shas.map((sha) => {
    // <sha> commit <bytes>, a line break, the commit, a line break.
    const line = out.indexOf('\n', at), size = /^\S+ commit (\d+)$/.exec(out.toString('utf8', at, line))?.[1];
    if (size === undefined) throw new Error(`git holds no commit ${sha}`);
    const stored = out.subarray(line + 1, line + 1 + Number(size)), encoding = /^encoding (\S+)$/m.exec(stored.toString('utf8').split('\n\n', 1)[0]!)?.[1];
    // An encoding this Node.js cannot read throws, so its message is not taken for met.
    const text = new TextDecoder(encoding).decode(stored), end = text.indexOf('\n\n');
    at = line + 2 + Number(size);
    const head = text.slice(0, end < 0 ? undefined : end).split('\n');
    return { sha, message: end < 0 ? '' : text.slice(end + 2).replace(/\n$/, ''), parents: head.filter((l) => l.startsWith('parent ')).length, signed: head.some((l) => /^gpgsig(?:-sha256)? /.test(l)) };
  });
}
// The files that git's log or diff, with its range, shows changed, each with its contents by object name, none where it is only removed. A merge commit counts
// with the files its own resolution changed (-c).
function changedFiles(git: (...args: string[]) => string, [command, ...range]: ['log' | 'diff', ...string[]]): Map<string, string[]> {
  const fields = git(command, ...(command === 'log' ? ['--format=', '--no-show-signature', '-c'] : ['--no-ext-diff']), '--no-relative', '--raw', '--no-abbrev', '--no-renames', '-z', ...range).split('\0').filter(Boolean);
  const blobs = new Map<string, string[]>();
  for (let i = 0; i + 1 < fields.length; i += 2) {
    // A colon, a mode and an object name per parent, then the commit's own mode and object name.
    const entry = fields[i]!.trim(), parents = /^:*/.exec(entry)![0].length, parts = entry.slice(parents).split(' '), path = fields[i + 1]!;
    const mode = parts[parents], blob = parts[2 * parents + 1];
    // 160000, a submodule's entry, names a commit, which holds no bytes here; 000000 a file that is removed.
    const kept = mode === '000000' ? [] : [mode === '160000' || !blob ? '' : blob];
    blobs.set(path, [...(blobs.get(path) ?? []), ...kept]);
  }
  return blobs;
}
// The commits of HEAD in project that origin's base lacks, as a push to branch sends them: base and pushed are the host's rules of those two
// branches. What a review, a check or the merge decides is judged on the pull request; a base that moved on is merged in before the merge.
// gitlab: the host is GitLab, whose approvals, threads, merge method and trains are settings of the project's merge requests, not of a push.
// asked: what the commits and the push must meet, for who makes them. A commit origin's pushed branch holds is named as pushed already:
// a new one cannot mend it. The host's limits on files hold for each commit pushed, own's for what the branch changes in all, as a squash lands it.
export function checkBranch(project: string, base: { name: string; rules: BranchRules }, pushed: { name: string; rules: BranchRules }, own: OwnBranchRules, gitlab = false): Checked & { asked: string[] } {
  const git = hookFreeGit(project);
  // own's linear history is of the branch merged into: a merge commit on the pushed one lands squashed.
  const onto = inForce(base.rules, own), here = inForce(pushed.rules, own), none = noRules();
  const hosts = inForce(gitlab ? { ...pushed.rules, approvals: none.approvals, resolvedThreads: none.resolvedThreads, linearHistory: none.linearHistory, queue: none.queue } : pushed.rules, { off: own.off, add: {} });
  const both = joined({ signedCommits: onto.signedCommits, commitPattern: onto.commitPattern }, { signedCommits: here.signedCommits, commitPattern: here.commitPattern });
  const linear = hosts.linearHistory || (onto.linearHistory && (pushed.name === base.name || landsAll(onto))), limits = here.pathLimits;
  const asked = [
    ...(both.signedCommits ? ['signedCommits: each commit is signed, a merge commit too'] : []),
    ...(linear ? ['linearHistory: no merge commit'] : []),
    ...(both.commitPattern ?? []).map((p) => `commitPattern: each commit message ${wanted(p)}`),
    ...here.branchPattern.map((p) => `branchPattern: the branch name ${wanted(p)}`),
    ...limits.paths.map((glob) => `pathLimits: no file at ${glob}`),
    ...limits.extensions.map((e) => `pathLimits: no file that ends in ${ending(e)}`),
    ...(limits.maxPathLength === null ? [] : [`pathLimits: no path longer than ${limits.maxPathLength} characters`]),
    ...(limits.maxFileSize === null ? [] : [`pathLimits: no file larger than ${limits.maxFileSize} bytes`]),
    ...(here.noForcePush ? ['noForcePush: no forced push'] : []),
  ];
  const out = { asked, violations: [] as Violation[], unchecked: [...gaps(base.name, base.rules), ...(pushed.name === base.name ? [] : gaps(pushed.name, pushed.rules))] };
  const range = ['HEAD', `^refs/remotes/origin/${base.name}`], tip = git('for-each-ref', '--format=%(objectname)', `refs/remotes/origin/${pushed.name}`).trim();
  const fresh = tip && pushed.name !== base.name ? [...range, `^${tip}`] : range;
  const batch = hookFreeGitBatch(project), commits = commitsOf(batch, git('rev-list', ...range).split('\n').filter(Boolean));
  if (both.signedCommits) out.violations.push(...commits.filter((c) => !c.signed).map((c): Violation => ({ rule: 'signedCommits', at: short(c.sha), text: 'no signature', by: 'worker' })));
  patterns('commitPattern', both.commitPattern ?? [], commits.map((c) => ({ at: short(c.sha), text: c.message })), out);
  if (linear) out.violations.push(...merges(commits));
  patterns('branchPattern', here.branchPattern, [{ at: pushed.name, text: pushed.name }], out);
  const unpushed = new Set(git('rev-list', ...fresh).split('\n').filter(Boolean).map(short));
  for (const v of out.violations) if (['signedCommits', 'commitPattern', 'linearHistory'].includes(v.rule) && !unpushed.has(v.at)) v.text += PUSHED;
  const judge = (limits: BranchRules['pathLimits'], blobs: Map<string, string[]>) => {
    const names = limits.maxFileSize === null ? [] : [...new Set([...blobs.values()].flat().filter(Boolean))];
    const sizes = names.length ? batch(['cat-file', '--batch-check=%(objectsize)'], `${names.join('\n')}\n`).toString('utf8').split('\n') : [];
    const bytes = new Map(names.map((name, i) => {
      if (!/^\d+$/.test(sizes[i] ?? '')) throw new Error(`git holds no object ${name}`);
      return [name, Number(sizes[i])];
    }));
    files(limits, [...blobs.keys()], new Set([...blobs].filter(([, list]) => !list.length).map(([path]) => path)), (path) => Math.max(0, ...blobs.get(path)!.map((blob) => bytes.get(blob) ?? 0)), out);
  };
  if (hasLimits(hosts.pathLimits)) judge(hosts.pathLimits, changedFiles(git, ['log', ...fresh]));
  const added = inForce(none, { off: [], add: own.add }).pathLimits;
  if (hasLimits(added)) judge(added, changedFiles(git, ['diff', git('merge-base', `refs/remotes/origin/${base.name}`, 'HEAD').trim(), 'HEAD']));
  // What a host decides on a pull request it may ask of a push to this branch too, and refuse it.
  // shortcut: a rule that asks for a pull request and nothing more is not named, as BranchRules has no field for it; name it once it has one.
  const direct = [...(hosts.mergeMethods ? ['mergeMethods'] : []), ...(hosts.resolvedThreads ? ['resolvedThreads'] : []), ...(hosts.requiredChecks.length ? ['requiredChecks'] : []), ...(hosts.approvals ? ['approvals'] : []), ...asksFor(hosts), ...(hosts.queue ? ['the merge queue'] : [])];
  if (direct.length || pushed.name === base.name) out.unchecked.push(`a push to ${pushed.name} without a pull request, which the host may refuse${direct.length ? ` (${direct.join(', ')})` : ''}`);
  if (here.noForcePush) {
    if (tip && Number(git('rev-list', '--count', tip, '^HEAD'))) out.violations.push({ rule: 'noForcePush', at: pushed.name, text: `HEAD lacks commits of origin/${pushed.name}, so only a forced push takes it`, by: 'worker' });
  }
  return out;
}

// What ends the text of a violation in a commit the host holds already.
const PUSHED = ' (already pushed)';
const lineOf = (v: Violation) => `${v.rule} (${v.by}): ${v.at}: ${v.text}`;
const USAGE = 'usage: node branch-check.mts <pull request> [-R <owner/repo>] [--json] | --branch <name> [--base <branch>] [--refused] [-R <owner/repo>] [--json]';
// rules with those a refused push named.
export const withPushes = (rules: BranchRules, learned: PushRules): BranchRules => ({ ...rules, ...joined(rules, learned), noForcePush: rules.noForcePush || learned.noForcePush === true });
// The rules reads of repo that a check needs, with the provider's kept ones where its login can be read.
function rulesIn(repo: string) {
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
  // What a refused merge named counts too.
  const ownAt = (name: string) => (login === undefined ? own : withLearned(own, learnedBranchRules(provider, login, repo, name)));
  // The host's rules of the work branch name, with those a refused push to another work branch into base named.
  const pushedAt = (name: string, base: string) => (login === undefined || name === base ? rulesOf(name) : withPushes(rulesOf(name), learnedPushRules(provider, login, repo, base)));
  return { provider, project, rulesOf, ownAt, pushedAt };
}
// Pull request n of repo against the rules in force on its base.
export function checkedPull(repo: string, n: number): Checked {
  const { provider, rulesOf, ownAt } = rulesIn(repo);
  const found = provider.pullRequest(repo, n);
  return checkPull(provider, repo, found, rulesOf(found.baseRefName), ownAt(found.baseRefName));
}
function run(argv: string[]): number {
  let args: ReturnType<typeof parsed>;
  const parsed = () => parseArgs({ args: argv, allowPositionals: true, options: { repo: { type: 'string', short: 'R' }, base: { type: 'string' }, branch: { type: 'string' }, refused: { type: 'boolean' }, json: { type: 'boolean' } } });
  try { args = parsed(); } catch (e) { console.error(`${message(e)}\n${USAGE}`); return 2; }
  const { values: { repo: named, base: into, branch, refused, json }, positionals: [pr, ...rest] } = args;
  if (rest.length || (pr === undefined) === (branch === undefined) || (pr !== undefined && (!/^[1-9]\d*$/.test(pr) || into !== undefined || refused)) || (refused && process.stdin.isTTY) || (named !== undefined && !REPO_NAME.test(named)) || [into, branch].some((b) => b !== undefined && !BRANCH.test(b))) { console.error(USAGE); return 2; }
  const repo = named ?? originRepo(process.cwd());
  if (!repo) { console.error('the current folder has no origin that names a repository: give -R <owner/repo>'); return 2; }
  let checked: Checked & { asked?: string[]; refused?: string };
  if (pr !== undefined) checked = checkedPull(repo, Number(pr));
  else {
    const { project, rulesOf, ownAt, pushedAt } = rulesIn(repo);
    const base = into ?? project?.name;
    if (!base) throw new Error(`${repo} has no default branch: give --base <branch>`);
    const learned = refused ? learnPush(repo, branch!, base, readFileSync(0, 'utf8')) : undefined;
    checked = {
      ...(learned ? { refused: !learned.named.length ? 'names no rule that is kept' : `${learned.named.join(', ')}${learned.kept ? '' : ' (not kept: the state folder cannot be written)'}` } : {}),
      ...checkBranch(process.cwd(), { name: base, rules: rulesOf(base) }, { name: branch!, rules: pushedAt(branch!, base) }, ownAt(base), namesOf(repo).repository === 'gitlab'),
    };
  }
  if (json) console.log(printableJson({ repo, ...checked }, 2));
  else for (const line of [...(checked.refused === undefined ? [] : [`refused push: ${checked.refused}`]), ...(checked.asked ?? []).map((a) => `in force: ${a}`), ...checked.violations.map(lineOf), ...checked.unchecked.map((u) => `not checked: ${u}`)]) console.log(escaped(line));
  return checked.violations.length ? 1 : checked.unchecked.length ? 3 : 0;
}
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  logAt('info', (line) => console.error(line));
  try { process.exitCode = run(process.argv.slice(2)); } catch (e) { console.error(message(e)); process.exitCode = 2; }
}
