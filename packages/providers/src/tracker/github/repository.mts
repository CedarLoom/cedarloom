// The GitHub repository provider (packages/contracts/src/tracker.mts), through gh. It owns the gh runner (program lookup, environment and time limits)
// and the watcher's API budget, which the issue calls share: one rate gate and one count of the calls each poll makes. gh reads
// GH_HOST and GH_CONFIG_DIR from the environment, so a GitHub Enterprise host works as with gh alone.
import { isDeepStrictEqual } from 'node:util';
import { execFileSync } from 'node:child_process';
import { escaped, watcherEnv } from '@cedarloom/shared/child';
import { executable } from '@cedarloom/shared/git';
import { GITHUB_NAME, githubHost, githubOrigin, onGithub } from '@cedarloom/contracts/origins';
import { keep, RATE_LIMIT } from '@cedarloom/config/policy';
import { authorLogin, validLogin } from '@cedarloom/shared/precheck';
import { AGENT_LINE, byAgent } from '@cedarloom/shared/thread';
import { attributed, CHANGED, NODE } from './editors.mts';
import { pageReads, projectFacts } from './page-reads.mts';
import { type Command, readsAhead, unchanged } from './read-ahead.mts';
import { githubRuleChanges, repositoryFacts } from './rule-changes.mts';
import { githubRepositoryEvents } from './repository-events.mts';
import { REPOSITORY_GONE, visibilityOf } from '@cedarloom/contracts/names';
import { AFTER_LIMIT, hostPauses, type Pause, type Pauses } from '../pauses.mts';
import { firstHttps, noRules, statusDetail } from '@cedarloom/contracts/tracker';
import { NO_BRANCH_YET } from '@cedarloom/contracts/tracker-rules';
import type { AlertKind } from '@cedarloom/contracts/alerts';
import type { BranchRules, Check, CheckDetail, DefaultBranch, Etags, ListedPullRequest, MergeQueueRule, OpenPullRequest, OwnedRepository, Page, Post, PullRequest, PullRequestRef, QueueRemoval, RepositoryLinks, RepositoryProvider, RepositorySettings, Ruleset, Run, StoppedJob } from '@cedarloom/contracts/tracker';
type RunOptions = { program?: string; env?: () => NodeJS.ProcessEnv; cwd?: string; timeout?: number; maxBuffer?: number; stderr?: 'pipe' | 'inherit' | 'echo' };
// gh as an executable file in an absolute folder of PATH, undefined where none is: Windows looks for a bare name in the working folder first.
export const ghProgram = () => executable('gh');
// A runner of gh, found on each call unless program names it. 64 MB: a thousand pull requests with their bodies do not fit Node's
// default of 1 MB. Two minutes by default and SIGKILL, so a gh that hangs or ignores SIGTERM ends. env: the child's environment, by
// default the caller's, either as plain gives it. stderr echo: Node's own stdio, which shows gh's stderr and keeps it in the error, with stdin a pipe; a failed call throws with gh's status, stdout and stderr.
// The child's environment without GH_FORCE_TTY and CLICOLOR_FORCE, under which gh indents and colors what --jq prints, which parsed
// reads one line at a time.
const plain = (env?: () => NodeJS.ProcessEnv) => ({ ...(env ? env() : process.env), GH_FORCE_TTY: undefined, CLICOLOR_FORCE: undefined });
const commandOf = (options: RunOptions, args: string[], input?: string): Command => {
  const { program: file, env, stderr = 'pipe', ...limits } = options;
  const gh = file ?? ghProgram();
  if (!gh) throw new Error('gh is in no absolute folder of PATH');
  const stdio = stderr === 'echo' ? { input: input ?? '' } : { input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', stderr] as ('ignore' | 'pipe' | 'inherit')[] };
  return { file: gh, args, options: { ...stdio, encoding: 'utf8', env: plain(env), maxBuffer: 64 << 20, timeout: 120_000, killSignal: 'SIGKILL', windowsHide: true, ...limits } };
};
export const runner = (options: RunOptions = {}): Run => (args, input, ms) => {
  const command = commandOf(ms === undefined ? options : { ...options, timeout: Math.ceil(ms) }, args, input);
  return execFileSync(command.file, command.args, command.options) as string;
};

// A runner of gh for a script whose reads can go out several at once: ahead.read makes them, and an equal call then gets its answer.
// limits gives each call's; where it throws, no further read goes out ahead.
export const aheadRunner = (limits: () => RunOptions) => {
  const ahead = readsAhead((args) => commandOf(limits(), args), () => {});
  return Object.assign((args: string[], input?: string) => ahead.answer(args, input) ?? runner(limits())(args, input), { ahead });
};

// gh does not show the Retry-After header, so a rate limit waits GitHub's documented minimum, doubled for each limit in a row up to the
// hour a primary limit lasts at most.
const RATE_WAIT = 60_000;
const RATE_WAIT_MAX = 60 * 60_000;

// gh calls through run that, after a rate limit, make no GitHub call until the wait has passed; log gets one line per limit, and
// paused() says whether the wait still runs. A call that succeeds resets the wait. at: GitHub's host
// in pauses, which keeps the wait and any other hold on its calls. A call that runs beside others (read-ahead.mts) goes through enter,
// which throws while the wait runs, and says to left how it ended: those out when a limit comes count as one.
export function rateGate<A extends unknown[]>(run: (...args: A) => string, log: (line: string) => void, now: () => number = Date.now, at = () => 'GitHub', pauses: Pauses = new Map<string, Pause>()) {
  const until = () => pauses.get(at())?.until ?? 0;
  const paused = () => now() < until();
  const enter = () => { if (paused()) throw new Error(`GitHub calls paused until ${new Date(until()).toISOString()} ${pauses.get(at())?.why ?? AFTER_LIMIT}`); };
  const left = (e?: unknown) => {
    const last = pauses.get(at());
    if (last && now() < last.until) return;
    if (e === undefined) { if (last) pauses.delete(at()); return; }
    const first = String((e as { stderr?: unknown }).stderr || (e as Error).message).trim().split('\n')[0] ?? '';
    if (!RATE_LIMIT.test(first)) return;
    const wait = last?.wait === undefined ? RATE_WAIT : Math.min(last.wait * 2, RATE_WAIT_MAX), end = now() + wait;
    pauses.set(at(), { until: end, wait });
    log(`GitHub rate limit (${first}): no GitHub call until ${new Date(end).toISOString()}`);
  };
  const call = (...args: A) => {
    enter();
    let out: string;
    try { out = run(...args); } catch (e) { left(e); throw e; }
    left();
    return out;
  };
  return Object.assign(call, { paused, enter, left });
}

// The runner of a script run on its own, as gh is: 120 s, 64 MB, stdin a pipe, stderr shown.
export const standalone = (): Run => runner({ stderr: 'echo' });
// The watcher's runner: without the variables that point gh or git at another repository.
const OWN: RunOptions = { env: watcherEnv };
const free = runner(OWN);
// The GitHub calls of the running poll by kind: unchanged counts the REST calls GitHub answered 304, which its rate limit does not count.
// shortcut: gh's pr and issue commands count as one GraphQL call each, as gh makes most of them with one; count gh's own requests if that misleads.
export const calls = { rest: 0, graphql: 0, unchanged: 0 };
let warn = (line: string) => { console.error(line); };
// The line of each rate limit the budget meets goes to say from now on.
export const onRateLimit = (say: (line: string) => void) => { warn = say; };
// The watcher's one GitHub budget, for every gh call of its process: counted by kind and held by one rate gate. A rate_limit read,
// which GitHub does not count, passes uncounted while the gate holds.
const count = (args: string[]) => { calls[args[0] === 'pr' || args[0] === 'issue' || args[1] === 'graphql' ? 'graphql' : 'rest']++; };
const countUnchanged = (e?: unknown) => { if (unchanged(e)) calls.unchanged++; };
const gate = rateGate((args: string[], input?: string, ms?: number) => {
  count(args);
  try { return free(args, input, ms); } catch (e) { countUnchanged(e); throw e; }
}, (line) => warn(line), Date.now, githubHost, hostPauses);
// The reads made for several repositories at once, each let out by the gate and counted as any other call.
const isLimits = (args: string[]) => args[1] === 'rate_limit';
const ahead = readsAhead((args) => {
  if (!isLimits(args)) gate.enter();
  const command = commandOf(OWN, args);
  if (!isLimits(args)) count(args);
  return command;
}, (e, args) => { if (!isLimits(args)) { countUnchanged(e); gate.left(e); } });
// ahead: read makes the reads of several repositories, and beside those of one without holding the caller, whose answers the next equal calls get, until clear. While the gate holds, a
// call throws even where its answer is there, as a repository read in part would decide on it.
export const budget = Object.assign((args: string[], input?: string, ms?: number) => {
  if (isLimits(args)) return ahead.answer(args, input) ?? free(args, input, ms);
  return (ahead.planning() || !gate.paused() ? ahead.answer(args, input) : undefined) ?? gate(args, input, ms);
}, { ahead: { read: ahead.read, beside: ahead.beside, clear: ahead.clear } });

// Each line of a --paginate --jq that prints one JSON object per item.
export const parsed = <T,>(out: string) => out.split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
const listed = (out: string) => out.split('\n').filter(Boolean);
// The page size of a conditional read, GitHub's largest.
const PAGE = 100;
// The settings of repo. GitHub leaves out of its answers, or refuses with a 403, what the login may not read, and answers 404 for a switch that is
// off, as it does to a login without Administration read (https://docs.github.com/en/rest/repos/repos), so a 404 counts for an admin alone.
function githubSettings(gh: (...args: string[]) => string, repo: string): RepositorySettings {
  const shown = repositoryFacts(gh, repo);
  // What jq gives on every page. In a list, as gh prints a null as nothing, like the empty answer of a switch that is on.
  const read = (path: string, jq: string, missing: false | null): unknown[] | null => {
    try { const out = gh('api', path, '--paginate', '--jq', `[${jq}]`).trim(); return out ? out.split('\n').flatMap((page) => JSON.parse(page) as unknown[]) : [true]; } catch (e) {
      const why = String((e as { stderr?: string }).stderr ?? '');
      if (/HTTP 404/.test(why)) return missing === null ? null : [missing];
      if (/HTTP 403/.test(why) && !RATE_LIMIT.test(why)) return null;
      throw e;
    }
  };
  const off = shown.admin ? false : null, flag = (path: string, jq: string, missing: false | null = null) => { const value = read(path, jq, missing)?.[0]; return typeof value === 'boolean' ? value : null; };
  // GitHub leaves a feature the repository's plan lacks out of the block.
  const secured = (name: string, feature: string): RepositorySettings => (shown.security === null ? { [name]: null } : { [name]: shown.security[feature] ? shown.security[feature].status === 'enabled' : 'plan' });
  const environments = read(`repos/${repo}/environments?per_page=100`, '.environments[] | .deployment_branch_policy != null', null);
  return {
    immutableReleases: flag(`repos/${repo}/immutable-releases`, '.enabled', off),
    autoMerge: shown.autoMerge, deleteMergedBranches: shown.deletes,
    dependencyAlerts: flag(`repos/${repo}/vulnerability-alerts`, '.', off),
    ...secured('dependencyUpdates', 'dependabot_security_updates'), ...secured('secretScanning', 'secret_scanning'), ...secured('pushProtection', 'secret_scanning_push_protection'),
    pinnedActions: flag(`repos/${repo}/actions/permissions`, '.sha_pinning_required'),
    ...(environments?.length === 0 ? {} : { limitedEnvironments: environments && environments.every(Boolean) }),
    ...(shown.org === null ? {} : { keptIssues: flag(`orgs/${shown.org}`, 'if .members_can_delete_issues == null then null else (.members_can_delete_issues | not) end') }),
  };
}

// The ETag and --jq output of each conditional read, by its path and filter.
const answers: Etags = new Map();
// Each line of a GET of path through --jq jq, as parsed gives it, by a conditional request: it sends the ETag of its last answer, and
// a 304, which GitHub's rate limit does not count, reuses that answer. A full page is read again with --paginate and not kept: a 304
// of the first page says nothing of the next, where a new item of these oldest-first lists lands. An answer that is an object, such
// as a list of workflow runs, is one page: its length counts its keys. newest: a newest-first list, of which the first page alone is
// read, as what follows it is older. kept: the answers to use in place of this process's.
export function conditional<T>(run: Run, path: string, jq: string, newest = false, kept = answers): T[] {
  const url = `${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}`;
  const key = `${url} ${jq}`;
  const known = kept.get(key);
  let out: string;
  try {
    // The page's length first, then the filter's lines.
    out = run(['api', '-i', ...(known ? ['-H', `If-None-Match: ${known.etag}`] : []), url, '--jq', `length, (${jq})`]);
  } catch (e) {
    // With --jq, gh fails on the empty body of a 304 and prints its status line on stdout.
    if (!known || !unchanged(e)) throw e;
    return parsed<T>(keep(kept, key, known).out);
  }
  const split = /\r?\n\r?\n/.exec(out);
  const head = split ? out.slice(0, split.index) : out;
  const [length = '', ...items] = (split ? out.slice(split.index + split[0].length) : '').split('\n');
  if (!newest && Number(length) >= PAGE) {
    kept.delete(key);
    return parsed<T>(run(['api', '--paginate', url, '--jq', jq]));
  }
  const body = items.join('\n');
  const etag = /^etag:[ \t]*(\S.*?)[ \t]*$/im.exec(head)?.[1];
  if (etag) keep(kept, key, { etag, out: body });
  else kept.delete(key);
  return parsed<T>(body);
}

// A rule of GitHub's branch rules read (https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch), with the ruleset it comes from.
type GhRule = { type: string; ruleset_id?: number; parameters?: Record<string, unknown> };
// Classic branch protection (https://docs.github.com/en/rest/branches/branch-protection#get-branch-protection), the parts read.
type Classic = {
  required_signatures?: { enabled?: boolean }; required_linear_history?: { enabled?: boolean }; allow_force_pushes?: { enabled?: boolean };
  allow_deletions?: { enabled?: boolean }; required_conversation_resolution?: { enabled?: boolean }; required_status_checks?: { strict?: boolean };
  required_pull_request_reviews?: { required_approving_review_count?: number; require_code_owner_reviews?: boolean; require_last_push_approval?: boolean; dismiss_stale_reviews?: boolean };
};
// A merge queue rule's merge_method (MERGE, SQUASH, REBASE) as the contract's method, null for any other value.
const mergeMethodOf = (m: unknown): MergeQueueRule['method'] => ((['merge', 'squash', 'rebase'] as const).find((x) => x === String(m).toLowerCase()) ?? null);
const status = (e: unknown) => String((e as { stderr?: unknown }).stderr ?? (e as Error).message ?? '');
const MB = 1024 * 1024;
// The rules branch enforces on the authenticated identity, by its rulesets and classic branch protection, each read by a conditional
// request. A ruleset the identity is exempt from adds no rule, as GitHub does not evaluate it for that identity. A ruleset it may
// always bypass adds its rules, as a merge without a bypass (the watcher's) must meet them, is named in bypassed, and what only it
// asks is named in bypassable. A ruleset
// deleted while read, or one the identity may not read, adds its rules. Classic
// protection needs Administration read: without it the read names the gap in unread and keeps the required checks the branch read shows. For a branch
// GitHub does not have yet it shows none of a classic pattern that covers the name, which is the same gap.
// without: the rulesets to leave out beside the exempt ones, which tells what holds past a bypass.
function githubBranchRules(read: <T>(path: string, jq: string) => T[], repo: string, branch: string, without = new Set<number>()): BranchRules {
  const at = `repos/${repo}/branches/${encodeURIComponent(branch)}`;
  const r = noRules();
  const all = read<GhRule>(`repos/${repo}/rules/branches/${encodeURIComponent(branch)}`, '.[]');
  const exempt = new Set(without), always = new Set<number>();
  for (const id of new Set(all.flatMap((x) => x.ruleset_id ?? []))) {
    let set: { name: string; bypass: string | null } | undefined;
    try { [set] = read(`repos/${repo}/rulesets/${id}`, '{name, bypass: .current_user_can_bypass}'); } catch (e) {
      if (!/HTTP 40[34]/.test(status(e)) || RATE_LIMIT.test(status(e))) throw e;
    }
    if (set?.bypass === 'exempt') exempt.add(id);
    if (set?.bypass === 'always' && !without.has(id)) { r.bypassed.push(set.name); always.add(id); }
  }
  const methods = (list: string[]) => { r.mergeMethods = (r.mergeMethods ?? ['merge', 'squash', 'rebase']).filter((m) => list.includes(m)); };
  const reviews = (approvals = 0, codeOwners = false, lastPush = false, threads = false, stale = false) => {
    r.approvals = Math.max(r.approvals, approvals);
    r.codeOwners ||= codeOwners; r.lastPushApproval ||= lastPush; r.resolvedThreads ||= threads; r.staleApprovals ||= stale;
  };
  // An app id above 0 binds the check to that app; null and -1 (classic protection's "any source") bind none.
  const bind = (check: string, app?: number | null) => { if (app != null && app > 0 && !r.bound.some((b) => b.check === check && b.app === app)) r.bound.push({ check, app }); };
  const least = (a: number | null, b: number) => (a === null ? b : Math.min(a, b));
  for (const { type, ruleset_id, parameters: p = {} } of all) {
    if (ruleset_id !== undefined && exempt.has(ruleset_id)) continue;
    // BranchRules holds no files a push rule lets through, so such a rule counts as one without a field.
    if (Array.isArray(p['ignored_file_paths']) && p['ignored_file_paths'].length) { r.other.push(`${type} with ignored_file_paths`); continue; }
    const pattern = () => ({ operator: p['operator'] as BranchRules['commitPattern'][number]['operator'], pattern: String(p['pattern']), negate: p['negate'] === true });
    switch (type) {
      case 'required_signatures': r.signedCommits = true; break;
      case 'required_linear_history': r.linearHistory = true; break;
      case 'non_fast_forward': r.noForcePush = true; break;
      case 'deletion': r.noDeletion = true; break;
      case 'merge_queue': r.queue = { kind: 'queue', method: mergeMethodOf(p['merge_method']), groupSize: Number(p['max_entries_to_merge']) || null, timeoutMinutes: Number(p['check_response_timeout_minutes']) || null }; break;
      case 'required_status_checks':
        r.upToDate ||= p['strict_required_status_checks_policy'] === true;
        for (const c of (p['required_status_checks'] ?? []) as { context: string; integration_id?: number | null }[]) { r.requiredChecks.push(c.context); bind(c.context, c.integration_id); }
        break;
      case 'commit_message_pattern': r.commitPattern.push(pattern()); break;
      case 'branch_name_pattern': r.branchPattern.push(pattern()); break;
      case 'file_path_restriction': r.pathLimits.paths.push(...(p['restricted_file_paths'] as string[] ?? [])); break;
      case 'file_extension_restriction': r.pathLimits.extensions.push(...(p['restricted_file_extensions'] as string[] ?? [])); break;
      case 'max_file_path_length': r.pathLimits.maxPathLength = least(r.pathLimits.maxPathLength, Number(p['max_file_path_length'])); break;
      case 'max_file_size': r.pathLimits.maxFileSize = least(r.pathLimits.maxFileSize, Number(p['max_file_size']) * MB); break;
      case 'pull_request': {
        for (const x of (p['required_reviewers'] ?? []) as { file_patterns: string[]; reviewer: { id: number; type: string } }[]) if (x.reviewer.type === 'Team') r.requiredReviewers.push({ patterns: x.file_patterns, team: x.reviewer.id });
        reviews(Number(p['required_approving_review_count'] ?? 0), p['require_code_owner_review'] === true, p['require_last_push_approval'] === true, p['required_review_thread_resolution'] === true, p['dismiss_stale_reviews_on_push'] === true);
        if (Array.isArray(p['allowed_merge_methods'])) methods(p['allowed_merge_methods'] as string[]);
        break;
      }
      default: r.other.push(type);
    }
  }
  // The branch read shows classic protection's required checks to anyone who reads the repository; enforcement off requires none.
  let branchRead: { protected: boolean; checks: { enforcement_level?: string; contexts?: string[]; checks?: { context: string; app_id?: number | null }[] } } | undefined;
  try { [branchRead] = read(at, '{protected, checks: (.protection.required_status_checks // {})}'); } catch (e) {
    if (!/Branch not found/.test(status(e))) throw e;
    r.unread.push(NO_BRANCH_YET);
  }
  const { protected: guarded = false, checks = {} } = branchRead ?? {};
  if (checks.enforcement_level !== 'off') {
    r.requiredChecks.push(...checks.contexts ?? []);
    for (const c of checks.checks ?? []) bind(c.context, c.app_id);
  }
  if (guarded) {
    let c: Classic | undefined;
    // 404 "Branch not protected": rulesets alone protect it.
    try { [c] = read<Classic>(`${at}/protection`, '.'); } catch (e) {
      if (/HTTP 403|HTTP 404/.test(status(e)) && !/Branch not protected/.test(status(e)) && !RATE_LIMIT.test(status(e))) r.unread.push('classic branch protection');
      else if (!/Branch not protected/.test(status(e))) throw e;
    }
    if (c) {
      r.signedCommits ||= c.required_signatures?.enabled === true;
      r.linearHistory ||= c.required_linear_history?.enabled === true;
      r.noForcePush ||= c.allow_force_pushes?.enabled === false;
      r.noDeletion ||= c.allow_deletions?.enabled === false;
      r.upToDate ||= c.required_status_checks?.strict === true;
      const v = c.required_pull_request_reviews;
      reviews(v?.required_approving_review_count ?? 0, v?.require_code_owner_reviews === true, v?.require_last_push_approval === true, c.required_conversation_resolution?.enabled === true, v?.dismiss_stale_reviews === true);
    }
  }
  r.requiredChecks = [...new Set(r.requiredChecks)];
  r.other = [...new Set(r.other)];
  if (always.size) {
    const held = githubBranchRules(read, repo, branch, always);
    r.bypassable = (Object.keys(held) as (keyof BranchRules)[]).filter((k) => k !== 'bypassed' && k !== 'bypassable' && !isDeepStrictEqual(r[k], held[k]));
  }
  return r;
}

const THREADS = 'query($owner: String!, $name: String!, $n: Int!, $endCursor: String) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviewThreads(first: 100, after: $endCursor) { nodes { id isResolved isOutdated path line diffSide comments(first: 1) { nodes { fullDatabaseId author { __typename login } url body } } newest: comments(last: 1) { totalCount nodes { author { __typename login } body } } } pageInfo { hasNextPage endCursor } } } } }';
// One JSON line per unresolved thread; a bot author gets its <slug>[bot] login, as trustedAuthors names it. answeredBy: the login of
// its last reply where that reply carries the agent line (a bot's as <slug>[bot]), else null.
const UNRESOLVED = `.data.repository.pullRequest.reviewThreads.nodes[] | select(.isResolved | not) | .comments.nodes[0] as $c | .newest as $r | {id, comment: ($c.fullDatabaseId // null), path: (.path // ""), line} + (if .diffSide == "LEFT" then {left: true} else {} end) + {outdated: .isOutdated, author: (if $c.author.__typename == "Bot" then "\\($c.author.login)[bot]" else $c.author.login end), bot: ($c.author.__typename == "Bot"), url: ($c.url // ""), body: ($c.body // ""), answeredBy: (if $r.totalCount > 1 and (($r.nodes[0].body // "") | split("\\n") | any(.[]; gsub("^\\\\s+|\\\\s+$"; "") == ${JSON.stringify(AGENT_LINE)})) then (if $r.nodes[0].author.__typename == "Bot" then "\\($r.nodes[0].author.login)[bot]" else ($r.nodes[0].author.login // null) end) else null end)}`;
const RESOLVE = 'mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }';
// A check context of the GraphQL API: a check run, or a commit status (context), and that check in the contract's shape. A status is
// pending while PENDING or EXPECTED, else completed with its state as conclusion (SUCCESS, FAILURE, ERROR).
type Context = { name?: string; status?: string; conclusion?: string | null; startedAt?: string | null; completedAt?: string | null; detailsUrl?: string | null; checkSuite?: { app?: { slug: string; databaseId: number | null } | null; workflowRun: { databaseId: number; workflow: { name: string } } | null } | null; context?: string; state?: string; createdAt?: string; targetUrl?: string | null; creator?: { kind: string; login: string } | null };
const CONTEXT = '... on CheckRun { name status conclusion startedAt completedAt detailsUrl checkSuite { app { slug databaseId } workflowRun { databaseId workflow { name } } } } ... on StatusContext { context state createdAt targetUrl creator { kind: __typename login } }';
const checkOf = (c: Context): Check => {
  if (c.context !== undefined) {
    const pending = ['PENDING', 'EXPECTED'].includes(c.state ?? '');
    return { name: c.context, workflow: null, state: pending ? 'pending' : 'completed', conclusion: pending ? null : c.state ?? null, runId: null, startedAt: c.createdAt ?? '', completedAt: '', url: c.targetUrl ?? '', by: !c.creator ? null : c.creator.kind === 'Bot' ? `app/${c.creator.login}` : c.creator.login };
  }
  const done = c.status === 'COMPLETED';
  const run = c.checkSuite?.workflowRun;
  // databaseId may be null: the run's id then comes from its details URL, so ownChecks still asks which repository's head it ran on.
  const link = githubLinks.parseWebUrl(c.detailsUrl ?? '');
  return { name: c.name ?? '', workflow: run?.workflow.name ?? '', state: done ? 'completed' : 'pending', conclusion: done ? c.conclusion ?? null : null, runId: run?.databaseId ?? (link?.kind === 'run' ? link.number : null), startedAt: c.startedAt ?? '', completedAt: c.completedAt ?? '', url: c.detailsUrl ?? '', by: c.checkSuite?.app ? `app/${c.checkSuite.app.slug}` : null, ...(c.checkSuite?.app?.databaseId ? { appId: c.checkSuite.app.databaseId } : {}) };
};
// A check context with what its service says of it.
type Detailed = Context & { title?: string | null; summary?: string | null; text?: string | null; annotations?: { nodes: { path: string; location: { start: { line: number } }; title: string | null; message: string }[] } | null; description?: string | null };
const DETAILED = `${CONTEXT} ... on CheckRun { title summary text annotations(first: 20) { nodes { path location { start { line } } title message } } } ... on StatusContext { description }`;
const detailOf = (c: Detailed): CheckDetail => (c.context !== undefined ? statusDetail(checkOf(c), c.description) : {
  ...checkOf(c), title: c.title ?? '', summary: c.summary ?? '', text: c.text ?? '',
  annotations: (c.annotations?.nodes ?? []).map((a) => `${a.path}:${a.location.start.line}: ${a.title ? `${a.title}: ` : ''}${a.message}`),
});
const CONTEXTS = (context: string) => `query($owner: String!, $name: String!, $oid: GitObjectID!, $endCursor: String) { repository(owner: $owner, name: $name) { object(oid: $oid) { ... on Commit { statusCheckRollup { contexts(first: 100, after: $endCursor) { nodes { ${context} } pageInfo { hasNextPage endCursor } } } } } } }`;
// shortcut: 20 pull requests and the first 100 checks of each; read more once a check that runs on pull requests only now and then (a path filter) goes uncounted.
const PR_CHECKS = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { pullRequests(states: [OPEN, MERGED], first: 20, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { ${CONTEXT} } } } } } } } } } }`;
// A deployment a newer one of its environment replaced has the latest status INACTIVE.
const DEPLOYMENTS = 'query($owner: String!, $name: String!, $oid: GitObjectID!) { repository(owner: $owner, name: $name) { object(oid: $oid) { ... on Commit { deployments(first: 100, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { latestStatus { state environmentUrl } } } } } } }';
const HEAD_QUERY = 'query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { target { oid } } } }';
// An owner's own repositories, paged; ownerAffiliations keeps out a user's repositories of others it collaborates on.
const DISCOVER = 'query($owner: String!, $endCursor: String) { repositoryOwner(login: $owner) { repositories(first: 100, after: $endCursor, ownerAffiliations: [OWNER]) { nodes { nameWithOwner isArchived isFork viewerPermission } pageInfo { hasNextPage endCursor } } } }';
// The default branch, its newest commit's check rollup state, its newest 100 commits' authors' emails and the files of paths at its
// head (HEAD).
const BRANCH_QUERY = (paths: string[]) => `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { isArchived defaultBranchRef { name target { ... on Commit { oid statusCheckRollup { state } history(first: 100) { nodes { oid author { email } } } } } } ${paths.map((path, i) => `f${i}: object(expression: ${JSON.stringify(`HEAD:${path}`)}) { ... on Blob { text isTruncated } }`).join(' ')} } }`;
type Blob = { text?: string | null; isTruncated?: boolean } | null;
type Branch = Record<string, Blob> & { isArchived?: boolean; defaultBranchRef?: { name: string; target?: { oid?: string; statusCheckRollup?: { state: string } | null; history?: { nodes: { oid: string; author: { email: string | null } | null }[] } } | null } | null };
// The fields of an open pull request, and that pull request as gh pr list prints it: gh names a GitHub App author app/<slug> and an
// empty review decision "".
const PR_NODE = `number url title author { kind: __typename login } headRefName headRefOid baseRefName isDraft isCrossRepository labels(first: 100) { nodes { name } } mergeable mergeStateStatus reviewDecision createdAt updatedAt changedFiles files(first: 100) { nodes { path } } commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100) { nodes { ${CONTEXT} } } } } } }`;
type PrNode = Omit<OpenPullRequest, 'author' | 'labels' | 'reviewDecision' | 'checks'> & { author: { kind: string; login: string } | null; labels: { nodes: { name: string }[] }; reviewDecision: string | null; changedFiles: number; files: { nodes: { path: string }[] } | null; commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: Context[] } } | null } }[] } };
const listedPr = ({ author, labels, reviewDecision, files, commits, ...pr }: PrNode): ListedPullRequest => ({
  ...pr, author: author && { login: author.kind === 'Bot' ? `app/${author.login}` : author.login }, labels: labels.nodes, reviewDecision: reviewDecision ?? '', files: files?.nodes ?? [],
  checks: (commits.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? []).map(checkOf),
});
// Whether gh failed because GitHub finds no such repository.
const gone = (e: unknown) => /Could not resolve to a Repository/.test(String((e as { stderr?: unknown }).stderr || (e as Error).message));
// The answer to a read of several repositories of which GitHub finds some no more, null for each of those: gh exits 1 on it, though its data
// holds the others. Any other failure is thrown as gh gave it.
const othersOf = (e: unknown): Heads => {
  let doc: { data?: Heads | null; errors?: { type?: string; path?: unknown[] }[] };
  try { doc = JSON.parse(String((e as { stdout?: unknown }).stdout ?? '')) as typeof doc; } catch { throw e; }
  if (!doc.data || !doc.errors?.length || !doc.errors.every(({ type, path }) => type === 'NOT_FOUND' && path?.length === 1)) throw e;
  return doc.data;
};
type Heads = Record<string, { isArchived?: boolean; pullRequests?: { totalCount?: number; nodes?: PrNode[] }; defaultBranchRef: { target: { oid?: string; statusCheckRollup?: { state: string } | null } | null } | null } | null>;
// What a digest compares: head, state, draft, merge conflict, reviews, the last update and the count of check runs and statuses in
// each state, so a check that completes changes it while the rollup stays pending.
const DIGEST = 'headRefOid state isDraft mergeable updatedAt reviews { totalCount } commits(last: 1) { nodes { commit { statusCheckRollup { state contexts(first: 1) { checkRunCountsByState { state count } statusContextCountsByState { state count } } } } } }';
// The gh pr list fields of ListedPullRequest, and a check as gh prints it in a statusCheckRollup, in the contract's shape: a check
// run's run comes from its link.
const PR_LIST = 'number,url,title,author,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository,labels,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,createdAt,updatedAt,files,changedFiles';
type Rollup = { __typename?: string; name?: string; workflowName?: string; status?: string; conclusion?: string | null; startedAt?: string; completedAt?: string; detailsUrl?: string; context?: string; state?: string; targetUrl?: string };
const rolledUp = (c: Rollup): Check => {
  if (c.context !== undefined) return checkOf({ context: c.context, state: c.state ?? '', createdAt: c.startedAt ?? '', targetUrl: c.targetUrl ?? '' });
  const run = githubLinks.parseWebUrl(c.detailsUrl ?? '');
  return { ...checkOf({ name: c.name ?? '', status: c.status ?? '', conclusion: c.conclusion ?? null, startedAt: c.startedAt ?? '', completedAt: c.completedAt ?? '', detailsUrl: c.detailsUrl ?? '' }), workflow: c.workflowName ?? '', runId: run?.kind === 'run' ? run.number : null };
};
// Conclusions of an ended check that gh pr checks files under the pending bucket: neither runs again.
const ENDED = new Set(['STARTUP_FAILURE', 'STALE']);
// The conclusion of a gh pr checks bucket, for a check whose state gh leaves empty.
const BUCKETS: Record<string, string> = { pass: 'SUCCESS', skipping: 'SKIPPED', cancel: 'CANCELLED', fail: 'FAILURE' };
// The gh pr view fields of PullRequest.
const PR_VIEW = 'number,url,state,title,author,body,headRefName,headRefOid,baseRefName,isDraft,isCrossRepository,labels,mergeStateStatus,reviewDecision,autoMergeRequest,createdAt,closedAt,mergedAt,mergeCommit';
// gh fills {owner} and {repo} from the current folder's repository.
const HERE = '{owner}/{repo}';
const ownerName = (repo: string) => { const [owner = '', name = ''] = repo.split('/'); return { owner, name }; };
// A REST ruleset as a Ruleset, and a REST workflow run as a CiRun.
const RULESET = '{target: (.target // "branch"), active: (.enforcement == "active"), bypassed: (.current_user_can_bypass == "always" or .current_user_can_bypass == "exempt"), include: (.conditions.ref_name.include // []), exclude: (.conditions.ref_name.exclude // []), rules: [.rules[]?.type], bypass: (if .bypass_actors == null then null else [.bypass_actors[] | {kind: .actor_type, id: .actor_id}] end)}';
const RUN = '{id, name, path, workflowId: .workflow_id, event, status, conclusion, attempt: .run_attempt, headSha: .head_sha, headRepository: (.head_repository.full_name // null), createdAt: .created_at, updatedAt: .updated_at, url: .html_url}';
// Each alert kind's REST path and query for its open alerts; hide_secret keeps the secret itself out of GitHub's answer.
const ALERTS: Record<AlertKind, string> = { dependabot: 'dependabot/alerts?state=open', 'code-scanning': 'code-scanning/alerts?state=open', 'secret-scanning': 'secret-scanning/alerts?state=open&hide_secret=true' };
// What Dependabot did for each open alert.
const UPDATES_QUERY = 'query($owner: String!, $name: String!, $endCursor: String) { repository(owner: $owner, name: $name) { vulnerabilityAlerts(first: 100, after: $endCursor, states: OPEN) { pageInfo { hasNextPage endCursor } nodes { number dependabotUpdate { error { errorType } pullRequest { number state closedAt } } } } } }';
type UpdateNode = { number: number; dependabotUpdate: { error: { errorType: string } | null; pullRequest: { number: number; state: string; closedAt: string | null } | null } | null };
// A REST review or comment as a Post without its editors, its time from at. REST says of no review whether it was edited, so one with a text may be.
const POST = (at: string) => `{author: .user.login, association: .author_association, body: (.body // ""), at: ${at}, url: .html_url}`;
// The path of a pull request's reviews or review comments, and of its comments or events, which GitHub keeps on the issue of its number.
// A branch, owner:branch or SHA as a part of a path: its slashes stay.
const refPath = (ref: string) => ref.split('/').map(encodeURIComponent).join('/');
const TEXTS = (repo: string, n: number, list: string) => `repos/${repo}/pulls/${n}/${list}`;
const ISSUE_TEXTS = (repo: string, n: number, list: string) => `repos/${repo}/issues/${n}/${list}`;

// A page's path below its repository.
const path = (page: Page) => {
  switch (page.kind) {
    case 'issue': return `issues/${page.number}`;
    case 'pullRequest': return `pull/${page.number}`;
    case 'run': return `actions/runs/${page.number}`;
    case 'commit': return `commit/${page.sha}`;
    case 'checks': return `commit/${page.sha}/checks`;
    case 'alert': return `security/${page.alert}/${page.number}`;
    case 'rules': return 'settings/rules';
    case 'settings': return 'settings';
  }
};

// GitHub's links on gh's host. A repository is owner/repo.
export const githubLinks: RepositoryLinks = {
  webUrl: (repo, page) => `https://${githubHost()}/${repo}/${path(page)}`,
  cloneUrl: (repo) => `https://${githubHost()}/${repo}.git`,
  origin: () => `https://${githubHost()}`,
  closingLine: (repo, n) => `Closes ${repo}#${n}`,
  parseRepository: githubOrigin,
  parseWebUrl: (url) => {
    const [, at = '', repo = '', path, n, run] = /^https:\/\/([^/?#\\@]+)\/([^/?#]+\/[^/?#]+)\/(?:(issues|pull)\/([1-9][0-9]{0,15})$|actions\/runs\/([1-9][0-9]{0,15})(?:[/?#]|$))/.exec(url) ?? [];
    if (!onGithub(at) || !GITHUB_NAME.test(repo)) return undefined;
    const found = Number(n ?? run);
    if (!Number.isSafeInteger(found)) return undefined;
    return { repo, kind: path === 'pull' ? 'pullRequest' : path === 'issues' ? 'issue' : 'run', number: found };
  },
};

// The merge queue queries: whether a pull request's base requires one, whether it is queued and why the queue
// last took the pull request out (RemovedFromMergeQueueEvent, whose beforeCommit is the merge group's head) or whether it stands at the front or was put there,
// and its head once enqueued.
const QUEUE = 'query($owner: String!, $name: String!, $n: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $n) { isMergeQueueEnabled isInMergeQueue mergeQueueEntry { jump position } timelineItems(last: 1, itemTypes: [REMOVED_FROM_MERGE_QUEUE_EVENT]) { nodes { ... on RemovedFromMergeQueueEvent { reason createdAt beforeCommit { oid } } } } } } }';
const ENQUEUE = 'mutation($id: ID!, $head: GitObjectID!, $jump: Boolean!) { enqueuePullRequest(input: { pullRequestId: $id, expectedHeadOid: $head, jump: $jump }) { mergeQueueEntry { pullRequest { headRefOid } } } }';
// GitHub's stacked pull request calls take this API version (https://docs.github.com/en/rest/pulls/stacks).
const STACKS_API = 'X-GitHub-Api-Version: 2026-03-10';
const DEQUEUE = 'mutation($id: ID!) { dequeuePullRequest(input: { id: $id }) { clientMutationId } }';

// The provider over run, a runner or the budget.
export const github = (run: Run): RepositoryProvider => {
  const gh = (...args: string[]) => run(args);
  const graphql = (query: string, variables: Record<string, string | number | boolean> = {}, read: { paginate?: boolean; jq?: string } = {}) => gh('api', 'graphql', ...(read.paginate ? ['--paginate'] : []), '-f', `query=${query}`,
    ...Object.entries(variables).flatMap(([k, v]) => [typeof v === 'string' ? '-f' : '-F', `${k}=${v}`]), ...(read.jq === undefined ? [] : ['--jq', read.jq]));
  const contexts = <T,>(repo: string, sha: string, context: string) => parsed<T>(graphql(CONTEXTS(context), { ...ownerName(repo), oid: sha }, { paginate: true, jq: '.data.repository.object.statusCheckRollup // empty | .contexts.nodes[]' }));
  const nodeId = (repo: string, n: number) => gh('pr', 'view', String(n), '-R', repo, '--json', 'id', '--jq', '.id').trim();
  const texts = <T,>(path: string, jq: string, cached: boolean) => (cached ? conditional<T>(run, path, jq) : parsed<T>(gh('api', path, '--paginate', '--jq', jq)));
  const posts = <T extends Post,>(path: string, jq: string, cached: boolean) => attributed(gh, texts<Omit<T, 'editors'> & { node: string; edited: boolean }>(path, jq, cached)) as unknown as T[];
  const dismiss = (repo: string, n: number, id: number | string, why: string) => { gh('api', '-X', 'PUT', `${TEXTS(repo, n, 'reviews')}/${id}/dismissals`, '-f', `message=${why}`, '-f', 'event=DISMISS', '--silent'); };
  const provider: RepositoryProvider = {
    ...githubLinks,
    login: () => gh('api', 'user', '--jq', '.login').trim(),
    account: (of) => {
      if (of && !validLogin(of.login)) throw new Error('no login of an account');
      const { id, login } = JSON.parse(gh('api', of ? `users/${of.login}` : 'user', '--jq', '{id, login}')) as { id: number; login: string };
      return { host: githubHost(), id: String(id), login };
    },
    viewerPermission: (repo) => gh('repo', 'view', repo, '--json', 'viewerPermission', '--jq', '.viewerPermission').trim(),
    permission: (repo, login) => {
      if (!validLogin(login)) return 'none';
      try {
        return (JSON.parse(gh('api', `repos/${repo}/collaborators/${encodeURIComponent(login)}/permission`)) as { permission: string }).permission;
      } catch (error) {
        if (/is not a user \(HTTP 404\)/.test(String((error as { stderr?: unknown }).stderr ?? ''))) return 'none';
        throw error;
      }
    },
    admins: (repo) => listed(gh('api', '--paginate', `repos/${repo}/collaborators?permission=admin&per_page=100`, '--jq', '.[].login')),
    teamMembers: (org, team) => listed(gh('api', `orgs/${org}/teams/${team}/members`, '--paginate', '--jq', '.[].login')),
    teamSlug: (orgId, team) => gh('api', `organizations/${orgId}/team/${team}`, '--jq', '.slug').trim(),
    ownerAccount: (repo) => JSON.parse(gh('api', `repos/${repo}`, '--jq', '{type: .owner.type, id: .owner.id}')) as { type: string; id: number },
    rateLimits: () => JSON.parse(gh('api', 'rate_limit', '--jq', '.resources | {core, graphql}')) as ReturnType<RepositoryProvider['rateLimits']>,

    repository: (repo) => { const { admin, defaultBranch } = repositoryFacts(gh, repo); return { admin, defaultBranch }; },
    // newest: the answer is one object, whose many keys are no full page.
    visibility: (repo) => visibilityOf(conditional<string>(run, `repos/${repo}`, '.visibility | tojson', true)[0]),
    // The list names each ruleset; its conditions and rules come with the ruleset alone.
    // A ruleset deleted between the list and its read answers 404 and protects nothing; any other failed read throws.
    rulesets: (repo) => listed(gh('api', '--paginate', `repos/${repo}/rulesets`, '--jq', '.[].id')).flatMap((id): Ruleset[] => {
      try {
        return [JSON.parse(gh('api', `repos/${repo}/rulesets/${id}`, '--jq', RULESET))];
      } catch (error) {
        if (/HTTP 404/.test((error as { stderr?: string }).stderr ?? '')) return [];
        throw error;
      }
    }),
    branchRules: (repo, branch, etags) => githubBranchRules((path, jq) => conditional(run, path, jq, false, etags), repo, branch),
    repositorySettings: (repo) => githubSettings(gh, repo),
    ...githubRuleChanges(run),
    // GitHub answers 404 for a repository without a release.
    latestRelease: (repo) => {
      try { return gh('api', `repos/${repo}/releases/latest`, '--jq', '.tag_name').trim() || null; } catch (error) {
        if (/HTTP 404/.test((error as { stderr?: string }).stderr ?? '')) return null;
        throw error;
      }
    },
    previewUrl: (repo, commit) => {
      const { data } = JSON.parse(graphql(DEPLOYMENTS, { ...ownerName(repo), oid: commit })) as { data: { repository: { object: { deployments?: { nodes: { latestStatus: { state: string; environmentUrl: string | null } | null }[] } } | null } } };
      return firstHttps((data.repository.object?.deployments?.nodes ?? []).map(({ latestStatus: s }) => (s?.state === 'SUCCESS' ? s.environmentUrl : null)));
    },
    branchTip: (repo, branch) => gh('api', `repos/${repo}/git/ref/heads/${refPath(branch)}`, '--jq', '.object.sha').trim(),
    branchHead: (repo, branch) => (JSON.parse(gh('api', `repos/${repo}/git/matching-refs/heads/${refPath(branch)}`)) as { ref: string; object: { sha: string } }[]).find((r) => r.ref === `refs/heads/${branch}`)?.object.sha ?? null,
    commit: (repo, sha) => JSON.parse(gh('api', `repos/${repo}/commits/${sha}`, '--jq', '{message: .commit.message, date: (.commit.committer.date // null)}')),
    commitDate: (repo, sha) => gh('api', `repos/${repo}/commits/${sha}`, '--jq', '.commit.committer.date').trim(),
    commitParents: (repo, sha) => listed(gh('api', `repos/${repo}/commits/${sha}`, '--jq', '.parents[].sha')),
    compareStatus: (repo, base, head, onePage) => gh('api', `repos/${repo}/compare/${refPath(base)}...${refPath(head)}${onePage ? '?per_page=1' : ''}`, '--jq', '.status').trim(),
    comparedFiles: (repo, base, head) => JSON.parse(gh('api', `repos/${repo}/compare/${refPath(base)}...${refPath(head)}`, '--jq', '.files | if . == null then null else map({path: .filename, previousPath: .previous_filename, status, additions, patch}) end')),
    treeFiles: (repo, ref) => listed(gh('api', `repos/${repo}/git/trees/${encodeURIComponent(ref)}?recursive=1`, '--jq', '.tree[] | select(.type == "blob") | .path')),
    treeLinks: (repo, sha) => JSON.parse(gh('api', `repos/${repo}/git/trees/${sha}?recursive=1`, '--jq', '{truncated, links: [.tree[] | select(.mode == "120000") | [.path, .sha]]}')) as { truncated: boolean; links: [string, string][] },
    treeBlobs: (repo, sha, name) => JSON.parse(gh('api', `repos/${repo}/git/trees/${sha}?recursive=1`, '--jq', `{truncated, blobs: [.tree[] | select(.type == "blob" and .mode != "120000" and ((.path | split("/") | last) as $s | ($s | ascii_downcase) == ${JSON.stringify(name.toLowerCase())} or ($s | test("[^\\\\x00-\\\\x7f]")))) | [.path, .sha]]}`)) as { truncated: boolean; blobs: [string, string][] },
    blobText: (repo, sha) => Buffer.from(gh('api', `repos/${repo}/git/blobs/${sha}`, '--jq', '.content'), 'base64').toString(),
    folderFiles: (repo, path) => listed(gh('api', `repos/${repo}/contents/${path}`, '--jq', 'if type == "array" then .[] | select(.type == "file") | .name else empty end')),
    rawFile: (repo, path) => gh('api', '-H', 'Accept: application/vnd.github.raw+json', `repos/${repo}/contents/${path}`),

    triggerEvents: (...ask) => githubRepositoryEvents((path, jq, newest) => conditional(run, path, jq, newest), () => provider)(...ask),
    pullRequests: (repo, { state, head, author, limit, closes }) => {
      const by = author === undefined ? [] : author.startsWith('app/') ? ['--app', author.slice(4)] : ['--author', author];
      return (JSON.parse(gh('pr', 'list', '-R', repo, ...(head === undefined ? [] : ['--head', head]), '--state', state, ...by, ...(limit === undefined ? [] : ['--limit', String(limit)]), '--json', `number,title,url,headRefName,headRefOid,isCrossRepository,labels,createdAt,closedAt${closes ? ',closingIssuesReferences' : ''}`)) as (Omit<PullRequestRef, 'closes'> & { closingIssuesReferences?: { number: number; repository: { name: string; owner: { login: string } } }[] })[])
        .map(({ closingIssuesReferences: closing, ...pr }) => ({ ...pr, ...(closing && { closes: closing.map((i) => ({ repo: `${i.repository.owner.login}/${i.repository.name}`, number: i.number })) }), labels: pr.labels.map((l) => ({ name: l.name })), closedAt: pr.closedAt && !pr.closedAt.startsWith('0001-') ? pr.closedAt : null }));
    },
    openPullRequestList: (repo, limit) => (JSON.parse(gh('pr', 'list', '-R', repo, '--state', 'open', '--limit', String(limit), '--json', PR_LIST)) as (Omit<ListedPullRequest, 'checks' | 'labels'> & { labels: { name: string }[]; statusCheckRollup: Rollup[] | null })[])
      .map(({ statusCheckRollup, labels, author, ...pr }) => ({ ...pr, author: author && { login: author.login }, labels: labels.map((l) => ({ name: l.name })), checks: (statusCheckRollup ?? []).map(rolledUp) })),
    pullRequest: (repo, n) => {
      const pr = JSON.parse(gh('pr', 'view', String(n), '-R', repo, '--json', PR_VIEW)) as Omit<PullRequest, 'autoMerge' | 'mergeCommit'> & { autoMergeRequest: unknown; mergeCommit: { oid: string } | null };
      const { autoMergeRequest, mergeCommit, author, labels, ...rest } = pr;
      // gh prints a time not yet set as null or as the zero time.
      const time = (at: string | null) => (at && !at.startsWith('0001-') ? at : null);
      return { ...rest, author: author && { login: author.login }, labels: labels.map((l) => ({ name: l.name })), closedAt: time(rest.closedAt), mergedAt: time(rest.mergedAt), autoMerge: Boolean(autoMergeRequest), mergeCommit: mergeCommit?.oid ?? null };
    },
    pullRequestCommits: (repo, n) => listed(gh('api', '--paginate', `repos/${repo}/pulls/${n}/commits?per_page=100`, '--jq', '.[].sha')),
    closingIssues: (repo, n) => JSON.parse(gh('pr', 'view', String(n), '-R', repo, '--json', 'closingIssuesReferences', '--jq', '[.closingIssuesReferences[] | {repo: (.repository.owner.login + "/" + .repository.name), number}]')) as { repo: string; number: number }[],
    pullRequestState: (repo, n) => {
      const [state = '', merged] = gh('api', `repos/${repo}/pulls/${n}`, '--jq', '.state + " " + (.merged | tostring)').trim().split(' ');
      return { state, merged: merged === 'true' };
    },
    testMerge: (repo, n) => {
      const [head = '', merge = ''] = gh('api', `repos/${repo}/pulls/${n}`, '--jq', '.head.sha, .merge_commit_sha // ""').split('\n');
      return { head, merge };
    },
    pullRequestFiles: (repo, n) => listed(gh('api', '--paginate', `repos/${repo}/pulls/${n}/files?per_page=100`, '--jq', '.[] | .filename, (.previous_filename // empty)')),
    commitVerifications: (repo, n) => listed(gh('api', '--paginate', `repos/${repo}/pulls/${n}/commits?per_page=100`, '--jq', '.[].commit.verification.verified')),
    createPullRequest: (repo, head, base, title, body) => run(['pr', 'create', '-R', repo, '--head', head, '--base', base, '--title', title, '--body-file', '-'], body),
    editPullRequestBody: (repo, n, body) => { run(['pr', 'edit', String(n), '-R', repo, '--body-file', '-'], body); },
    // https://cli.github.com/manual/gh_pr_edit: the token gh uses needs write access; GitHub Enterprise Server takes no upload.
    uploadPullRequestImages: (repo, n, bodyFile, files) => { gh('pr', 'edit', String(n), '-R', repo, '--body-file', bodyFile, ...files.flatMap((f) => ['--attach', f])); },
    mergePullRequest: (repo, n, head) => { gh('pr', 'merge', String(n), '-R', repo, '--squash', '--match-head-commit', head); },
    disableAutoMerge: (repo, n) => { gh('pr', 'merge', String(n), '-R', repo, '--disable-auto'); },
    // The REST calls of GitHub's stacked pull requests (https://docs.github.com/en/rest/pulls/stacks), which the gh stack extension makes
    // too, but from a clone: n joins the stack that holds `below`, or the two make one. Its parts are ready: createPullRequest opens none as a draft.
    stackPullRequest: (repo, below, n) => {
      const stacks = JSON.parse(gh('api', `repos/${repo}/stacks?pull_request=${below}`, '-H', STACKS_API)) as { number: number; open: boolean; pull_requests: { number: number }[] }[];
      const open = stacks.find((s) => s.open);
      if (open?.pull_requests.some((p) => p.number === n)) return;
      run(['api', '-X', 'POST', open ? `repos/${repo}/stacks/${open.number}/add` : `repos/${repo}/stacks`, '-H', STACKS_API, '--input', '-'], JSON.stringify({ pull_requests: open ? [n] : [below, n] }));
    },
    // The asynchronous merge is the only call that merges a stacked pull request, with the open ones below it, or queues them where the base has
    // a queue, which refuses merge_method, as it merges by its own (https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request-asynchronously);
    // sha pins the head for both. Its result comes while pending, so it is read for a moment; one still pending is read again by the next poll
    // (a second request answers 409 with the first one's id).
    mergeStack: (repo, n, head) => {
      const at = `repos/${repo}/pulls/${n}/merge-async`;
      const read = (path: string, ...more: string[]) => JSON.parse(gh('api', path, '-H', STACKS_API, ...more)) as { status: string; details?: { message?: string; uuid?: string } };
      const how = provider.mergeQueue(repo, n).required ? ['-f', 'merge_action=merge_queue'] : ['-f', 'merge_method=squash', '-f', 'merge_action=default'];
      let result: ReturnType<typeof read>;
      try { result = read(at, '-X', 'PUT', '-f', `sha=${head}`, ...how); } catch (e) {
        if (/HTTP 409/.test(String((e as { stderr?: unknown }).stderr ?? e))) return 'pending';
        throw e;
      }
      for (let tries = 0; result.status === 'pending' && result.details?.uuid && tries < 5; tries++) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
        result = read(`${at}/${result.details.uuid}`);
      }
      if (result.status === 'failed') throw new Error(`merge of #${n} failed: ${result.details?.message ?? 'no reason given'}`);
      return result.status === 'merged' ? 'merged' : result.status === 'enqueued' ? 'queued' : 'pending';
    },
    // A pull request names its stack, null for none, and its position there from the bottom, which counts merged parts too.
    stackBelow: (repo, n) => {
      const position = Number(gh('api', `repos/${repo}/pulls/${n}`, '--jq', '.stack.position // 0'));
      if (!position) return null;
      if (position === 1) return [];
      const stacks = JSON.parse(gh('api', `repos/${repo}/stacks?pull_request=${n}`, '-H', STACKS_API)) as { open: boolean; pull_requests: { number: number; state: string }[] }[];
      const parts = stacks.find((s) => s.open)?.pull_requests;
      if (!parts) throw new Error(`the open stack of #${n} is not listed`);
      return parts.slice(0, parts.findIndex((p) => p.number === n)).filter((p) => p.state === 'open').map((p) => p.number);
    },
    // A pull request is an issue to the labels API, which creates a label repo lacks.
    addPullRequestLabel: (repo, n, name) => { gh('api', '-X', 'POST', `repos/${repo}/issues/${n}/labels`, '-f', `labels[]=${name}`); },
    removePullRequestLabel: (repo, n, name) => { gh('api', '-X', 'DELETE', `repos/${repo}/issues/${n}/labels/${encodeURIComponent(name)}`); },
    commentPullRequest: (repo, n, body) => run(['pr', 'comment', String(n), '-R', repo, '--body-file', '-'], body).trim(),
    setPullRequestDraft: (repo, n, draft) => { gh('pr', 'ready', String(n), '-R', repo, ...(draft ? ['--undo'] : [])); },
    pullRequestDraftedAt: (repo, n) => texts<{ at: string }>(ISSUE_TEXTS(repo, n, 'events'), '.[] | select(.event == "convert_to_draft") | {at: .created_at}', true).at(-1)?.at ?? null,
    mergeQueue: (repo, n) => {
      const [required, queued, removed, front] = graphql(QUEUE, { ...ownerName(repo), n }, { jq: '.data.repository.pullRequest | .isMergeQueueEnabled, .isInMergeQueue, (.timelineItems.nodes[0] | if . == null then null else {reason, at: .createdAt, commit: (.beforeCommit.oid // null)} end | tojson), (.mergeQueueEntry | if . == null then null else .jump or .position <= 1 end)' }).split('\n');
      return { required: required === 'true', queued: queued === 'true', removed: queued !== 'true' && removed ? JSON.parse(removed) as QueueRemoval | null : null, ...(queued === 'true' && (front === 'true' || front === 'false') ? { first: front === 'true' } : {}) };
    },
    // enqueuePullRequest adds it only when it can be added at once, never by turning auto-merge on, and fails otherwise.
    // GitHub refuses the front to a login without that right, so a refused jump is enqueued at the end.
    enqueuePullRequest: (repo, n, head, first = false) => {
      const id = nodeId(repo, n);
      const enqueue = (jump: boolean) => graphql(ENQUEUE, { id, head, jump }, { jq: '.data.enqueuePullRequest.mergeQueueEntry.pullRequest.headRefOid // ""' }).trim() || null;
      if (first) try { return enqueue(true); } catch { /* at the end, whose error stands */ }
      return enqueue(false);
    },
    dequeuePullRequest: (repo, n) => { graphql(DEQUEUE, { id: nodeId(repo, n) }); },
    pullRequestChecks: (n, repo) => {
      const args = ['pr', 'checks', n, ...(repo ? ['-R', repo] : []), '--json', 'name,bucket,state,link,workflow'];
      // With --json, gh exits 0 with the checks on stdout, pending or failed ones too; with none yet, it exits 1 with empty stdout.
      let out: { status: number | string | null; stdout: string; stderr: string };
      try { out = { status: 0, stdout: run(args), stderr: '' }; } catch (e) {
        const failed = e as Error & { code?: unknown; status?: number | null; signal?: string | null; stdout?: string; stderr?: string };
        // gh did not run, ran out of time or printed more than the buffer holds.
        if (typeof failed.code === 'string') throw new Error(`gh pr checks: ${failed.message}`);
        out = { status: failed.status ?? failed.signal ?? null, stdout: failed.stdout ?? '', stderr: failed.stderr ?? '' };
      }
      let checks: { name: string; bucket: string; state: string; link: string; workflow: string }[];
      try { checks = JSON.parse(out.stdout); } catch {
        if (/no checks reported/.test(out.stderr)) return [];
        throw new Error(`gh pr checks exited ${out.status}: ${escaped(out.stderr.trim())}`);
      }
      return checks.map((c) => {
        const pending = c.bucket === 'pending' && !ENDED.has(c.state);
        const run = githubLinks.parseWebUrl(c.link);
        return { name: c.name, workflow: c.workflow, state: pending ? 'pending' : 'completed', conclusion: pending ? null : c.state || (BUCKETS[c.bucket] ?? 'FAILURE'), runId: run?.kind === 'run' ? run.number : null, startedAt: '', completedAt: '', url: c.link, by: null };
      });
    },

    requestedReviewers: (repo, n) => JSON.parse(gh('api', `repos/${repo}/pulls/${n}/requested_reviewers`, '--jq', '{users: [.users[].login], teams: [.teams[].slug]}')) as { users: string[]; teams: string[] },
    reviewersAt: (repo, n, head) => listed(gh('api', '--paginate', `repos/${repo}/pulls/${n}/reviews?per_page=100`, '--jq', `.[] | select(.commit_id == "${head}" and (.state == "APPROVED" or .state == "CHANGES_REQUESTED")) | .user.login // empty`)),
    requestReviewers: (repo, n, { users, teams }) => { gh('api', '-X', 'POST', `repos/${repo}/pulls/${n}/requested_reviewers`, ...users.flatMap((u) => ['-f', `reviewers[]=${u}`]), ...teams.flatMap((t) => ['-f', `team_reviewers[]=${t}`])); },
    reviews: (repo, n, cached) => posts<Post & { state: string }>(TEXTS(repo, n, 'reviews'), `.[] | ${POST('.submitted_at')} + {state, ${NODE('(.body // "") != ""')}}`, cached).filter((r) => r.state !== 'PENDING'),
    // A reply names its thread's opening comment as in_reply_to_id.
    reviewComments: (repo, n, cached) => posts(TEXTS(repo, n, 'comments'), `.[] | ${POST('.created_at')} + {thread: ((.in_reply_to_id // .id) | tostring), bot: (.user.type == "Bot"), path: (.path // null), line: (.original_line // .line // null), commit: (.original_commit_id // null), ${NODE(CHANGED)}}`, cached),
    pullRequestComments: (repo, n, cached) => posts(ISSUE_TEXTS(repo, n, 'comments'), `.[] | ${POST('.created_at')} + {${NODE(CHANGED)}}`, cached),
    pullRequestLabelEvents: (repo, n, cached) => texts(ISSUE_TEXTS(repo, n, 'events'), '.[] | select((.event == "labeled" or .event == "unlabeled") and .label.name != null) | {event, label: .label.name, at: .created_at, by: (.actor.login // null)}', cached),
    unresolvedThreads: (repo, n) => {
      const { owner, name } = ownerName(repo ?? HERE);
      return parsed(gh('api', 'graphql', '--paginate', '-f', `query=${THREADS}`, ...(repo ? ['-f', `owner=${owner}`, '-f', `name=${name}`] : ['-F', `owner=${owner}`, '-F', `name=${name}`]), '-F', `n=${n}`, '--jq', UNRESOLVED));
    },
    reviewPullRequest: (repo, n, head, body, comments) => { run(['api', '-X', 'POST', `repos/${repo}/pulls/${n}/reviews`, '--input', '-', '--silent'], JSON.stringify({ commit_id: head, event: 'COMMENT', body, comments: comments.map((c) => ({ ...c, side: 'RIGHT' })) })); },
    // GitHub takes an approval of a head a push replaced meanwhile, so the head is read once it stands.
    approvePullRequest: (repo, n, head, body) => {
      const at = `repos/${repo}/pulls/${n}`;
      const id = run(['api', '-X', 'POST', `${at}/reviews`, '--input', '-', '--jq', '.id'], JSON.stringify({ commit_id: head, event: 'APPROVE', body })).trim();
      let now = '', unread: unknown;
      try { now = gh('api', at, '--jq', '.head.sha').trim(); } catch (e) { unread = e; }
      if (now === head) return true;
      try { dismiss(repo, n, id, 'The head is not the approved one'); } catch { return null; }
      if (unread) throw unread;
      return false;
    },
    dismissApprovals: (repo, n, login, keep) => conditional<{ id: number; head: string; author: string | null; body: string }>(run, TEXTS(repo, n, 'reviews'), '.[] | select(.state == "APPROVED") | {id, head: .commit_id, author: .user.login, body: (.body // "")}')
      .filter((r) => authorLogin(r.author) === authorLogin(login) && byAgent(r.body) && r.head !== keep)
      .map((r) => { dismiss(repo, n, r.id, 'CedarLoom may not merge this now'); return r.head; }),
    replyInThread: (repo, n, comment, body) => run(['api', '-X', 'POST', `repos/${repo ?? HERE}/pulls/${n}/comments/${comment}/replies`, '--input', '-', '--jq', '.html_url'], JSON.stringify({ body })).trim(),
    resolveThread: (id) => { graphql(RESOLVE, { id }); },

    runHeadRepository: (repo, id) => gh('api', `repos/${repo}/actions/runs/${id}`, '--jq', '.head_repository.full_name // ""').trim(),
    headRuns: (repo, head) => parsed(gh('api', '--paginate', `repos/${repo}/actions/runs?head_sha=${head}&per_page=100`, '--jq', `.workflow_runs[] | ${RUN}`)),
    branchRuns: (repo, branch) => parsed(gh('api', '--paginate', `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&per_page=100`, '--jq', `.workflow_runs[] | ${RUN}`)),
    completedRuns: (repo, branch) => conditional(run, `repos/${repo}/actions/runs?branch=${encodeURIComponent(branch)}&status=completed`, `.workflow_runs[] | ${RUN}`),
    activeWorkflows: (repo) => conditional<number>(run, `repos/${repo}/actions/workflows`, '.workflows[] | select(.state == "active") | .id'),
    runJobs: (repo, id) => parsed(gh('api', '--paginate', `repos/${repo}/actions/runs/${id}/jobs?per_page=100`, '--jq', `.jobs[] | {id, name, conclusion, startedAt: .started_at, completedAt: .completed_at, steps: [.steps[]? | {name, conclusion, startedAt: .started_at, completedAt: .completed_at}]}`)),
    // GitHub says why a job ended only in its check run's annotations, whose id is the job's. A step can write one too, so only a
    // cancel counts for a job that ran a step.
    stoppedJobs: (repo, id) => {
      const jobs = parsed<{ id: number; name: string; labels: string[] | null; endedAt: string | null; ran: boolean }>(gh('api', '--paginate', `repos/${repo}/actions/runs/${id}/jobs?per_page=100`, '--jq', '.jobs[] | select(.conclusion == "cancelled" or (.conclusion == "failure" and (.steps | length) == 0)) | {id, name, labels, endedAt: .completed_at, ran: ((.steps | length) > 0)}'));
      const stopped: StoppedJob[] = [];
      for (const { id: job, name, labels, endedAt, ran } of jobs) {
        const said = parsed<string>(gh('api', `repos/${repo}/check-runs/${job}/annotations`, '--jq', '.[] | select(.annotation_level == "failure") | .message | tojson'));
        const says = (text: string) => said.some((m) => m.startsWith(text));
        // A cancel holds for the whole run, so its other jobs need no read: a newer run took its place, or someone ended it.
        if (says('Canceling since a higher priority waiting request')) return [];
        if (says('The run was canceled by @')) return jobs.map((j) => ({ name: j.name, endedAt: j.endedAt, by: 'person', why: 'its run was cancelled on request' }));
        if (says('The strategy configuration was canceled because')) stopped.push({ name, endedAt, by: 'matrix', why: 'its matrix was cancelled' });
        const runner = labels?.length ? `${labels.join(', ').replace(/[^\w.,: -]/g, '').slice(0, 80)} runner` : 'runner';
        if (ran) continue;
        if (says('The job was not acquired by Runner')) stopped.push({ name, endedAt, by: 'runner', why: `no ${runner} was free` });
        else if (says('This request was automatically failed because there were no enabled runners online')) stopped.push({ name, endedAt, by: 'blocked', why: `no ${runner} was online for a day` });
        else if (says('No runner matching the specified labels')) stopped.push({ name, endedAt, by: 'blocked', why: `there is no ${runner}` });
        else if (says('The job was not started because')) stopped.push({ name, endedAt, by: 'blocked', why: 'GitHub refused to start it, for billing or a policy: its page gives the reason' });
      }
      return stopped;
    },
    jobLog: (repo, id) => gh('api', '--allow-escape-sequences', `repos/${repo}/actions/jobs/${id}/logs`),
    rerunFailed: (repo, id) => { gh('run', 'rerun', String(id), '--failed', '-R', repo); },
    alerts: (repo, kind) => conditional(run, `repos/${repo}/${ALERTS[kind]}`, `.[] | {number, severity: ${kind === 'dependabot' ? '.security_advisory.severity' : '.rule.security_severity_level'}, ecosystem: .dependency.package.ecosystem, package: .dependency.package.name, manifest: .dependency.manifest_path, patched: .security_vulnerability.first_patched_version.identifier, tool: .tool.name, createdAt: .created_at}`),
    // Only an admin may read the setting. GitHub answers 404 where it is off, and to one who may not know the repository's settings too.
    alertTool: (repo) => {
      try {
        const { enabled, paused } = JSON.parse(gh('api', `repos/${repo}/automated-security-fixes`)) as { enabled: boolean; paused?: boolean };
        return enabled && !paused ? 'on' : 'off';
      } catch (e) {
        if (/HTTP 404/.test(status(e)) && provider.viewerPermission(repo) === 'ADMIN') return 'off';
        throw e;
      }
    },
    alertUpdates: (repo) => Object.fromEntries(parsed<UpdateNode>(graphql(UPDATES_QUERY, ownerName(repo), { paginate: true, jq: '.data.repository.vulnerabilityAlerts.nodes[]' })).map(({ number, dependabotUpdate: u }) => [number, {
      error: u?.error?.errorType ?? null,
      pr: u?.pullRequest ? { number: u.pullRequest.number, state: u.pullRequest.state.toLowerCase() as 'open' | 'merged' | 'closed', closedAt: u.pullRequest.closedAt } : null,
    }])),

    ownerRepositories: (owner) => parsed<OwnedRepository>(graphql(DISCOVER, { owner }, { paginate: true, jq: '.data.repositoryOwner.repositories.nodes[]' })),
    defaultBranch: (repo, paths) => {
      let out: string;
      try { out = graphql(BRANCH_QUERY(paths), ownerName(repo)); } catch (e) { throw gone(e) ? new Error(REPOSITORY_GONE) : e; }
      const found = (JSON.parse(out) as { data: { repository: Branch } }).data.repository;
      const ref = found.defaultBranchRef;
      if (!ref) return null;
      const target = ref.target;
      // An app's commits carry its <id>+<slug>[bot]@ noreply email.
      const head: DefaultBranch['head'] = target?.oid === undefined ? null
        : { oid: target.oid, state: target.statusCheckRollup?.state ?? null, history: (target.history?.nodes ?? []).map((c) => ({ oid: c.oid, bot: /\[bot\]@/i.test(c.author?.email ?? '') })) };
      const files = paths.map((_, i): string | null | false => {
        const blob = found[`f${i}`];
        if (!blob || !('text' in blob)) return null;
        return typeof blob.text !== 'string' || blob.isTruncated ? false : blob.text;
      });
      return { name: ref.name, head, files, ...(found.isArchived && { archived: true as const }) };
    },
    defaultBranchHead: (repo) => (JSON.parse(graphql(HEAD_QUERY, ownerName(repo))) as { data: { repository: { defaultBranchRef: { target: { oid?: string } | null } | null } } }).data.repository.defaultBranchRef?.target?.oid ?? null,
    openPullRequests: (asks) => {
      const query = `query { ${asks.map(({ repo, list }, j) => {
        const { owner, name } = ownerName(repo);
        const prs = list > 0 ? `pullRequests(states: OPEN, first: ${list}, orderBy: { field: CREATED_AT, direction: DESC }) { totalCount nodes { ${PR_NODE} } }` : 'pullRequests(states: OPEN) { totalCount }';
        return `r${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { isArchived ${prs} defaultBranchRef { target { ... on Commit { oid statusCheckRollup { state } } } } }`;
      }).join(' ')} }`;
      let found: Heads;
      try { found = (JSON.parse(graphql(query)) as { data: Heads }).data; } catch (e) { found = othersOf(e); }
      return asks.map(({ list }, j) => {
        const r = found[`r${j}`];
        if (!r) return null;
        const target = r.defaultBranchRef?.target;
        return { ...(r.isArchived && { archived: true as const }), count: typeof r.pullRequests?.totalCount === 'number' ? r.pullRequests.totalCount : null, prs: list > 0 && r.pullRequests?.nodes ? r.pullRequests.nodes.map(listedPr) : null, head: target?.oid === undefined ? null : { oid: target.oid, state: target.statusCheckRollup?.state ?? null } };
      });
    },
    pageReads: (asks) => pageReads(gh, asks),
    projectFacts: (repos) => projectFacts(gh, repos),
    commitChecks: (repo, sha) => contexts<Context>(repo, sha, CONTEXT).map(checkOf),
    checkDetails: (repo, sha) => contexts<Detailed>(repo, sha, DETAILED).map(detailOf).filter((c) => c.runId === null),
    recentPullRequestChecks: (repo) => parsed<Context>(graphql(PR_CHECKS, ownerName(repo), { jq: '.data.repository.pullRequests.nodes[].commits.nodes[].commit.statusCheckRollup // empty | .contexts.nodes[]' })).map(checkOf),
    headFiles: (repo, numbers) => {
      // shortcut: the first 100 files of each pull request; page through them once a pull request with more must count in an area.
      const query = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { headRefOid files(first: 100) { nodes { path } } }`).join(' ')} } }`;
      const found = (JSON.parse(graphql(query, ownerName(repo))) as { data: { repository: Record<string, { headRefOid: string; files: { nodes: { path: string }[] } | null } | null> } }).data.repository;
      return numbers.flatMap((number) => {
        const got = found[`p${number}`];
        return got ? [{ number, head: got.headRefOid, files: (got.files?.nodes ?? []).map((f) => f.path) }] : [];
      });
    },
    pullRequestDigest: (repo, numbers) => graphql(`query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${numbers.map((n) => `p${n}: pullRequest(number: ${n}) { ${DIGEST} }`).join(' ')} } }`, ownerName(repo)),
  };
  return provider;
};
