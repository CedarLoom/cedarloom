import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import type { Risk } from '@cedarloom/shared/ranks';
import type { Job, Memory } from '../src/common.mts';
import { weakenedTests } from '../src/merge/hold.mts';
import { memory as fresh } from './poll-memory.mts';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-merge-'));
Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), HOME: root, XDG_DATA_HOME: join(root, 'data') });
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
// o/a's level merges up to high risk. One worker at most, which a running worker elsewhere takes, so a conflict follow-up that is due logs that it is held.
// Reviews start at high, so a case on another gate at a lower class needs no verdict.
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, reviewBots: { logins: ['coderabbitai[bot]'] }, flow: { gates: { review: 'high' } }, repos: { 'o/a': { path: join(root, 'a'), autonomy: { level: 'high' } } } }));

// o/a's origin, git@github.com:o/a.git, is the bare repository o/a.git under root, through an ssh command of the global git config that
// runs git's command there. main and feat/7-x change different files since their fork, and so do main and feat/9-x; main and feat/8-x
// change the same line. main holds a dev container config; it and feat/13-x, feat/14-x and feat/15-x each change pnpm-lock.yaml, and
// feat/15-x the dev container config too; main and feat/16-x each change cli/contract/contract.json.
const origin = join(root, 'o', 'a.git');
const ssh = join(root, 'ssh');
writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\ncd '${root}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
writeFileSync(join(root, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.com\n[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n`);
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const work = join(root, 'work');
mkdirSync(work);
git(work, 'init', '--quiet', '-b', 'main');
const commit = (file: string, text: string) => { writeFileSync(join(work, file), text); git(work, 'add', file); git(work, 'commit', '--quiet', '--no-gpg-sign', '-m', file); };
commit('a.txt', '1\n');
commit('b.txt', '1\n');
mkdirSync(join(work, '.devcontainer'));
commit('.devcontainer/devcontainer.json', '{"image":"alpine"}\n');
commit('pnpm-lock.yaml', 'lock 1\n');
mkdirSync(join(work, 'cli', 'contract'), { recursive: true });
commit('cli/contract/contract.json', '{"v":1}\n');
git(work, 'branch', 'feat/7-x');
git(work, 'branch', 'feat/8-x');
git(work, 'branch', 'feat/9-x');
for (const n of [13, 14, 15, 16]) git(work, 'branch', `feat/${n}-x`);
commit('b.txt', '2\n');
commit('pnpm-lock.yaml', 'lock main\n');
commit('cli/contract/contract.json', '{"v":"main"}\n');
git(work, 'switch', '--quiet', 'feat/16-x');
commit('cli/contract/contract.json', '{"v":16}\n');
for (const n of [13, 14, 15]) {
  git(work, 'switch', '--quiet', `feat/${n}-x`);
  commit('pnpm-lock.yaml', `lock ${n}\n`);
}
commit('.devcontainer/devcontainer.json', '{"image":"alpine:3"}\n');
git(work, 'switch', '--quiet', 'feat/7-x');
commit('a.txt', '2\n');
git(work, 'switch', '--quiet', 'feat/8-x');
commit('b.txt', '3\n');
git(work, 'switch', '--quiet', 'feat/9-x');
commit('c.txt', '2\n');
mkdirSync(origin, { recursive: true });
git(origin, 'init', '--quiet', '--bare');
git(work, 'push', '--quiet', origin, 'main', 'feat/7-x', 'feat/8-x', 'feat/9-x', 'feat/13-x', 'feat/14-x', 'feat/15-x', 'feat/16-x');
const tip = (branch: string) => git(origin, 'rev-parse', `refs/heads/${branch}`);
const MAIN = tip('main');
// feat/7-x as made, behind main.
const SEVEN = tip('feat/7-x'), NINE = tip('feat/9-x');
// GitHub's test merge of pull request #10.
const MERGE = 'e'.repeat(40);
mkdirSync(join(root, 'a'));
git(join(root, 'a'), 'init', '--quiet');
git(join(root, 'a'), 'remote', 'add', 'origin', 'git@github.com:o/a.git');

// gh: pull request #7 of o/r is green (no checks at head bare) and clean at the head in head.txt, and merged once a merge ran; at a head
// starting with queue its base requires a merge queue, whose entry holds that head (another one at queue-other) and leaves it open; o/a's open pull requests are
// those in the file prs, and #10 of o/a has no inline comments. Each call's arguments are logged on one line, and its input, if any, on the next (PATH holds bin, git's folder, which need not hold grep, and the system folders).
// #21 of o/a merged an hour ago, #22 before watch.logDays.
const recent = new Date(Date.now() - 3_600_000).toISOString();
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const headFile = join(root, 'head.txt');
const prs = join(root, 'prs');
// GitHub's compare of MAIN with MERGE (.files) and the links of MAIN's tree, as the watcher's --jq filters print them.
const compared = join(root, 'compared');
const WORKFLOW = '[{"path":"a.txt","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"},{"path":".github/workflows/ci.yml","previousPath":null,"status":"added","additions":1,"patch":"@@ -0,0 +1 @@\\n+on: push"}]';
writeFileSync(compared, WORKFLOW);
const treeFile = join(root, 'tree');
// #10's comments as the watcher's --jq filter prints them: their count, then one JSON line each; none by default.
const issueComments = join(root, 'issue-comments');
writeFileSync(issueComments, '0\n');
// Once it exists, the comments #10 gets while the merge of #9, whose turn comes first, is judged.
const lateText = join(root, 'late-text');
// #10's label events as the watcher's --jq filter prints them, in the same form; none by default.
const labelEventsFile = join(root, 'label-events');
writeFileSync(labelEventsFile, '0\n');
// #10's unresolved review threads as the watcher's --jq filter prints them, one JSON line each; none by default.
const threadsFile = join(root, 'threads');
writeFileSync(threadsFile, '');
// #10's approvals as the watcher's --jq filter prints them, their count first; whether GitHub refuses to dismiss one; and #10's merge state,
// BLOCKED where main asks for an approval #10 lacks.
const approvalsFile = join(root, 'approvals'), refuseFile = join(root, 'refuse'), standingFile = join(root, 'standing');
writeFileSync(approvalsFile, '0\n');
writeFileSync(standingFile, 'CLEAN\n');
// Once it exists, #10's standing to main's merge queue as the watcher's --jq filter prints it: whether main requires one, whether #10 is in
// it, and its last removal.
const queueFile = join(root, 'queue-10');
// The files of a pull request's head as the watcher's --jq filter prints them, whose one blob is a test file, and the head's checks.
const HEAD_TREE = '{"truncated":false,"blobs":[["app/test/page.test.mts","b2"]]}';
const HEAD_CHECKS = ['checks:SUCCESS', 'site:SKIPPED'].map((c) => c.split(':')).map(([name, conclusion]) => JSON.stringify({ name, status: 'COMPLETED', conclusion, checkSuite: null }));
// The labels of #10 as a read of it gives them, its list's until the label is taken off.
const labelsFile = join(root, 'labels.json');
writeFileSync(labelsFile, '[]');
// The title of pull request o/r#7 as a read of its title field gives it.
const titleFile = join(root, 'title');
writeFileSync(titleFile, 'chore: release 1.0\n');
// The tip of o/a's main as GitHub gives it when a merge is decided.
const baseFile = join(root, 'base');
writeFileSync(baseFile, MAIN);
const NO_LINKS = '{"truncated":false,"links":[]}';
writeFileSync(treeFile, NO_LINKS);
// #10's body as a JSON string, its closing issues as the watcher's --jq filter prints them, and the label nodes of issue o/a#5 as JSON.
const bodyFile = join(root, 'body.json');
const closingFile = join(root, 'closing.json');
const issueFile = join(root, 'issue.json');
const risk = (...lines: string[]) => `## Summary\n\nThe change.\n\n## Merge risk\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`;
const LOW = ['Alignment: low - as the issue asks.', 'Impact: low - one file.', 'Verification: low - a test covers it.', 'Door: two-way - a revert undoes it.', 'Error detection: low - the test fails on a regression.'];
type Grade = { body?: string; closing?: string; labels?: string[] };
const merging = ({ body = risk(...LOW), closing = '[]', labels = [] }: Grade = {}) => { writeFileSync(bodyFile, JSON.stringify(body)); writeFileSync(closingFile, closing); writeFileSync(issueFile, JSON.stringify(labels.map((name) => ({ name })))); };
merging();
// o/a's default branch as GitHub's GraphQL query gives it, with its cedarloom.json (f0), none by default.
const repoFile = join(root, 'repo.json');
const repoAnswer = (config: object | null) => writeFileSync(repoFile, `${JSON.stringify({ data: { repository: { defaultBranchRef: { name: 'main', target: { oid: MAIN, statusCheckRollup: { state: 'SUCCESS' } } }, f0: config ? { text: JSON.stringify(config), isTruncated: false } : null, f1: null, f2: null, f3: null } } })}\n`);
repoAnswer(null);
// The checks of o/a's main at MAIN, one JSON line each: green by default; every other commit's are green.
const mainChecks = join(root, 'main-checks');
const GREEN_MAIN = '{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS","checkSuite":null}\n';
writeFileSync(mainChecks, GREEN_MAIN);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$*" >> '${calls}'
[ -z "$input" ] || echo "input:$input" >> '${calls}'
read -r head < '${headFile}'
read -r title < '${titleFile}'
case "$*" in
  "pr view 10 -R o/a --json closingIssuesReferences "*) read -r closing < '${closingFile}'; echo "$closing" ;;
  *closedByPullRequestsReferences*"n=5") read -r labels < '${issueFile}'; printf '%s\\n' '{"data":{"repository":{"issue":{"state":"OPEN","title":"x","createdAt":"2026-12-08T00:00:00Z","updatedAt":"2026-12-08T00:00:00Z","body":"","labels":{"nodes":'"$labels"'},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *isMergeQueueEnabled*) if [ -e '${queueFile}' ]; then while IFS= read -r line; do printf '%s\\n' "$line"; done < '${queueFile}'; exit; fi; case "$head" in queue*) echo true ;; *) echo false ;; esac; echo false; echo null ;;
  *"pulls/7/merge-async "*) echo '{"status":"enqueued","details":{"message":"queued"}}' ;;
  *enqueuePullRequest*) [ "$head" = queue-other ] && echo other || echo "$head" ;;
  "pr view 7 -R o/r --json id --jq .id") echo PR_7 ;;
  "pr view 7 -R o/r --json number,"*) [ "$head" = queue-moved ] && grep -q merge-async '${calls}' && head=other; state=OPEN; auto=null; [ "$head" = queue-preset ] && auto='{"enabledAt":"2026-12-08T00:00:00Z"}'; [ "$head" = queue-armed ] && grep -q enqueuePullRequest '${calls}' && auto='{"enabledAt":"2026-12-08T00:00:00Z"}'; if grep -q '^pr merge 7 -R o/r --squash' '${calls}'; then [ "$head" = unread ] && exit 1; state=MERGED; case "$head" in refused|outage-*) state=OPEN ;; esac; [ "$head" = armed ] && { state=OPEN; auto='{"enabledAt":"2026-12-08T00:00:00Z"}'; }; fi; case "$*" in *,title,*) t='"title":"'"$title"'",' ;; *) t= ;; esac; echo '{"number":7,'"$t"'"state":"'"$state"'","author":{"login":"me"},"body":"","headRefName":"feat/7-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":'"$auto"',"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;
  *"-f name=r -f oid="*) case "$head" in bare) ;; status) echo '{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS","checkSuite":null}'; echo '{"context":"deploy","state":"PENDING","createdAt":"2026-12-08T00:00:00Z","targetUrl":null}' ;; fork) echo '{"name":"checks","status":"COMPLETED","conclusion":"FAILURE","startedAt":"2026-12-08T00:00:00Z","detailsUrl":"https://github.com/o/r/actions/runs/21/job/1","checkSuite":{"workflowRun":{"databaseId":21,"workflow":{"name":"ci"}}}}'; echo '{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-12-08T01:00:00Z","detailsUrl":"https://github.com/o/r/actions/runs/22/job/2","checkSuite":{"workflowRun":{"databaseId":22,"workflow":{"name":"ci"}}}}' ;; nullid) echo '{"name":"checks","status":"COMPLETED","conclusion":"FAILURE","startedAt":"2026-12-08T00:00:00Z","detailsUrl":"https://github.com/o/r/actions/runs/21/job/1","checkSuite":{"workflowRun":{"databaseId":21,"workflow":{"name":"ci"}}}}'; echo '{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-12-08T01:00:00Z","detailsUrl":"https://github.com/o/r/actions/runs/22/job/2","checkSuite":{"workflowRun":{"databaseId":null,"workflow":{"name":"ci"}}}}' ;; *) echo '{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS","checkSuite":null}' ;; esac ;;
  "pr merge 7 -R o/r --squash --match-head-commit outage-"*) case "$head" in *429) echo 'gh: HTTP 429: too many requests' ;; *502) echo 'HTTP 502: Bad Gateway (https://api.github.com/graphql)' ;; *lost) echo 'error connecting to api.github.com' ;; *check) echo 'GraphQL: Required status check "network" is expected. (mergePullRequest)' ;; *403) echo 'HTTP 403: no access to o/network' ;; esac >&2; exit 1 ;;
  "pr merge 7 -R o/r --squash --match-head-commit refused") printf 'GraphQL: Repository rule violations found\\n\\nCommits must have verified signatures.\\n' >&2; exit 1 ;;
  "pr merge 7 -R o/r --disable-auto") [ "$head" = armed ] && exit 1; exit 0 ;;
  "api repos/o/r/actions/runs/21 "*) echo o/r ;;
  "api repos/o/r/actions/runs/22 "*) echo fork/r ;;
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${MAIN}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${repoFile}' ;;
  "pr list -R o/a --state open"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${prs}' ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  "api repos/o/a/git/ref/heads/main --jq .object.sha") read -r base < '${baseFile}'; echo "$base" ;;
  "api -X PUT repos/o/a/pulls/10/reviews/"*) [ ! -e '${refuseFile}' ] || exit 1 ;;
  "api -X POST repos/o/a/pulls/10/reviews "*) echo 55 ;;
  "api -i repos/o/a/pulls/10/reviews?"*APPROVED*) printf 'HTTP/2.0 200 OK\\n\\n'; while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${approvalsFile}' ;;
  "api -i repos/o/a/rules/branches/main?"*) read -r standing < '${standingFile}'; printf 'HTTP/2.0 200 OK\\n\\n1\\n'; [ "$standing" = CLEAN ] || echo '{"type":"pull_request","parameters":{"required_approving_review_count":1,"dismiss_stale_reviews_on_push":true}}' ;;
  "api repos/o/a/pulls/10 --jq .head.sha") echo "$head" ;;
  "api repos/o/a/pulls/10 --jq"*) echo "$head"; echo ${MERGE} ;;
  "api repos/o/a/commits/${MERGE} --jq"*) echo ${MAIN}; echo "$head" ;;
  "api repos/o/a/compare/${MAIN}...${MERGE} --jq .files"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${compared}' ;;
  "api repos/o/a/git/trees/${MAIN}?recursive=1 --jq"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${treeFile}' ;;
  "api repos/o/a/git/trees/"*) printf '%s\\n' '${HEAD_TREE}' ;;
  "api repos/o/a/git/blobs/b2 --jq .content") printf '%s\\n' '${Buffer.from("test('page: the owner\\'s page loads', () => {});\n").toString('base64')}' ;;
  "api repos/o/a/git/blobs/b1 --jq .content") printf '%s\\n' 'Li4v' 'Y2k=' ;;
  "pr view 21 -R o/a --json number,"*) printf '%s\\n' '{"number":21,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/21-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":"${recent}","mergedAt":"${recent}","mergeCommit":null}' ;;
  "pr view 20 -R o/a --json number,"*) printf '%s\\n' '{"number":20,"state":"OPEN","author":{"login":"me"},"body":"","headRefName":"feat/20-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;
  "pr view 22 -R o/a --json number,"*) printf '%s\\n' '{"number":22,"state":"MERGED","author":{"login":"me"},"body":"","headRefName":"feat/22-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeStateStatus":"CLEAN","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":"2020-01-02T00:00:00Z","mergedAt":"2020-01-02T00:00:00Z","mergeCommit":null}' ;;
  "pr view 10 -R o/a --json number,"*) state=OPEN; read -r standing < '${standingFile}'; [ "$standing" = CLEAN ] && decision= || decision=REVIEW_REQUIRED; read -r labels < '${labelsFile}'; grep -q '^api -X DELETE repos/o/a/issues/10/labels/' '${calls}' && labels='[]'; grep -q '^pr merge 10 -R o/a --squash' '${calls}' && state=MERGED; read -r body < '${bodyFile}'; printf '%s\\n' '{"number":10,"state":"'"$state"'","author":{"login":"me"},"body":'"$body"',"headRefName":"feat/7-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":'"$labels"',"mergeStateStatus":"'"$standing"'","reviewDecision":"'"$decision"'","autoMergeRequest":null,"createdAt":"2026-12-08T00:00:00Z","closedAt":null,"mergedAt":null,"mergeCommit":null}' ;;
  *"-f name=a -f oid=${MAIN}"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${mainChecks}' ;;
  *"-f name=a -f oid="*) printf '%s\\n' ${HEAD_CHECKS.map((c) => `'${c}'`).join(' ')} ;;
  "api repos/o/a/actions/runs/31 "*) echo o/a ;;
  "api repos/o/a/compare/${MAIN}..."*"?per_page=1 --jq .status") echo ahead ;;
  "pr comment 10 -R o/a --body-file -") echo 'https://github.com/o/a/pull/10#issuecomment-1' ;;
  "api repos/o/a/commits/"*) echo 2026-12-08T00:00:00Z ;;
  "api repos/o/a --jq"*) echo '{"type":"User","id":1}' ;;
  "api repos/o/a/pulls/"*"/requested_reviewers --jq"*) echo '{"users":[],"teams":[]}' ;;
  "api repos/o/a/pulls/9 --jq"*) [ ! -e '${lateText}' ] || cp '${lateText}' '${issueComments}' ;;
  "api -i repos/o/a/pulls/10/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api -i repos/o/a/issues/10/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n'; while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${issueComments}' ;;
  "api -i repos/o/a/issues/10/events?"*) printf 'HTTP/2.0 200 OK\\n\\n'; while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${labelEventsFile}' ;;
  *reviewThreads*"-f name=a -F n=10"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${threadsFile}' ;;
  *) ;;
esac
`, { mode: 0o755 });
writeFileSync(headFile, '\n');
process.env['PATH'] = [bin, dirname(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()), '/usr/bin', '/bin'].join(delimiter);

const providerScript = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', result: null } : { job: id, stopped: true }));
`);
writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'busy', sessionProvider: providerScript, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() }]));

const { cycle } = await import('../src/poll/cycle.mts');
const { gateCommand } = await import('../src/commands/gate.mts');
const { logAt, notes, ownerLabel, ownerLift, writeJobs } = await import('../src/common.mts');
// A fresh memory is a new watcher run, and so is the log's hold tracking, which leaves out a hold an earlier test logged.
const memory = () => { logAt('info'); return fresh(); };
const { merge } = await import('../src/poll.mts');
const { NextPoll } = await import('../src/merge/land.mts');
const { flowEnded } = await import('../src/issues.mts');
const { RELEASE_PROVIDERS } = await import('../src/merge/release.mts');
const { appendEvent, journalPath, readJournal, recordArtifact, reduceRun, runDir } = await import('@cedarloom/flow/journal');
// The record of a head a flow run's gates judged to stand (runs/checks-gate.mts restand), at which the poll merges the run's pull request.
const judged = (runId: string, head: string) => {
  const file = join(mkdtempSync(join(tmpdir(), 'judged-')), 'head');
  writeFileSync(file, head);
  recordArtifact(runId, { sourcePath: file, name: `head-judged-${head}`, kind: 'head-judged' });
};
// The start runId recorded, as every flow run's holds: its clone, the commit it started on and its gates config.
const recordStart = (runId: string, more: object = {}) => {
  const file = join(mkdtempSync(join(tmpdir(), 'start-')), 'start.json');
  writeFileSync(file, JSON.stringify({ clone: work, base: MAIN, review: { gates: FLOW.gates, recheckShare: FLOW.recheckShare, sensitivePaths: [] }, ...more }));
  recordArtifact(runId, { sourcePath: file, name: 'start.json', kind: 'run-start' });
};
// runId, an open flow run of no issue whose pull request #10 is at head, which its gates judged: it holds #10's owner gate.
const prRun = (runId: string, head: string, more: object = {}) => {
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'medium', issue: null, pr: null, branch: 'feat/7-x', taskKeys: [] });
  recordStart(runId, more);
  appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: head });
  judged(runId, head);
  return runId;
};
const { FLOW } = await import('@cedarloom/config/flow');
const { ruleHashOf } = await import('@cedarloom/config/verdict');
// The text and labels the gate judged #7 with.
const JUDGED = { body: '', labels: [] };
// The result of merging #7 at head abc while GitHub reads the head as current (with queue, enqueuing it at current), and the gh calls it made.
const run = (current: string, queue = false) => {
  writeFileSync(calls, '');
  writeFileSync(headFile, `${current}\n`);
  const result = merge('o/r', 7, queue ? current : 'abc', JUDGED, 'main', queue, () => false);
  return { result, gh: readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
};

test('watcher merge: a squash merge pinned to the judged head, never with --admin or --auto', () => {
  const { result, gh } = run('abc');
  assert.equal(result, 'merged abc');
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), ['pr merge 7 -R o/r --squash --match-head-commit abc']);
  assert.deepEqual(gh.filter((c) => /--admin|--auto/.test(c)), []);
});

test('watcher merge: merge queue enqueue: a base that requires a merge queue gets the pull request enqueued at the judged head, never merged, and counted as merging', () => {
  const { result, gh } = run('queue', true);
  assert.equal(result, 'queued queue');
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge') || c.includes('labels[]=cl:needs-human')), []);
  assert.ok(gh.some((c) => c.includes('enqueuePullRequest') && c.includes('id=PR_7') && c.includes('head=queue')), gh.join('\n'));
  // An entry at another head is taken out again, and the owner takes it.
  const other = run('queue-other', true);
  assert.match(other.result, /^not queued: /);
  for (const call of ['dequeuePullRequest', 'labels[]=cl:needs-human']) assert.ok(other.gh.some((c) => c.includes(call)), other.gh.join('\n'));
});

test('watcher merge: the bottom part of a stack enters the merge queue at the judged head, and one whose head moved is taken out again and goes to the owner', () => {
  const enqueue = (head: string) => {
    writeFileSync(calls, '');
    writeFileSync(headFile, `${head}\n`);
    const result = merge('o/r', 7, head, JUDGED, 'main', true, () => false, undefined, undefined, true);
    return { result, gh: readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
  };
  const held = enqueue('queue');
  assert.equal(held.result, 'queued queue');
  assert.deepEqual(held.gh.filter((c) => c.includes('dequeuePullRequest')), []);
  const moved = enqueue('queue-moved');
  assert.match(moved.result, /^not queued: /);
  for (const call of ['dequeuePullRequest', 'labels[]=cl:needs-human']) assert.ok(moved.gh.some((c) => c.includes(call)), moved.gh.join('\n'));
});

test('watcher merge: a queue entry that carries an auto-merge flag (a GitLab train car) keeps it: the flag is not turned off and the entry is not taken out', () => {
  writeFileSync(calls, '');
  writeFileSync(headFile, 'queue-armed\n');
  assert.equal(merge('o/r', 7, 'queue-armed', JUDGED, 'main', true, () => false), 'queued queue-armed');
  const gh = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
  assert.deepEqual(gh.filter((c) => c.includes('--disable-auto') || c.includes('dequeuePullRequest')), []);
});

test('watcher merge: an auto-merge the author turned on before the enqueue is turned off first, and the entry stays', () => {
  writeFileSync(calls, '');
  writeFileSync(headFile, 'queue-preset\n');
  assert.equal(merge('o/r', 7, 'queue-preset', JUDGED, 'main', true, () => false), 'queued queue-preset');
  const gh = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
  const off = gh.findIndex((c) => c === 'pr merge 7 -R o/r --disable-auto'), on = gh.findIndex((c) => c.includes('enqueuePullRequest'));
  assert.ok(off >= 0 && off < on, gh.join('\n'));
  assert.equal(gh.filter((c) => c.includes('--disable-auto')).length, 1, gh.join('\n'));
});

test('watcher merge: auto-merge may be on after a read again or a turn-off that fails: it is turned off once more and the pull request takes cl:needs-human', () => {
  for (const head of ['unread', 'armed']) {
    writeFileSync(calls, '');
    writeFileSync(headFile, `${head}\n`);
    const result = merge('o/r', 7, head, JUDGED, 'main', false, () => false);
    const gh = readFileSync(calls, 'utf8').split('\n').filter(Boolean);
    assert.match(result, /^not confirmed merged \(.*\); auto-merge may be on: check it; labelled cl:needs-human$/, head);
    assert.equal(gh.filter((c) => c === 'pr merge 7 -R o/r --disable-auto').length, head === 'armed' ? 2 : 1, gh.join('\n'));
    assert.ok(gh.includes('api -X POST repos/o/r/issues/7/labels -f labels[]=cl:needs-human'), gh.join('\n'));
  }
});

test('watcher merge: a 5xx and a network error at the merge are left to the next poll with no label, and a refusal that only reads like one goes to the owner', () => {
  const label = 'api -X POST repos/o/r/issues/7/labels -f labels[]=cl:needs-human';
  const labelled = () => readFileSync(calls, 'utf8').split('\n').includes(label);
  for (const head of ['outage-502', 'outage-lost']) {
    writeFileSync(calls, '');
    writeFileSync(headFile, `${head}\n`);
    assert.throws(() => merge('o/r', 7, head, JUDGED, 'main', false, () => false), NextPoll, head);
    assert.equal(labelled(), false, head);
  }
  for (const head of ['outage-check', 'outage-403']) {
    writeFileSync(calls, '');
    writeFileSync(headFile, `${head}\n`);
    assert.match(merge('o/r', 7, head, JUDGED, 'main', false, () => false), /^not merged \(OPEN\): .*; labelled cl:needs-human$/, head);
    assert.equal(labelled(), true, head);
  }
});

test('watcher merge: a refused merge gives the host\'s whole answer to learn, and goes to the owner only where nothing of it is new', () => {
  const label = 'api -X POST repos/o/r/issues/7/labels -f labels[]=cl:needs-human';
  for (const learned of [['signedCommits'], []]) {
    writeFileSync(calls, '');
    writeFileSync(headFile, 'refused\n');
    let refusal = '';
    const result = merge('o/r', 7, 'refused', JUDGED, 'main', false, () => false, undefined, undefined, false, (text) => { refusal = text; return learned; });
    assert.match(refusal, /Commits must have verified signatures\./);
    assert.match(result, /Repository rule violations found Commits must have verified signatures\./);
    assert.equal(readFileSync(calls, 'utf8').split('\n').includes(label), learned.length === 0, result);
  }
});

test('watcher merge: a passing run a fork pull request started at the head does not hide its own failed run', () => {
  writeFileSync(headFile, 'fork\n');
  assert.equal(merge('o/r', 7, 'fork', JUDGED, 'main', false, () => false), 'not merged: the checks changed');
});

test('watcher merge: a fork\'s passing run whose run id GitHub leaves null is judged by its details URL and hides no failed run', () => {
  writeFileSync(headFile, 'nullid\n');
  assert.equal(merge('o/r', 7, 'nullid', JUDGED, 'main', false, () => false), 'not merged: the checks changed');
});

test('watcher merge: a pending commit status beside a green check run is not merged', () => {
  writeFileSync(headFile, 'status\n');
  assert.equal(merge('o/r', 7, 'status', JUDGED, 'main', false, () => false), 'not merged: the checks changed');
});

test('watcher merge no checks: a clean head whose re-read shows no checks merges', () => {
  writeFileSync(headFile, 'bare\n');
  assert.equal(merge('o/r', 7, 'bare', JUDGED, 'main', false, () => false), 'merged bare');
});

test('watcher merge: the release lists judge the title the pull request has at the merge', () => {
  const release: NonNullable<Parameters<typeof merge>[7]> = (now) => ({ provider: RELEASE_PROVIDERS[0], passes: now.title === 'chore: release 1.0' });
  for (const [title, merged] of [['chore: release 1.0', true], ['chore: ship it', false]] as const) {
    writeFileSync(calls, '');
    writeFileSync(headFile, 'abc\n');
    writeFileSync(titleFile, `${title}\n`);
    assert.equal(merge('o/r', 7, 'abc', JUDGED, 'main', false, () => false, release), merged ? 'merged abc' : 'not merged: a release-please pull request: the owner merges it', title);
  }
  writeFileSync(titleFile, 'chore: release 1.0\n');
});

test('watcher merge: a head that moved since the gate judged it is not merged', () => {
  const { result, gh } = run('def');
  assert.equal(result, 'not merged: the head moved to def');
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
});

test('watcher merge: a pull request whose base changed since the gate judged it is not merged', () => {
  run('abc');
  writeFileSync(calls, '');
  assert.equal(merge('o/r', 7, 'abc', JUDGED, 'next', false, () => false), 'not merged: the base changed to main');
  assert.deepEqual(readFileSync(calls, 'utf8').split('\n').filter((c) => c.startsWith('pr merge')), []);
});

test('watcher merge: a pull request whose text or risk label changed since the gate judged it is not merged', () => {
  run('abc');
  assert.equal(merge('o/r', 7, 'abc', { ...JUDGED, body: '## Done when\n\n- Not met: x' }, 'main', false, () => false), 'not merged: its text changed, judged on the next poll');
  assert.equal(merge('o/r', 7, 'abc', { ...JUDGED, labels: [{ name: 'cl:risk:low' }] }, 'main', false, () => false), 'not merged: its risk label changed, judged on the next poll');
});

// The log lines of one cycle on pull request n of o/a, which GitHub reads as conflicting with main.
const conflicting = (n: number) => {
  const branch = `feat/${n}-x`;
  writeFileSync(prs, JSON.stringify([{ number: n, url: `https://github.com/o/a/pull/${n}`, title: 'x', author: { login: 'me' }, headRefName: branch, headRefOid: tip(branch), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', reviewDecision: '', statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }], createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' }]));
  return conflicting.cycle();
};
// One cycle on the open pull requests prs holds; its log lines.
conflicting.cycle = async () => {
  writeFileSync(calls, '');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { await cycle(memory()); } finally { console.log = log; }
  return lines;
};

test('watcher merge: the conflict of a stacked part whose lower part squash-merged is its flow run\'s to rebase, and no follow-up takes it', async () => {
  // feat/17-x holds the commit of #21, which main got as a squash, and one of its own.
  const lower = tip('feat/8-x');
  git(work, 'switch', '--quiet', '-c', 'feat/17-x', 'feat/8-x');
  commit('own.txt', '1\n');
  git(work, 'push', '--quiet', origin, 'feat/17-x', 'feat/8-x:refs/pull/21/head');
  writeFileSync(headFile, `${lower}\n`);
  const runId = 'flow-stacked-17';
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement', risk: 'medium', issue: null, pr: null, branch: 'feat/17-x', taskKeys: [] });
  recordStart(runId, { clone: join(root, 'a'), stack: 21 });
  appendEvent(runId, { event: 'pr.pushed', pr: 17, headSha: tip('feat/17-x') });
  try {
    const lines = await conflicting(17);
    assert.ok(lines.includes(`o/a#17: skip: its flow run ${runId} rebases it first, as the part below it changed`), lines.join('\n'));
  } finally { rmSync(runDir(runId), { recursive: true, force: true }); writeFileSync(headFile, '\n'); }
});

test('watcher merge: a conflict follow-up whose clean merge pushes with no worker', async () => {
  const head = tip('feat/7-x');
  const lines = await conflicting(7);
  const pushed = tip('feat/7-x');
  assert.ok(lines.includes(`o/a#7: conflict follow-up: merged main in code and pushed ${pushed}, no worker`), lines.join('\n'));
  assert.equal(git(origin, 'log', '-1', '--format=%P', pushed), `${head} ${MAIN}`);
  assert.equal(git(origin, 'show', `${pushed}:a.txt`), '2');
  assert.equal(git(origin, 'show', `${pushed}:b.txt`), '2');
  assert.ok(!lines.some((l) => l.includes('follow-up held')), lines.join('\n'));
  // Counted as the conflict follow-up at this head of main, so a conflict GitHub still reports reaches the safety stop.
  const gh = readFileSync(calls, 'utf8');
  assert.ok(gh.includes('pr comment 7 -R o/a --body-file -'), gh);
  assert.match(gh, new RegExp(`CedarLoom conflict follow-up at main ${MAIN}: a merge conflict with main on the (green )?head [0-9a-f]{40}\\. The watcher merged the base in and pushed ${pushed}`));
  // The head it names is the watcher's own record (restarts.json), which decide reads in place of the comment.
  const [record] = JSON.parse(readFileSync(join(dir, 'restarts.json'), 'utf8'))['o/a#7'];
  assert.deepEqual([record.head, record.green], [head, false]);
});

test('watcher merge: a real conflict starts a worker, its conflict follow-up held only by the full worker cap, and pushes nothing', async () => {
  const head = tip('feat/8-x');
  const lines = await conflicting(8);
  assert.equal(tip('feat/8-x'), head);
  // The merge in code fetched the head before it found the conflict.
  assert.equal(git(join(root, 'a'), 'rev-parse', 'refs/remotes/origin/feat/8-x'), head);
  assert.ok(lines.some((l) => l.startsWith('o/a#8: follow-up held: ') && !l.includes('conflict follow-up runs')), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('in code')), lines.join('\n'));
});

test('watcher merge: a capped run continues: the conflict follow-up of #8 takes over the worktree of its capped worker through continue', async () => {
  // A provider that records each call and the brief continue gets; the capped worker's job is gone once continue moved it.
  const log = join(root, 'continuing.log');
  writeFileSync(log, '');
  const recording = installSessionProvider(`import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, brief: args[0] === 'continue' ? readFileSync(args[args.indexOf('--brief-file') + 1], 'utf8') : null }) + '\\n');
console.log(JSON.stringify(args[0] === 'continue' ? { job: 'next', worktree: '/w/next', branch: 'feat/8-x' } : { job: args[1], status: 'running', result: null }));
`, { id: 'merge-cont', provider: 'p' });
  const capped = { job: 'capped', sessionProvider: recording, repo: 'o/a', pr: 8, followUp: true, conflict: true, causes: [{ kind: 'checks', names: ['unit'] }], branch: 'feat/8-x', started: '2026-12-08T10:00:00Z', head: 'e'.repeat(40), outOfTime: true, capped: true, handled: true, outcome: true };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([capped]));
  // A home that does not exist: the host check cannot read the machine and allows 2, whatever this machine's load; git keeps its config.
  Object.assign(process.env, { HOME: join(root, 'none'), GIT_CONFIG_GLOBAL: join(root, '.gitconfig') });
  let lines;
  try { lines = await conflicting(8); } finally {
    process.env['HOME'] = root;
    delete process.env['GIT_CONFIG_GLOBAL'];
  }
  const [call, ...more] = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual([call.args.slice(0, 3), call.args[4], more.filter((c) => c.args[0] !== 'status')], [['continue', 'capped', '--brief-file'], '--agent', []], lines.join('\n'));
  assert.ok(call.brief.startsWith('# CedarLoom conflict follow-up: o/a#8'));
  // What made the capped run start is what its continue still answers.
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).find((j: Job) => j.job === 'next').causes, capped.causes);
  assert.ok(call.brief.includes(`## Capped run\n\nYou do not run at \`origin/feat/8-x\``));
  assert.ok(call.brief.includes(`Your start head is ${'e'.repeat(40)}, the earlier run's.`));
  const [old, next] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([old.job, old.continued], ['capped', true]);
  // Its start head stays the capped run's, so a run that continues it in turn rechecks from there too.
  assert.deepEqual([next.job, next.sessionProvider, next.worktree, next.followUp, next.conflict, next.head], ['next', recording, '/w/next', true, true, 'e'.repeat(40)]);
});

test('watcher reviews: a single owner cl:needs-human pull request gets no comment, and one log line per head', async () => {
  // o/a is a user's repository, and its owner o opened #9: nobody but the author to ask for a review.
  const head = 'c'.repeat(40);
  writeFileSync(prs, JSON.stringify([{ number: 9, url: 'https://github.com/o/a/pull/9', title: 'x', author: { login: 'o' }, headRefName: 'feat/9-x', headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [{ name: 'cl:needs-human' }], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }], createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' }]));
  writeFileSync(calls, '');
  const m = memory();
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { await cycle(m); await cycle(m); } finally { console.log = log; }
  assert.deepEqual(lines.filter((l) => l.startsWith('o/a#9 reviews: ')), ['o/a#9 reviews: no review requested at ccccccc: nobody but the author to ask']);
  const gh = readFileSync(calls, 'utf8').split('\n');
  assert.deepEqual(gh.filter((c) => /comment|requested_reviewers -f/.test(c)), []);
});

type Gate = {
  files?: string; tree?: string; base?: string; conclusion?: string; m?: Memory | undefined; config?: object; grade?: Grade | undefined; author?: string;
  labels?: { name: string }[] | undefined; threads?: object[]; built?: boolean | Risk | undefined;
  conflict?: boolean; blocked?: boolean; draft?: boolean;
};
// One watcher cycle with o/a's open pull requests numbered as in numbers (#10 at feat/7-x, #11 at feat/8-x), each green
// long enough to merge, GitHub's compare and MAIN's links as given; its log lines and gh calls.
// m: the watcher's memory across cycles; without it, a fresh one that has seen each head since 0. config: keys added to the user config.
// Each pull request without a build job gets an ended medium one, which no review gate holds (merge/review-gate.mts reviewGate).
const gate = async (numbers: number[], { files = WORKFLOW, tree = NO_LINKS, base = MAIN, conclusion = 'SUCCESS', m, config = {}, grade, author = 'me', labels = [], threads = [], built = true, conflict = false, blocked = false, draft = false }: Gate = {}) => {
  const head = tip('feat/7-x'), user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), before = readFileSync(user, 'utf8');
  const heads: Record<number, [string, string]> = { 10: [head, 'feat/7-x'], 11: [tip('feat/8-x'), 'feat/8-x'], 12: [tip('feat/9-x'), 'feat/9-x'], 9: [tip('feat/9-x'), 'feat/9-x'] };
  writeFileSync(user, JSON.stringify({ ...JSON.parse(before), ...config }));
  writeFileSync(headFile, `${head}\n`);
  writeFileSync(compared, files);
  writeFileSync(treeFile, tree);
  writeFileSync(baseFile, base);
  writeFileSync(threadsFile, threads.map((t) => JSON.stringify(t)).join('\n') + (threads.length ? '\n' : ''));
  merging(grade);
  writeFileSync(prs, JSON.stringify(numbers.map((number: number) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: author }, headRefName: heads[number]![1], headRefOid: heads[number]![0], baseRefName: 'main', isDraft: draft, isCrossRepository: false, labels, mergeable: conflict ? 'CONFLICTING' : 'MERGEABLE', mergeStateStatus: conflict ? 'DIRTY' : blocked ? 'BLOCKED' : 'CLEAN', reviewDecision: blocked ? 'REVIEW_REQUIRED' : '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', ...(conclusion ? { status: 'COMPLETED', conclusion } : { status: 'IN_PROGRESS', conclusion: '' }) }], createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' }))));
  writeFileSync(labelsFile, `${JSON.stringify(labels)}\n`);
  writeFileSync(standingFile, blocked ? 'BLOCKED\n' : 'CLEAN\n');
  writeFileSync(calls, '');
  const jobsFile = join(dir, 'jobs.json');
  const jobs = JSON.parse(readFileSync(jobsFile, 'utf8'));
  const medium = numbers.filter((n: number) => built && !jobs.some((j: Job) => j.flow && j.branch === heads[n]![1])).map((n: number) => ({ job: `medium-${n}`, sessionProvider: providerScript, repo: 'o/a', branch: heads[n]![1], flow: { run: 'flow-b', step: 'build', occurrence: 1, kind: 'build' }, started: '2026-12-08T10:00:00Z', handled: true, outcome: true, role: { build: { candidates: [] }, risk: typeof built === 'string' ? built : 'medium' } }));
  writeFileSync(jobsFile, JSON.stringify([...jobs, ...medium]));
  if (!m) {
    m = memory();
    for (const number of numbers) m.green.set(`o/a#${number}`, { head: heads[number]![0], since: 0 });
  }
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { await cycle(m); } finally { console.log = log; writeFileSync(jobsFile, JSON.stringify(JSON.parse(readFileSync(jobsFile, 'utf8')).filter((j: Job) => !j.job.startsWith('medium-')))); merging(); writeFileSync(user, before); writeFileSync(compared, WORKFLOW); writeFileSync(treeFile, NO_LINKS); writeFileSync(baseFile, MAIN); writeFileSync(threadsFile, ''); writeFileSync(prs, '[]'); }
  return { lines, gh: readFileSync(calls, 'utf8').split('\n') };
};

test('watcher merge: the changed files come from GitHub\'s test merge of the judged head, not from the clone, so a workflow file the clone does not show still takes cl:needs-human', async () => {
  // feat/7-x changes a.txt alone in the clone's origin; GitHub's test merge of that head also adds a workflow file.
  const { lines, gh } = await gate([10]);
  assert.ok(lines.includes('o/a#10: not merged, labelled cl:needs-human: sensitive paths .github/workflows/ci.yml'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
  // owner.json keeps why, which the cedarloom command's overview shows.
  const { reason, cap } = JSON.parse(readFileSync(join(dir, 'owner.json'), 'utf8'))['o/a#10'];
  assert.deepEqual([reason, cap], ['not merged, labelled cl:needs-human: sensitive paths .github/workflows/ci.yml', null]);
});

test('watcher merge: a text that asks for changes and comes after the round began its reads, in the turn of the pull request before, holds the merge', async () => {
  const files = '[{"path":"a.txt","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]';
  const merged = async () => (await gate([9, 10], { files })).gh.filter((c) => c.startsWith('pr merge 10 ')).length;
  writeFileSync(lateText, `1\n${JSON.stringify({ author: 'o', association: 'OWNER', body: 'Please rename foo.', at: new Date().toISOString(), url: 'https://github.com/o/a/pull/10#issuecomment-3', editors: [] })}\n`);
  try { assert.equal(await merged(), 0); } finally { rmSync(lateText); writeFileSync(issueComments, '0\n'); }
  assert.equal(await merged(), 1);
});

test('watcher merge: a file a sensitive link of the default branch leads to, read from GitHub, takes cl:needs-human, and so does a tree GitHub truncates', async () => {
  // MAIN's .github/workflows is a link to ../ci; its blob comes base64 with a line break, as GitHub sends it.
  const files = '[{"path":"ci/x.yml","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]';
  const linked = await gate([10], { files, tree: '{"truncated":false,"links":[[".github/workflows","b1"]]}' });
  assert.ok(linked.lines.includes('o/a#10: not merged, labelled cl:needs-human: sensitive paths ci/x.yml'), linked.lines.join('\n'));
  assert.deepEqual(linked.gh.filter((c) => c.startsWith('pr merge')), []);
  const truncated = await gate([10], { files, tree: '{"truncated":true,"links":[]}' });
  assert.ok(truncated.lines.includes(`o/a#10: not merged, labelled cl:needs-human: the tree of ${MAIN.slice(0, 7)} is more than GitHub lists`), truncated.lines.join('\n'));
  assert.deepEqual(truncated.gh.filter((c) => c.startsWith('pr merge')), []);
});

// Each language: a test file, source files that are none, added lines that skip a test with what the reason names, and lines that hold nothing.
const SKIPS: { file: string; others: string[]; skips: [string, string][]; kept: string[] }[] = [
  { file: 'src/a.test.ts', others: ['src/a.ts'],
    skips: [["xit('a', () => {});", 'xit('], ["xtest('a', () => {});", 'xtest('], ["test.todo('a');", 'test.todo('], ["test.only('a', () => {});", '.only('], ["test.skip(process.platform === 'win32' || true, 'a');", '.skip('], ["// if (process.platform === 'win32') {\n  t.skip('a');", '.skip('], ["test.skip(process.platform !== 'windows', 'a');", '.skip(']],
    kept: ["test.skip(process.platform === 'win32', 'a');", "if (process.platform !== 'linux') {\n  t.skip('a');", 'process.exit(1);'] },
  { file: 'pkg/test_a.py', others: ['pkg/a.py', 'pkg/latest_a.py'],
    skips: [['@pytest.mark.skip(reason="a")', 'mark.skip'], ['@pytest.mark.skipif(sys.version_info < (3, 12), reason="a")', 'mark.skipif'], ['    pytest.skip("a")', 'pytest.skip('], ['@unittest.skip("a")', 'unittest.skip'], ['        self.skipTest("a")', 'skipTest('], ['    raise unittest.SkipTest("a")', 'SkipTest'], ['@pytest.mark.skipif(sys.platform == "win32" or True, reason="a")', 'mark.skipif'], ['@pytest.mark.skipif(sys.platform != "windows", reason="a")', 'mark.skipif']],
    kept: ['@pytest.mark.skipif(sys.platform == "win32", reason="a")', "@pytest.mark.skipif(not sys.platform.startswith('linux'), reason='a')", '@unittest.skipUnless(os.name == "nt", "a")', '    if platform.system() == "Darwin":\n        pytest.skip("a")'] },
  { file: 'pkg/a_test.go', others: ['pkg/a.go', 'test/a.go'],
    skips: [['\tt.Skip("a")', '.Skip('], ['\tt.Skipf("a %d", 1)', '.Skipf('], ['\tb.SkipNow()', '.SkipNow('], ['\tif testing.Short() {\n\t\tt.Skip("a")', '.Skip('], ['\tif runtime.GOOS == "windows" {\n\t}\n\tt.Skip("a")', '.Skip('], ['\tt.Skip("not on windows")', '.Skip(']],
    kept: ['\tif runtime.GOOS == "windows" {\n\t\tt.Skip("a")', '\tif runtime.GOOS != "linux" {\n\t\tt.SkipNow()'] },
  { file: 'tests/a.rs', others: ['src/a.rs', 'src/latest.rs'],
    skips: [['#[ignore]', '#[ignore'], ['#[ignore = "a"]', '#[ignore'], ['#[cfg_attr(all(), ignore)]', 'ignore']],
    kept: ['#[cfg_attr(windows, ignore)]', '#[cfg_attr(not(target_os = "linux"), ignore = "a")]', '#[cfg(unix)]'] },
  { file: 'spec/a_spec.rb', others: ['lib/a.rb', 'lib/latest.rb'],
    skips: [['  skip "a"', 'skip'], ['  pending', 'pending'], ['  xit "a" do', 'xit'], ['  it "a", skip: "b" do', 'skip:'], ['  it "a", :skip do', ':skip'], ['  before { skip "a" }', 'skip'], ['  skip "a" # if Gem.win_platform?', 'skip']],
    kept: ['  skip "a" if Gem.win_platform?', '  if RUBY_PLATFORM =~ /mswin|mingw/\n    skip "a"', '  it "a", skip: false do', '  skip = 1'] },
  { file: 'src/test/java/ATest.java', others: ['src/main/java/A.java', 'src/main/java/Latest.java'],
    skips: [['  @Disabled("a")', 'Disabled'], ['  @Ignore', 'Ignore'], ['  @org.junit.Ignore', 'Ignore'], ['  @Test(enabled = false)', 'enabled = false']],
    kept: ['  @DisabledOnOs(OS.WINDOWS)', '  @EnabledOnOs(OS.LINUX)', '  @Test(timeout = 5)'] },
  { file: 'src/commonTest/kotlin/A.kt', others: ['src/main/kotlin/A.kt'],
    skips: [['  @Ignore', 'Ignore'], ['  @Disabled', 'Disabled'], ['  xtest("a") {', 'xtest('], ['  test("a").config(enabled = false) {', 'enabled = false']],
    kept: ['  @DisabledOnOs(OS.WINDOWS)'] },
  { file: 'App.Tests/Helper.cs', others: ['App/A.cs', 'App/Contest/A.cs'],
    skips: [['  [Fact(Skip = "a")]', 'Skip'], ['  [Test, Ignore("a")]', 'Ignore'], ['  [Ignore]', 'Ignore'], ['  Assert.Ignore("a");', 'Assert.Ignore('], ['  Skip.If(true);', 'Skip.If(']],
    kept: ['  if (OperatingSystem.IsWindows())\n  {\n    Assert.Ignore("a");', '  Skip.IfNot(RuntimeInformation.IsOSPlatform(OSPlatform.Linux));', '  [Platform("Win")]', '  var a = b.Skip(1);'] },
  { file: 'tests/ATest.php', others: ['src/A.php'],
    skips: [["    $this->markTestSkipped('a');", 'markTestSkipped('], ["    $this->markTestIncomplete('a');", 'markTestIncomplete('], ["})->skip('a');", 'skip('], ['})->todo();', 'todo(']],
    kept: ["    if (PHP_OS_FAMILY === 'Windows') {\n      $this->markTestSkipped('a');", "})->skip(PHP_OS_FAMILY === 'Windows', 'a');", '    $a->skip(2);'] },
];
test('watcher merge: weakened tests by language: a deleted or newly skipped test holds the merge, a test for one platform and a source file do not', () => {
  const change = (path: string, status: string, patch: string) => ({ path, previousPath: null, status, additions: 1, patch });
  const added = (path: string, text: string) => weakenedTests([change(path, 'modified', `@@ -1,0 +2,3 @@\n+${text.replaceAll('\n', '\n+')}`)]);
  for (const { file, others, skips, kept } of SKIPS) {
    assert.deepEqual(weakenedTests([file, ...others].map((path) => change(path, 'removed', '@@ -1 +0,0 @@\n-a'))), [`${file} deleted`]);
    for (const [text, how] of skips) {
      assert.deepEqual(added(file, text), [`${file} adds ${how}`], text);
      assert.deepEqual(others.flatMap((path) => added(path, text)), [], text);
    }
    for (const text of kept) assert.deepEqual(added(file, text), [], text);
  }
  // The platform's line may stand unchanged above the skip; one the change removes, or one of another hunk, does not count.
  const go = (patch: string) => weakenedTests([change('a_test.go', 'modified', patch)]);
  assert.deepEqual(go('@@ -1,2 +1,3 @@\n \tif runtime.GOOS == "windows" {\n+\t\tt.Skip("a")\n \t}'), []);
  assert.deepEqual(go('@@ -1,3 +1,1 @@\n-\tif runtime.GOOS == "windows" {\n+\tt.Skip("a")'), ['a_test.go adds .Skip(']);
  assert.deepEqual(go('@@ -1 +1 @@\n \tif runtime.GOOS == "windows" {\n@@ -9,0 +9 @@\n+\tt.Skip("a")'), ['a_test.go adds .Skip(']);
});

test('watcher merge: at autonomy full a sensitivePaths file merges with a comment that names it; a built-in owner-only path still takes cl:needs-human', async () => {
  const files = '[{"path":"a.txt","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]';
  const held = await gate([10], { files, config: { sensitivePaths: ['a.txt'] } });
  assert.ok(held.lines.includes('o/a#10: not merged, labelled cl:needs-human: sensitive paths a.txt'), held.lines.join('\n'));
  const taken = await gate([10], { files, config: { sensitivePaths: ['a.txt'], ...atLevel('full') } });
  assert.ok(taken.lines.some((l) => l.startsWith('o/a#10: merged ') && l.endsWith('; merged without asking past sensitive paths a.txt')), taken.lines.join('\n'));
  const said = taken.gh.indexOf('pr comment 10 -R o/a --body-file -');
  assert.ok(said > taken.gh.findIndex((c) => c.startsWith('pr merge 10 ')) && taken.gh[said + 1]!.startsWith('input: CedarLoom decided without asking: the merge: sensitive paths a.txt.'), taken.gh.join('\n'));
  const { at, ...recorded } = JSON.parse(readFileSync(join(dir, 'choices.jsonl'), 'utf8').trim().split('\n').at(-1)!);
  assert.ok(Date.parse(at) > 0, at);
  assert.deepEqual(recorded, { task: 'o/a#10', reason: 'sensitive paths a.txt', ask: 'full', asks: 'high', choice: 'merge', url: 'https://github.com/o/a/pull/10#issuecomment-1', risk: 'critical', pull: 10, row: { action: 'sensitivePaths', risk: 'critical', answer: 'notify' } });
  // The sensitivePaths row alone, at the default level, lets the merge pass.
  const row = await gate([10], { files, config: { sensitivePaths: ['a.txt'], autonomy: { actions: { sensitivePaths: 'notify' } } } });
  assert.ok(row.lines.some((l) => l.startsWith('o/a#10: merged ') && l.endsWith('; merged without asking past sensitive paths a.txt')), row.lines.join('\n'));
  // At allow, read by the sensitivePaths row though the merge row asks, the merge posts no comment, and its line says allow.
  const listed = decisions();
  const quiet = await gate([10], { files, config: { sensitivePaths: ['a.txt'], autonomy: { actions: { sensitivePaths: 'allow' } } } });
  assert.ok(quiet.lines.some((l) => l.startsWith('o/a#10: merged ')), quiet.lines.join('\n'));
  assert.deepEqual(quiet.gh.filter((c) => c.startsWith('pr comment 10 ')), []);
  assert.deepEqual(decisions().slice(listed.length).map((d) => d['row']), [{ action: 'sensitivePaths', risk: 'critical', answer: 'allow' }]);
  const workflow = await gate([10], { config: atLevel('full') });
  assert.ok(workflow.lines.includes('o/a#10: not merged, labelled cl:needs-human: sensitive paths .github/workflows/ci.yml'), workflow.lines.join('\n'));
  assert.deepEqual(workflow.gh.filter((c) => c.startsWith('pr merge')), []);
});

// #10's branch holding main's tip, as the conflict follow-up test above leaves it, so that each grade test also runs alone.
const holdsMain = () => {
  try { git(origin, 'merge-base', '--is-ancestor', 'refs/heads/main', 'refs/heads/feat/7-x'); } catch {
    const copy = mkdtempSync(join(root, 'copy-'));
    git(copy, 'clone', '--quiet', '--branch', 'feat/7-x', origin, '.');
    git(copy, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'merge', '--quiet', '--no-edit', '--no-gpg-sign', 'origin/main');
    git(copy, 'push', '--quiet', 'origin', 'feat/7-x');
  }
};
const A_TXT = '[{"path":"a.txt","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]';
const ONE_WAY = ['Alignment: low - as the issue asks.', 'Impact: low - one file.', 'Verification: low - a test covers it.', 'Door: one-way - it rewrites stored data.', 'Error detection: low - the test fails on a regression.'];

// The lines of choices.jsonl.
const decisions = (): Record<string, unknown>[] => (existsSync(join(dir, 'choices.jsonl')) ? readFileSync(join(dir, 'choices.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
// o/a at level, as its entry sets it.
const atLevel = (level: string) => ({ repos: { 'o/a': { path: join(root, 'a'), autonomy: { level } } } });
const asksAt = (risk: string) => `o/a#10: not merged, labelled cl:needs-human: merge at ${risk} risk asks you first at ${tip('feat/7-x')}`;

test('watcher merge: a merge follows the merge row at its task\'s risk: the strictest level merges nothing and asks nobody, each looser one merges up to its risk, and one without a known risk counts as critical', async () => {
  holdsMain();
  for (const [config, merged, asked] of [
    [atLevel('low'), 'low', 'medium'], [atLevel('medium'), 'medium', 'high'], [atLevel('high'), 'high', 'critical'], [atLevel('full'), 'critical', null],
  ] as [object, Risk, Risk | null][]) {
    // The build job gives the class; without one its own label, which a session can set, gives none.
    const at = async (risk: Risk) => await gate([10], { files: A_TXT, config, ...(risk === 'critical' ? { built: false, labels: [{ name: 'cl:risk:low' }] } : { built: risk }) });
    const { lines } = await at(merged);
    assert.ok(lines.includes(`o/a#10: merged ${tip('feat/7-x')}`), lines.join('\n'));
    const { reason, risk, choice, pull, row } = decisions().at(-1)!;
    assert.deepEqual([reason, risk, choice, pull, row], [`a merge at ${merged} risk`, merged, 'merge', 10, { action: 'merge', risk: merged, answer: 'notify' }]);
    if (asked) {
      const { lines, gh } = await at(asked);
      assert.ok(lines.includes(asksAt(asked)), lines.join('\n'));
      assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
    }
  }
  const none = await gate([10], { files: A_TXT, config: atLevel('none'), built: 'low' });
  assert.ok(none.lines.includes('o/a#10: wait: nothing merges by itself here'), none.lines.join('\n'));
  assert.deepEqual(none.gh.filter((c) => /^pr (merge|comment)/.test(c) || c.includes('labels[]=')), []);
  // An issue's class above the pull request's own counts.
  const raised = await gate([10], { files: A_TXT, config: atLevel('medium'), grade: { closing: '[{"repo":"o/a","number":5}]', labels: ['cl:risk:high'] } });
  assert.ok(raised.lines.includes(asksAt('high')), raised.lines.join('\n'));
});

// A poll of #10 as the owner's GitHub App opened it, with the approval by the watcher on; the App's login is read already.
const APP = { client: 'Iv23liEXAMPLE', key: { file: '/none/key.pem' } };
const byApp = async (over: Gate, { config = {}, approve = true }: { config?: object; approve?: boolean } = {}) => {
  const m = memory();
  m.green.set('o/a#10', { head: tip('feat/7-x'), since: 0 });
  m.appBotCache = { key: `${APP.client}\0github.com\0${JSON.stringify(APP.key)}`, login: 'loom[bot]', at: Date.now() };
  return await gate([10], { m, author: 'app/loom', files: A_TXT, ...over, config: { workers: { tokens: { github: { app: { ...APP, approve } } } }, ...config } });
};

test('watcher approval: a merge that asks the owner, by the merge row or an owner path, gets no approval', async (t) => {
  holdsMain();
  // The rules of main kept by other tests ask for no approval, and those of this one hold for no other.
  const forget = () => rmSync(join(dir, 'branch-rules.json'), { force: true });
  forget();
  t.after(forget);
  const run = async (over: Gate, config: object = {}) => { const { lines, gh } = await byApp({ blocked: true, ...over }, { config }); return [lines.find((l) => l.startsWith('o/a#10: ')), gh.filter((c) => c.startsWith('api -X POST repos/o/a/pulls/10/reviews ')).length]; };
  assert.deepEqual(await run({}), [`o/a#10: approved ${tip('feat/7-x')}, merges on a later poll`, 1]);
  assert.deepEqual(await run({}, atLevel('low')), [asksAt('medium'), 0]);
  assert.deepEqual(await run({ files: WORKFLOW }), ['o/a#10: not merged, labelled cl:needs-human: sensitive paths .github/workflows/ci.yml', 0]);
});

test('watcher approval: a poll that holds the pull request takes back the watcher\'s approvals, one of an older head too, never a person\'s, and tries a failed one again', async (t) => {
  const head = tip('feat/7-x'), text = 'CedarLoom approves.\n\n<!-- cedarloom: agent -->';
  const given = [{ id: 1, head, author: 'me', body: text }, { id: 2, head: 'c'.repeat(40), author: 'me', body: text }, { id: 3, head, author: 'me', body: 'Good.' }, { id: 4, head, author: 'other', body: text }];
  writeFileSync(approvalsFile, `4\n${given.map((g) => JSON.stringify(g)).join('\n')}\n`);
  t.after(() => { writeFileSync(approvalsFile, '0\n'); rmSync(refuseFile, { force: true }); });
  const held: Gate = { labels: [{ name: 'cl:needs-human' }] };
  const taken = ({ gh }: Awaited<ReturnType<typeof gate>>) => gh.flatMap((c) => /^api -X PUT repos\/o\/a\/pulls\/10\/reviews\/(\d+)\/dismissals /.exec(c)?.[1] ?? []);
  writeFileSync(refuseFile, '');
  assert.match((await byApp(held)).lines.join('\n'), /o\/a#10 approval: may still stand, as it was not taken back, tried again on the next poll/);
  rmSync(refuseFile);
  assert.deepEqual(taken(await byApp(held)), ['1', '2']);
  // Pending checks hold it too. One that waits for the host alone keeps the approval of its head.
  assert.deepEqual(taken(await byApp({ conclusion: '' })), ['1', '2']);
  assert.deepEqual(taken(await byApp({ blocked: true })), ['2']);
  assert.deepEqual(taken(await byApp(held, { approve: false })), []);
});

test('watcher merge: a pull request whose merge waits gets one comment and the label, no second comment at a later poll or head, and nothing more while the label is on', async () => {
  holdsMain();
  const waits = { files: A_TXT, config: atLevel('low') };
  const writes = (gh: string[]) => gh.filter((c) => /^(pr (comment|merge|edit)|api -X)/.test(c) && !c.includes('/requested_reviewers '));
  const LABEL = 'api -X POST repos/o/a/issues/10/labels -f labels[]=cl:needs-human';
  const before = decisions().length;
  const first = await gate([10], waits);
  assert.deepEqual(writes(first.gh), ['pr comment 10 -R o/a --body-file -', LABEL]);
  const said = first.gh[first.gh.indexOf('pr comment 10 -R o/a --body-file -') + 1]!;
  assert.ok(said.startsWith('input: CedarLoom waits for you to merge this:') && !said.includes('cedarloom gate'), said);
  // The comment names no head, so it stands for each later one, also once the label was taken off.
  writeFileSync(issueComments, `1\n${JSON.stringify({ author: 'me', association: 'OWNER', body: 'CedarLoom waits for you to merge this: x\n\n<!-- cedarloom: agent -->', at: '2026-12-08T00:00:00Z', url: 'https://github.com/o/a/pull/10#issuecomment-2', editors: [] })}\n`);
  try {
    assert.deepEqual(writes((await gate([10], waits)).gh), [LABEL]);
    const m = memory(), labels = [{ name: 'cl:needs-human' }];
    for (let poll = 0; poll < 2; poll += 1) assert.deepEqual(writes((await gate([10], { ...waits, labels, m })).gh), []);
    // Each label is one stop on record, a poll while it is on none.
    assert.deepEqual(decisions().slice(before).map(({ at: _at, ...d }) => d), Array.from({ length: 2 }, () => ({ task: 'o/a#10', reason: 'a merge at medium risk', pull: 10, row: { action: 'merge', risk: 'medium', answer: 'ask' } })));
  } finally { writeFileSync(issueComments, '0\n'); }
});

test('watcher merge: where a flow run holds the pull request the ask opens its owner gate, whose approval merges that head at that risk and not at a higher one', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  const waits = { files: A_TXT, config: atLevel('low'), built: false }, owner = { name: 'cl:needs-human' };
  const seen = () => { const m = memory(); m.green.set('o/a#10', { head, since: 0 }); return m; };
  writeFileSync(jobsFile, JSON.stringify(JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' }))));
  const runId = prRun('flow-ask-10', head);
  try {
    const asked = await gate([10], waits);
    assert.ok(asked.lines.includes(asksAt('medium')), asked.lines.join('\n'));
    assert.deepEqual(Object.values(reduceRun(runId, readJournal(runId).events).gates).map((g) => [g.status, g.headSha, g.summary]), [['open', head, 'merge at medium risk asks you first']]);
    // An issue of the same number, as a GitLab project has beside a merge request, leaves the gate's record alone.
    ownerLabel('o/a', 10, 'issue', 'a question');
    ownerLift('o/a', 10, 'issue');
    const open = await gate([10], { ...waits, labels: [owner], m: seen() });
    assert.deepEqual(open.gh.filter((c) => c.startsWith('pr merge')), []);
    writeFileSync(headFile, `${head}\n`);
    gateCommand(['approve', 'o/a#10']);
    const rose = await gate([10], { ...waits, labels: [owner], grade: { closing: '[{"repo":"o/a","number":5}]', labels: ['cl:risk:high'] }, m: seen() });
    assert.ok(rose.lines.includes(asksAt('high')), rose.lines.join('\n'));
    // The approval took off the label its gate had set; one set since, for the higher risk or by you, holds the head.
    assert.deepEqual((await gate([10], { ...waits, labels: [owner], m: seen() })).gh.filter((c) => c.startsWith('pr merge')), []);
    // So does one you set again after you took the gate's off yourself: a poll without a green head saw it off.
    const file = join(dir, 'owner.json');
    writeFileSync(file, JSON.stringify({ 'o/a#10': { reason: 'x', cap: null, gate: head } }));
    await gate([10], { ...waits, conclusion: '' });
    assert.deepEqual((await gate([10], { ...waits, labels: [owner], m: seen() })).gh.filter((c) => c.startsWith('pr merge')), []);
    const merged = await gate([10], { ...waits, m: seen() });
    assert.ok(merged.lines.includes(`o/a#10: merged ${head}; the owner approved its gate at ${head}`), merged.lines.join('\n'));
  } finally {
    writeFileSync(jobsFile, before);
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

test('watcher merge: merge grade high holds: a one-way door or a body without the five lines takes cl:needs-human and one comment with the lines; at autonomy full it merges and says so', async () => {
  holdsMain();
  const held = await gate([10], { files: A_TXT, grade: { body: risk(...ONE_WAY) } });
  const head = tip('feat/7-x');
  assert.ok(held.lines.includes('o/a#10: not merged, labelled cl:needs-human: merge grade high (merge risk lines high)'), held.lines.join('\n'));
  assert.deepEqual(held.gh.filter((c) => c.startsWith('pr merge')), []);
  const said = held.gh.indexOf('pr comment 10 -R o/a --body-file -');
  assert.ok(said >= 0 && said < held.gh.indexOf('api -X POST repos/o/a/issues/10/labels -f labels[]=cl:needs-human'), held.gh.join('\n'));
  assert.ok(held.gh[said + 1]!.startsWith(`input: CedarLoom merge grade high at ${head}: merge risk lines high.`), held.gh[said + 1]);
  assert.ok(held.gh[said + 1]!.includes('- Door: one-way - it rewrites stored data.'), held.gh[said + 1]);
  const bare = await gate([10], { files: A_TXT, grade: { body: '## Summary\n\nThe change.\n' } });
  assert.ok(bare.lines.includes('o/a#10: not merged, labelled cl:needs-human: merge grade high (merge risk lines: no ## Merge risk section)'), bare.lines.join('\n'));
  // Low lines count only on the watcher's own pull request: a trusted bot's body may quote them from anywhere.
  const bot = await gate([10], { files: A_TXT, config: { trustedAuthors: ['renovate[bot]'] }, author: 'renovate[bot]' });
  assert.ok(bot.lines.includes("o/a#10: not merged, labelled cl:needs-human: merge grade high (merge risk lines: not counted on a pull request the watcher's login did not open)"), bot.lines.join('\n'));
  for (const level of ['low', 'medium']) {
    const asks = await gate([10], { files: A_TXT, config: atLevel(level), grade: { body: risk(...ONE_WAY) } });
    assert.ok(asks.lines.includes('o/a#10: not merged, labelled cl:needs-human: merge grade high (merge risk lines high)'), asks.lines.join('\n'));
  }
  const taken = await gate([10], { files: A_TXT, config: atLevel('full'), grade: { body: risk(...ONE_WAY) } });
  assert.ok(taken.lines.some((l) => l.startsWith('o/a#10: merged ') && l.endsWith('; merged without asking past merge grade high (merge risk lines high)')), taken.lines.join('\n'));
});

test('watcher merge: kaizen proposal merge hold: a pull request whose issue a kaizen proposal was filed or linked as takes cl:needs-human at a low grade and at autonomy full, until the owner approves its gate; one of a backlog proposal merges', async () => {
  holdsMain();
  const file = join(dir, 'proposals.jsonl'), at = '2026-12-01T00:00:00.000Z';
  const proposal = (n: number, origin: string, ...events: object[]) => [{ event: 'proposal.created', id: `${n}`.repeat(12), fingerprint: `${n}`.repeat(64), origin, repo: 'o/a', key: 'k', title: 't', why: 'w', impact: 'i', evidence: 'e', removal: true, body: 'b', at }, ...events.map((e) => ({ url: 'https://github.com/o/a/issues/5', ...e, id: `${n}`.repeat(12), fingerprint: `${n}`.repeat(64), repo: 'o/a', at }))];
  const filed = { event: 'proposal.filed', issue: 5 }, linked = { event: 'proposal.linked', issue: 5 };
  const write = (events: object[]) => writeFileSync(file, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const grade = { closing: '[{"repo":"o/a","number":5}]', labels: ['cl:risk:medium'] };
  const HELD = 'o/a#10: not merged, labelled cl:needs-human: merge grade high (o/a#5 is a filed kaizen proposal)';
  const merged = (r: { lines: string[] }) => r.lines.some((l: string) => l.startsWith('o/a#10: merged '));
  const jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  let runId;
  try {
    for (const events of [[filed], [{ ...filed, issue: null }, linked], [filed, { ...linked, issue: 6 }]]) {
      write(proposal(1, 'kaizen', ...events));
      const held = await gate([10], { files: A_TXT, grade });
      assert.ok(held.lines.includes(HELD), held.lines.join('\n'));
      assert.deepEqual(held.gh.filter((c) => c.startsWith('pr merge')), []);
    }
    const never = await gate([10], { files: A_TXT, grade, config: atLevel('full') });
    assert.ok(never.lines.includes(HELD), never.lines.join('\n'));
    // Without the closing line the issue of its flow run still holds it, and the owner's approval of the gate merges it.
    const head = tip('feat/7-x');
    writeFileSync(jobsFile, JSON.stringify(JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' }))));
    runId = 'flow-kaizen-10';
    appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'gated', risk: 'medium', issue: 5, pr: null, branch: 'feat/7-x', taskKeys: ['o/a#5'] });
    appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: head });
    judged(runId, head);
    const run = { files: A_TXT, grade: { labels: grade.labels }, built: false };
    const byRun = await gate([10], run);
    assert.ok(byRun.lines.includes(HELD), byRun.lines.join('\n'));
    writeFileSync(headFile, `${head}\n`);
    gateCommand(['approve', 'o/a#10']);
    const approved = await gate([10], { ...run, labels: [{ name: 'cl:needs-human' }] });
    assert.ok(approved.lines.some((l) => l.startsWith('o/a#10: merged ') && l.includes(`the owner approved its gate at ${head}`)), approved.lines.join('\n'));
    rmSync(runDir(runId), { recursive: true, force: true });
    writeFileSync(jobsFile, before);
    write(proposal(2, 'backlog', filed));
    const backlog = await gate([10], { files: A_TXT, grade });
    assert.ok(merged(backlog), backlog.lines.join('\n'));
    writeFileSync(file, '{"event":\n');
    const unread = await gate([10], { files: A_TXT, grade });
    assert.ok(!merged(unread) && unread.lines.some((l) => l.includes('proposals.jsonl:1: invalid JSON')), unread.lines.join('\n'));
  } finally {
    rmSync(file, { force: true });
    // The unreadable file's failed step, which a later test must not find.
    rmSync(join(dir, 'notices.json'), { force: true });
    if (runId) rmSync(runDir(runId), { recursive: true, force: true });
    writeFileSync(jobsFile, before);
  }
});

test('watcher merge: owner gate opened: a merge held at grade high opens one owner gate on its head in its flow run\'s journal, and the next poll on that head opens none', async () => {
  holdsMain();
  const head = tip('feat/7-x'), runId = prRun('flow-gate-10', head);
  try {
    await gate([10], { files: A_TXT, grade: { body: risk(...ONE_WAY) } });
    await gate([10], { files: A_TXT, grade: { body: risk(...ONE_WAY) } });
    const { events } = readJournal(runId);
    assert.deepEqual(events.filter((e) => e.event === 'gate.opened').map((e) => [e.kind, e.headSha]), [['owner', head]]);
    assert.deepEqual(Object.values(reduceRun(runId, events).gates).map((g) => [g.status, g.headSha]), [['open', head]]);
  } finally { rmSync(runDir(runId), { recursive: true, force: true }); }
});

test('watcher merge: gate approve head: approve on the open owner gate appends gate.resolved, the next poll merges that head, and a moved head does not merge', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  // built: false, as the flow run gives the pull request its class.
  const held = { files: A_TXT, grade: { body: risk(...ONE_WAY) }, built: false };
  // Every listed worker ran in the srt sandbox, so none could write the run journal.
  writeFileSync(jobsFile, JSON.stringify(JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' }))));
  const runId = prRun('flow-gate-10', head);
  try {
    await gate([10], held);
    // Labelled since: one memory keeps the skip of the poll before the approval, which GitHub does not show.
    const m = memory(), labels = [{ name: 'cl:needs-human' }];
    m.green.set('o/a#10', { head, since: 0 });
    assert.ok((await gate([10], { ...held, labels, m })).lines.some((l) => l.startsWith('o/a#10: skip: ')));
    writeFileSync(headFile, `${head}\n`);
    assert.deepEqual(gateCommand(['approve', 'o/a#10']), { task: 'o/a#10', pr: 10, run: runId, gate: `owner-${head}`, head, decision: 'approved' });
    assert.deepEqual(readJournal(runId).events.filter((e) => e.event === 'gate.resolved').map((e) => [e.decision, e.headSha, e.authenticated]), [['approved', head, true]]);
    const merged = await gate([10], { ...held, labels, m });
    assert.ok(merged.lines.some((l) => l.startsWith('o/a#10: merged ') && l.endsWith(`; the owner approved its gate at ${head} past merge grade high (merge risk lines high)`)), merged.lines.join('\n'));
    // A new head waits for its flow run to judge it: the approval of the old one does not carry.
    const next = git(origin, 'commit-tree', `${head}^{tree}`, '-p', head, '-m', 'moved');
    git(origin, 'update-ref', 'refs/heads/feat/7-x', next);
    const moved = await gate([10], held);
    assert.ok(moved.lines.includes(`o/a#10: skip: its flow run ${runId} judges ${next}`), moved.lines.join('\n'));
    assert.deepEqual(moved.gh.filter((c) => c.startsWith('pr merge')), []);
  } finally {
    git(origin, 'update-ref', 'refs/heads/feat/7-x', head);
    writeFileSync(jobsFile, before);
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

test('watcher merge: gate flow run pull request: a pull request a flow run holds gets its owner gate in the run\'s journal at merge grade high once the run waits at no gate of its own step, which gate approve resolves by the pull request, and the next poll merges that head', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  // built: false, as the flow run gives the pull request its class.
  const held = { files: A_TXT, grade: { body: risk(...ONE_WAY) }, built: false };
  const runId = 'flow-pr-10';
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'gated', risk: 'medium', issue: 7, pr: null, branch: 'feat/7-x', taskKeys: ['o/a#7'] });
  appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: head });
  judged(runId, head);
  // Every listed worker ran in the srt sandbox, so none could write the run journal.
  writeFileSync(jobsFile, JSON.stringify(JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' }))));
  // The run waits at an owner gate of its own step, on a head the pull request no longer holds.
  const older = 'b'.repeat(40);
  appendEvent(runId, { event: 'gate.opened', gateId: 'merge.1', kind: 'owner', headSha: older, step: 'merge' });
  const gates = () => Object.values(reduceRun(runId, readJournal(runId).events).gates).map((g) => [g.gateId, g.kind, g.status]);
  try {
    await gate([10], held);
    assert.deepEqual(gates(), [['merge.1', 'owner', 'open']]);
    assert.deepEqual(gateCommand(['approve', 'o/a#10']), { task: 'o/a#10', pr: 10, run: runId, gate: 'merge.1', head: older, decision: 'approved' });
    await gate([10], held);
    assert.deepEqual(gates(), [['merge.1', 'owner', 'resolved'], [`owner-${head}`, 'owner', 'open']]);
    const m = memory(), labels = [{ name: 'cl:needs-human' }];
    m.green.set('o/a#10', { head, since: 0 });
    writeFileSync(headFile, `${head}\n`);
    assert.deepEqual(gateCommand(['approve', 'o/a#10']), { task: 'o/a#10', pr: 10, run: runId, gate: `owner-${head}`, head, decision: 'approved' });
    const merged = await gate([10], { ...held, labels, m });
    // The run's issue counts in the grade, which this gh cannot read.
    assert.ok(merged.lines.some((l) => l.startsWith('o/a#10: merged ') && l.endsWith(`; the owner approved its gate at ${head} past merge grade high (merge risk lines high; o/a#7 cannot be read)`)), merged.lines.join('\n'));
  } finally {
    writeFileSync(jobsFile, before);
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

const ROWS = '**Done when:**\n- **Met:** The page loads.\n- **Not met:** The logo is dark. It waits on the design.\n- The print view: not checked, no printer here.\n\n';
const UNMET = 'Done when rows not met or not checked: "Not met: The logo is dark. It waits on the design.", "The print view: not checked, no printer here."';

test('watcher merge: unmet rows hold: a Done when row that is not met or not checked takes cl:needs-human whoever opened the pull request, with one comment per head, and at autonomy full stays open and says why', async () => {
  holdsMain();
  const head = tip('feat/7-x'), grade = { body: `${ROWS}${risk(...LOW)}` };
  const labelled = 'api -X POST repos/o/a/issues/10/labels -f labels[]=cl:needs-human';
  const held = await gate([10], { files: A_TXT, grade });
  assert.ok(held.lines.includes(`o/a#10: not merged, labelled cl:needs-human: ${UNMET}`), held.lines.join('\n'));
  const said = held.gh.indexOf('pr comment 10 -R o/a --body-file -');
  assert.ok(said >= 0 && said < held.gh.indexOf(labelled), held.gh.join('\n'));
  const asked = held.gh[said + 1] ?? '';
  assert.ok(asked.startsWith(`input: CedarLoom holds the merge for unmet Done when rows at ${head}:`) && asked.includes('The print view: not checked, no printer here.'), asked);
  const bot = await gate([10], { files: A_TXT, grade, config: { trustedAuthors: ['renovate[bot]'] }, author: 'renovate[bot]' });
  assert.ok(bot.lines.some((l) => l.startsWith('o/a#10: not merged, labelled cl:needs-human: ') && l.endsWith(UNMET)), bot.lines.join('\n'));
  const never = await gate([10], { files: A_TXT, grade, config: atLevel('full') });
  assert.ok(never.lines.includes(`o/a#10: not merged, left open: ${UNMET}`), never.lines.join('\n'));
  assert.ok(never.gh.some((c) => c.startsWith('input: CedarLoom holds the merge for unmet Done when rows at ')) && !never.gh.includes(labelled), never.gh.join('\n'));
  for (const { gh } of [held, bot, never]) assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
  // The comment on the head, as the watcher's --jq filter reads it, is not posted again.
  writeFileSync(issueComments, `1\n${JSON.stringify({ author: 'me', association: 'OWNER', body: `CedarLoom holds the merge for unmet Done when rows at ${head}: x\n\n<!-- cedarloom: agent -->`, at: '2026-12-08T00:00:00Z', url: 'https://github.com/o/a/pull/10#issuecomment-2', editors: [] })}\n`);
  try {
    const again = await gate([10], { files: A_TXT, grade });
    assert.ok(again.lines.includes(`o/a#10: not merged, labelled cl:needs-human: ${UNMET}`), again.lines.join('\n'));
    assert.deepEqual(again.gh.filter((c) => c.startsWith('pr comment 10 ')), []);
  } finally { writeFileSync(issueComments, '0\n'); }
});

test('watcher merge: unmet rows accepted: the owner\'s approval of the gate that names the rows merges the head past them, but not past a row written later or a gate opened for the merge grade alone', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  const labels = [{ name: 'cl:needs-human' }], body = (rows: string, lines: string[]) => ({ files: A_TXT, grade: { body: `${rows}${risk(...lines)}` }, built: false });
  const seen = () => { const m = memory(); m.green.set('o/a#10', { head, since: 0 }); return m; };
  writeFileSync(jobsFile, JSON.stringify(JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' }))));
  const runId = prRun('flow-rows-10', head), other = 'flow-rows-11';
  try {
    await gate([10], body(ROWS, LOW));
    writeFileSync(headFile, `${head}\n`);
    gateCommand(['approve', 'o/a#10']);
    const later = await gate([10], { ...body(ROWS.replace('\n\n', '\n- **Not met:** A later row.\n\n'), LOW), labels, m: seen() });
    assert.ok(later.lines.some((l) => l.startsWith('o/a#10: not merged, ') && l.endsWith('"Not met: A later row."')), later.lines.join('\n'));
    // The approval took its label off.
    const merged = await gate([10], { ...body(ROWS, LOW), m: seen() });
    assert.ok(merged.lines.includes(`o/a#10: merged ${head}; the owner accepted ${UNMET}`), merged.lines.join('\n'));
    // One of the accepted rows met since leaves the other accepted; a grade that rose to high since is not.
    const fewer = await gate([10], { ...body(ROWS.replace('**Not met:** The', '**Met:** The'), LOW), m: seen() });
    assert.ok(fewer.lines.some((l) => l.startsWith(`o/a#10: merged ${head}; the owner accepted `)), fewer.lines.join('\n'));
    const rose = await gate([10], { ...body(ROWS, ONE_WAY), m: seen() });
    assert.ok(rose.lines.some((l) => l.startsWith('o/a#10: not merged, labelled cl:needs-human: merge grade high')), rose.lines.join('\n'));
    rmSync(runDir(runId), { recursive: true, force: true });
    prRun(other, head);
    await gate([10], body('', ONE_WAY));
    writeFileSync(headFile, `${head}\n`);
    gateCommand(['approve', 'o/a#10']);
    const graded = await gate([10], { ...body(ROWS, ONE_WAY), labels, m: seen() });
    assert.ok(graded.lines.includes(`o/a#10: not merged, labelled cl:needs-human: ${UNMET}`), graded.lines.join('\n'));
  } finally {
    writeFileSync(jobsFile, before);
    for (const r of [runId, other]) rmSync(runDir(r), { recursive: true, force: true });
  }
});

// A row that is left out or names a proof that does not exist merges work nobody did, and nothing else would tell.
test('watcher merge: rows held against the ticket: a missing row, a skipped check, a missing file and a missing test each hold a flow run\'s pull request until the owner accepts them; a complete list merges, and so does the same text on one no run built', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8'), runId = 'flow-fit-10';
  const PAGE = '- The page loads: met, CI runs "page: the owner\'s page loads" in test/page.test.mts.\n', LOGO = '- The logo is now dark: met, the CI job `checks` passes.\n';
  const body = (...rows: string[]) => ({ files: A_TXT, grade: { body: `**Done when:**\n${rows.join('')}\n${risk(...LOW)}` } });
  const merged = `o/a#10: merged ${head}`, asked = 'Done when rows not met or not checked: ';
  const skipped = body(PAGE, LOGO.replace('checks', 'site')), unfit = `${asked}"The logo is now dark: met, the CI job \`site\` passes." (the check site is skipped on this head, not passed)`;
  const person = await gate([10], skipped);
  assert.ok(person.lines.includes(merged), person.lines.join('\n'));
  writeFileSync(jobsFile, JSON.stringify(JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' }))));
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'medium', issue: 5, pr: null, branch: 'feat/7-x', taskKeys: ['o/a#5'] });
  recordStart(runId);
  const ticket = join(mkdtempSync(join(tmpdir(), 'ticket-')), 'issue.md');
  writeFileSync(ticket, '**Done when:**\n\n- [ ] The page loads. Check: `node --test test/page.test.mts`\n- [ ] The logo is dark. Check: `pnpm test`\n');
  recordArtifact(runId, { sourcePath: ticket, name: 'issue.md', kind: 'issue-body' });
  appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: head });
  judged(runId, head);
  try {
    const held: [Gate, string][] = [
      [skipped, unfit],
      [body(PAGE), `${asked}"The logo is dark." (an item of the ticket without a row)`],
      [body(PAGE.replace('in test/page', 'in test/gone'), LOGO), `${asked}"The page loads: met, CI runs 'page: the owner's page loads' in test/gone.test.mts." (no file test/gone.test.mts on this head)`],
      [body(PAGE.replace('page loads"', 'page prints"'), LOGO), `${asked}"The page loads: met, CI runs 'page: the owner's page prints' in test/page.test.mts." (no test page: the owner's page prints in test/page.test.mts)`],
    ];
    for (const [text, why] of held) {
      const { lines, gh } = await gate([10], { ...text, built: false });
      assert.ok(lines.includes(`o/a#10: not merged, labelled cl:needs-human: ${why}`), lines.join('\n'));
      assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
      if (text !== skipped) continue;
      // The approval covers the row its gate names, and none of the texts below.
      writeFileSync(headFile, `${head}\n`);
      gateCommand(['approve', 'o/a#10']);
      const accepted = await gate([10], { ...text, built: false });
      assert.ok(accepted.lines.includes(`${merged}; the owner accepted ${unfit}`), accepted.lines.join('\n'));
    }
    const complete = await gate([10], { ...body(PAGE, LOGO), built: false });
    assert.ok(complete.lines.includes(merged), complete.lines.join('\n'));
  } finally {
    writeFileSync(jobsFile, before);
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

test('watcher merge: flow run merge grade: a pull request a critical flow run holds takes its critical review and grades high whatever its body\'s merge risk lines say', async () => {
  holdsMain();
  const runId = 'flow-grade-10';
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'critical', issue: 7, pr: null, branch: 'feat/7-x', taskKeys: ['o/a#7'] });
  recordStart(runId);
  const head = tip('feat/7-x');
  appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: head });
  try {
    // A head the run's gates did not judge yet is the run's to review, not a review follow-up's of the poll.
    const unjudged = await gate([10], { files: A_TXT, grade: { body: risk(...LOW) } });
    assert.ok(unjudged.lines.includes(`o/a#10: skip: its flow run ${runId} judges ${head}`), unjudged.lines.join('\n'));
    // Judged, the run's class holds the pull request's review gate too, over its build job's lower one: it waits for a critical review.
    judged(runId, head);
    const unreviewed = await gate([10], { files: A_TXT, grade: { body: risk(...LOW) } });
    assert.ok(unreviewed.lines.some((l) => l.startsWith(`o/a#10: wait: no valid verdicts at ${head}: a full review`)), unreviewed.lines.join('\n'));
  } catch (e) { rmSync(runDir(runId), { recursive: true, force: true }); throw e; }
  appendEvent(runId, { event: 'verdict.recorded', step: 'review', reviewer: 'opus', verdict: 'pass', treeSha: git(origin, 'rev-parse', `${head}^{tree}`), baseSha: git(origin, 'merge-base', head, MAIN), headSha: head, ruleHash: ruleHashOf('critical', FLOW.gates.critical) });
  try {
    const { lines } = await gate([10], { files: A_TXT, grade: { body: risk(...LOW) } });
    // Its issue counts too, which this gh cannot read.
    assert.ok(lines.includes('o/a#10: not merged, labelled cl:needs-human: merge grade high (o/a#7 cannot be read; its build ran as critical work)'), lines.join('\n'));
  } finally { rmSync(runDir(runId), { recursive: true, force: true }); }
});

test('watcher merge: flow run closed event: a flow run\'s merged pull request that no job holds gets one closed event in tasks.jsonl, none once it merged before watch.logDays', async () => {
  holdsMain();
  const runId = 'flow-pr-21', tasksFile = join(dir, 'tasks.jsonl');
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'gated', risk: 'medium', issue: 21, pr: null, branch: 'feat/21-x', taskKeys: ['o/a#21'] });
  appendEvent(runId, { event: 'pr.pushed', pr: 21, headSha: tip('feat/7-x') });
  // One merged before watch.logDays gets none: retention dropped its task's events and would drop a new one again.
  appendEvent('flow-pr-22', { event: 'run.started', repo: 'o/a', template: 'gated', risk: 'medium', issue: 22, pr: null, branch: 'feat/22-x', taskKeys: ['o/a#22'] });
  appendEvent('flow-pr-22', { event: 'pr.pushed', pr: 22, headSha: tip('feat/7-x') });
  const closed = () => readFileSync(tasksFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === 'closed').map((e) => [e.repo, e.issue, e.pr, e.state]);
  try {
    writeFileSync(tasksFile, '');
    await gate([10], { files: A_TXT });
    assert.deepEqual(closed(), [['o/a', 21, 21, 'merged']]);
    await gate([10], { files: A_TXT });
    assert.deepEqual(closed(), [['o/a', 21, 21, 'merged']]);
  } finally {
    writeFileSync(tasksFile, '');
    for (const r of [runId, 'flow-pr-22']) rmSync(runDir(r), { recursive: true, force: true });
  }
});

test('watcher merge: a job\'s merged pull request keeps one closed event where the watcher ended before jobs.json said so', async () => {
  holdsMain();
  const jobsFile = join(dir, 'jobs.json'), tasksFile = join(dir, 'tasks.jsonl'), before = readFileSync(jobsFile, 'utf8');
  writeFileSync(tasksFile, '');
  try {
    for (let start = 0; start < 2; start++) {
      writeFileSync(jobsFile, JSON.stringify([{ job: 'j21', sessionProvider: providerScript, repo: 'o/a', pr: 21, followUp: true, branch: 'feat/21-x', started: '2026-12-08T10:00:00Z', handled: true, outcome: true }]));
      await gate([10], { files: A_TXT, built: false });
    }
    const events = readFileSync(tasksFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => e.event === 'closed');
    assert.deepEqual(events.map((e) => [e.repo, e.pr, e.state]), [['o/a', 21, 'merged']]);
  } finally {
    writeFileSync(jobsFile, before);
    writeFileSync(tasksFile, '');
  }
});

test('watcher merge: gate flow run: a task whose flow run waits on a gate gets that gate resolved, while no worker ran without a sandbox', () => {
  const jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  const runId = 'flow-gate-77', other = 'flow-gate-mr-77', head = 'a'.repeat(40);
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'gated', risk: 'medium', issue: 77, taskKeys: ['o/a#77'] });
  appendEvent(runId, { event: 'gate.opened', gateId: 'approve.1', kind: 'owner', headSha: head, step: 'approve' });
  const listed = (sandbox: string) => JSON.stringify([...JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' })), { job: 'loose', sessionProvider: providerScript, repo: 'o/a', branch: 'x', started: '2026-12-08T10:00:00Z', sandbox }]);
  try {
    writeFileSync(jobsFile, listed('none'));
    assert.throws(() => gateCommand(['approve', 'o/a#77']), /worker loose ran without a sandbox/);
    writeFileSync(jobsFile, listed('srt'));
    assert.throws(() => gateCommand(['approve', 'o/a#77', '--head', 'b'.repeat(40)]), /is not the head of its gate/);
    // An issue and a merge request that share a number (GitLab) name two runs: --head picks the gate.
    appendEvent(other, { event: 'run.started', repo: 'o/a', template: 'gated', risk: 'medium', issue: 5, pr: 77, taskKeys: ['o/a#5'] });
    appendEvent(other, { event: 'gate.opened', gateId: `owner-${'c'.repeat(40)}`, kind: 'owner', headSha: 'c'.repeat(40) });
    assert.throws(() => gateCommand(['reject', 'o/a#77']), /names the flow run .+ pass --head/);
    assert.deepEqual(gateCommand(['reject', 'o/a#77', '--head', head]), { task: 'o/a#77', run: runId, gate: 'approve.1', head, decision: 'rejected' });
    // So is a number whose issue's run waits on no gate.
    assert.throws(() => gateCommand(['approve', 'o/a#77']), /names the flow run flow-gate-mr-77 .+ pass --head/);
    rmSync(runDir(other), { recursive: true, force: true });
    assert.equal(reduceRun(runId, readJournal(runId).events).gates['approve.1']!.decision, 'rejected');
    assert.throws(() => gateCommand(['approve', 'o/a#77']), /no open gate/);
  } finally {
    writeFileSync(jobsFile, before);
    for (const r of [runId, other]) rmSync(runDir(r), { recursive: true, force: true });
  }
});

test('watcher merge: approved head merges once its threads are resolved', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  const held = { files: A_TXT, grade: { body: risk(...ONE_WAY) }, config: { flow: { gates: { review: 'high' }, followUps: 0 } }, built: false };
  const thread = { id: 'PRRT_1', comment: '41', bot: true, author: 'coderabbitai[bot]', path: 'a.txt', line: 1, outdated: false, url: 'https://github.com/o/a/pull/10#discussion_r41', body: 'handle null', answeredBy: null };
  writeFileSync(jobsFile, JSON.stringify(JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' }))));
  const runId = prRun('flow-gate-10', head);
  try {
    await gate([10], held);
    const m = memory(), labels = [{ name: 'cl:needs-human' }];
    m.green.set('o/a#10', { head, since: 0 });
    // An unapproved head keeps its cached skip, a new thread or not.
    const unapproved = await gate([10], { ...held, labels, m });
    assert.ok(unapproved.lines.includes('o/a#10: skip: it waits for the owner (cl:needs-human)'), unapproved.lines.join('\n'));
    const cached = await gate([10], { ...held, labels, threads: [thread], m });
    assert.deepEqual(cached.lines.filter((l) => l.startsWith('o/a#10: ')), [], cached.lines.join('\n'));
    assert.deepEqual(cached.gh.filter((c) => c.startsWith('pr merge')), [], cached.gh.join('\n'));
    // Approve the owner gate at head while one review thread stays unresolved.
    writeFileSync(headFile, `${head}\n`);
    assert.deepEqual(gateCommand(['approve', 'o/a#10']), { task: 'o/a#10', pr: 10, run: runId, gate: `owner-${head}`, head, decision: 'approved' });
    const open = await gate([10], { ...held, labels, threads: [thread], m });
    assert.ok(open.lines.includes(`o/a#10: needs-human: 0 follow-ups ran and still 1 unresolved review thread(s) at ${head}`), open.lines.join('\n'));
    assert.deepEqual(open.gh.filter((c) => c.startsWith('pr merge')), []);
    // The approval took its label off, and the one the thread brought goes with the thread: the next poll merges.
    const resolved = await gate([10], { ...held, threads: [], m });
    assert.ok(resolved.lines.includes(`o/a#10: merged ${head}; the owner approved its gate at ${head} past merge grade high (merge risk lines high)`), resolved.lines.join('\n'));
    assert.deepEqual(resolved.gh.filter((c) => c.startsWith('pr merge')), [`pr merge 10 -R o/a --squash --match-head-commit ${head}`]);
  } finally {
    writeFileSync(jobsFile, before);
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

test('watcher merge: gate approval after an unsandboxed job is cleaned: a worker without a sandbox that left jobs.json after the flow run started voids an approval, one that left before it does not', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), record = join(dir, 'unsandboxed.json'), before = readFileSync(jobsFile, 'utf8');
  const held = { files: A_TXT, grade: { body: risk(...ONE_WAY) }, built: false }, labels = [{ name: 'cl:needs-human' }];
  const listed = JSON.parse(before).map((j: Job) => ({ ...j, sandbox: 'srt' }));
  // A worker of another task ran without a sandbox after #10's flow run started, listed until the cleanup drops its record.
  const loose = { job: 'loose-11', sessionProvider: providerScript, repo: 'o/a', pr: 11, branch: 'feat/8-x', started: '2026-12-08T10:00:00Z', handled: true, outcome: true, sandbox: 'none', role: { build: { candidates: [] }, risk: 'medium' } };
  writeFileSync(jobsFile, JSON.stringify([...listed, loose]));
  const runId = prRun('flow-gate-10', head);
  const poll = async () => {
    const m = memory();
    m.green.set('o/a#10', { head, since: 0 });
    return (await gate([10], { ...held, labels, m })).lines.filter((l) => l.startsWith('o/a#10: '));
  };
  try {
    await gate([10], held);
    writeJobs(listed);
    // The approval it could have written into the run's journal, as `cedarloom gate approve` writes it.
    appendEvent(runId, { event: 'gate.resolved', gateId: `owner-${head}`, decision: 'approved', actor: 'owner', authenticated: true, headSha: head });
    assert.deepEqual(JSON.parse(readFileSync(record, 'utf8')).job, 'loose-11');
    const voided = await poll();
    assert.ok(voided.some((l) => l.startsWith('o/a#10: skip: ')) && !voided.some((l) => l.startsWith('o/a#10: merged ')), voided.join('\n'));
    // One whose pull request merged (#21, which gh reads as merged) leaves jobs.json in the very poll that reads the approval, and is
    // recorded before that read.
    rmSync(record);
    const removes = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', result: null } : cmd === 'cleanup' ? { job: id, removed: true } : { job: id, stopped: true }));
`);
    writeFileSync(jobsFile, JSON.stringify([...listed, { ...loose, sessionProvider: removes, pr: 21, branch: 'feat/21-x', closed: true }]));
    const retired = await poll();
    assert.ok(!retired.some((l) => l.startsWith('o/a#10: merged ')), retired.join('\n'));
    assert.equal(JSON.parse(readFileSync(record, 'utf8')).job, 'loose-11');
    // One that left jobs.json before the flow run started could not have written its journal.
    writeFileSync(record, JSON.stringify({ job: 'loose-11', until: '2026-12-08T09:00:00.000Z' }));
    const merged = await poll();
    assert.ok(merged.some((l) => l.startsWith('o/a#10: merged ') && l.endsWith(`; the owner approved its gate at ${head} past merge grade high (merge risk lines high)`)), merged.join('\n'));
  } finally {
    writeFileSync(jobsFile, before);
    rmSync(record, { force: true });
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

test('watcher merge: merge grade medium waits for hours: it merges inside mergeHours and with none set, and waits outside them', async () => {
  holdsMain();
  const at = (hours: number) => { const d = new Date(Date.now() + hours * 3_600_000); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const medium = { body: risk(LOW[0]!, 'Impact: medium - the merge step of every repository.', ...LOW.slice(2)) };
  const later = `${at(2)}-${at(3)}`;
  const waits = await gate([10], { files: A_TXT, config: { mergeHours: later }, grade: medium });
  assert.ok(waits.lines.includes(`o/a#10: wait: merge grade medium (merge risk lines medium), merges within mergeHours ${later}`), waits.lines.join('\n'));
  assert.deepEqual(waits.gh.filter((c) => c.startsWith('pr merge') || c.startsWith('pr comment')), []);
  for (const config of [{}, { mergeHours: false }]) mergedLine(await gate([10], { files: A_TXT, config, grade: medium }), '; merge grade medium (merge risk lines medium)');
  const merges = await gate([10], { files: A_TXT, config: { mergeHours: `${at(-1)}-${at(1)}` }, grade: medium });
  assert.ok(merges.lines.some((l) => l.startsWith('o/a#10: merged ') && l.endsWith('; merge grade medium (merge risk lines medium)')), merges.lines.join('\n'));
});

test('watcher merge: merge grade takes the highest: low merge risk lines with a critical closing issue, or with a build agent whose merges were reverted, grade high', async () => {
  holdsMain();
  const issue = await gate([10], { files: A_TXT, grade: { closing: '[{"repo":"o/a","number":5}]', labels: ['cl:risk:critical'] } });
  assert.ok(issue.lines.includes('o/a#10: not merged, labelled cl:needs-human: merge grade high (o/a#5 Risk critical)'), issue.lines.join('\n'));
  // #10's ended build job ran on codex, two of whose five merged changes a commit reverted.
  const jobsFile = join(dir, 'jobs.json'), tasksFile = join(dir, 'tasks.jsonl'), before = readFileSync(jobsFile, 'utf8');
  const day = (d: number) => `2026-12-0${d}T00:00:00.000Z`;
  const events = [1, 2, 3, 4, 5].flatMap((i) => [
    { at: day(i), repo: 'o/b', issue: i, pr: i, event: 'ended', job: `b${i}`, kind: 'build', start: day(i), exitAt: null, active: 0, waits: {}, ownerWaits: [], outcome: null, sessionProvider: 'x', agent: 'codex', model: null, effort: null },
    { at: day(i + 1), repo: 'o/b', issue: i, pr: i, event: 'closed', state: 'merged', pushed: day(i), opened: day(i), ci: [], reviews: [], questions: 0, owner: [], mergeCommit: `m${i}` },
    ...(i <= 2 ? [{ at: day(i + 2), repo: 'o/b', issue: i, pr: i, event: 'reverted', merge: `m${i}`, commit: `r${i}` }] : []),
  ]);
  let reverted;
  try {
    writeFileSync(jobsFile, JSON.stringify([{ job: 'build', sessionProvider: providerScript, repo: 'o/a', branch: 'feat/7-x', flow: { run: 'flow-b', step: 'build', occurrence: 1, kind: 'build' }, agent: 'codex', started: '2026-12-08T10:00:00Z', handled: true, outcome: true, role: { build: { candidates: [] }, risk: 'medium' } }]));
    writeFileSync(tasksFile, events.map((e) => JSON.stringify(e)).join('\n') + '\n');
    reverted = await gate([10], { files: A_TXT });
  } finally { writeFileSync(jobsFile, before); writeFileSync(tasksFile, ''); }
  assert.ok(reverted.lines.includes('o/a#10: not merged, labelled cl:needs-human: merge grade high (revert rate of codex 2 of 5 merged)'), reverted.lines.join('\n'));
});

// main is red at MAIN while act runs: ci's checks failed in run 31, which the pull requests' checks hold too.
const onRedMain = async (act: () => void | Promise<void>) => {
  const red = { name: 'main', target: { oid: MAIN, statusCheckRollup: { state: 'FAILURE' } } };
  writeFileSync(repoFile, `${JSON.stringify({ data: { repository: { defaultBranchRef: red, f0: null, f1: null, f2: null, f3: null } } })}\n`);
  writeFileSync(mainChecks, `${JSON.stringify({ name: 'checks', status: 'COMPLETED', conclusion: 'FAILURE', startedAt: '2026-12-08T00:00:00Z', detailsUrl: 'https://github.com/o/a/actions/runs/31/job/1', checkSuite: { workflowRun: { databaseId: 31, workflow: { name: 'ci' } } } })}\n`);
  holdsMain();
  try { await act(); } finally {
    repoAnswer(null);
    writeFileSync(mainChecks, GREEN_MAIN);
    for (const runId of ['vfix', 'flow-red-10', 'flow-red-other']) rmSync(runDir(runId), { recursive: true, force: true });
  }
};
// The ended red fix run of MAIN on branch, of risk, whose pull request #10 its gates judged at head; none with head null.
const redFixRun = (runId: string, branch: string, head: string | null, template = 'builtin/implement-review', risk: Risk = 'high') => {
  rmSync(runDir(runId), { recursive: true, force: true });
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template, risk, issue: null, pr: null, branch, taskKeys: [] });
  recordStart(runId, { red: { oid: MAIN } });
  if (head !== null) {
    appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: head });
    judged(runId, head);
  }
  appendEvent(runId, { event: 'run.ended', outcome: 'succeeded' });
};
// Valid verdicts of a review of class risk at #10's head.
const redVerdict = (head: string, risk: Risk = 'high') => {
  rmSync(runDir('vfix'), { recursive: true, force: true });
  appendEvent('vfix', { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk, pr: 10, branch: 'feat/7-x' });
  appendEvent('vfix', { event: 'verdict.recorded', step: 'build', reviewer: 'opus', verdict: 'pass', treeSha: git(origin, 'rev-parse', `${head}^{tree}`), baseSha: git(origin, 'merge-base', head, MAIN), headSha: head, ruleHash: ruleHashOf(risk, FLOW.gates[risk]) });
};
const mergedLine = (run: { lines: string[] }, end = '') => assert.ok(run.lines.some((l: string) => l.startsWith('o/a#10: merged ') && l.endsWith(end)), run.lines.join('\n'));
const WAITS_CI = 'o/a#10: not merged, labelled cl:needs-human: the fix of red main, sensitive paths .github/workflows/ci.yml';

test('watcher merge: a stacked part retargeted to the default branch does not merge while the part below it is open', async () => {
  holdsMain();
  const runId = prRun('flow-stacked-10', tip('feat/7-x'), { stack: 20 });
  try {
    const { lines, gh } = await gate([10], { files: A_TXT });
    assert.ok(lines.includes('o/a#10: not merged: the part below it, #20, has not merged'), lines.join('\n'));
    assert.deepEqual(gh.filter((c) => c.startsWith('pr merge') || c.includes('merge-async')), []);
  } finally { rmSync(runDir(runId), { recursive: true, force: true }); }
});

test('watcher merge: on a red main a pull request that passes its failed check merges first, and another author\'s on a sensitive path is labelled as the fix of red main', async () => {
  await onRedMain(async () => {
    // The fix run of MAIN is on another branch, so none starts and this pull request is no red fix run's.
    redFixRun('flow-red-other', 'cedarloom/red-953c306', null);
    mergedLine(await gate([10], { files: A_TXT }));
    const held = await gate([10], { config: { trustedAuthors: ['renovate[bot]'] }, author: 'renovate[bot]' });
    assert.ok(held.lines.includes(WAITS_CI), held.lines.join('\n'));
    assert.deepEqual(held.gh.filter((c) => c.startsWith('pr merge')), []);
  });
});

test('watcher merge: a red fix run\'s pull request takes the gates of any other under each flow: its review, the owner\'s paths by their rows and its merge grade, and it waits for no mergeHours', async () => {
  await onRedMain(async () => {
    const head = tip('feat/7-x');
    const now = new Date(), at = (h: number) => `${String((now.getHours() + h) % 24).padStart(2, '0')}:00`;
    const { repos } = JSON.parse(readFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), 'utf8'));
    const asksHigh = { repos: { ...repos, 'o/a': { ...repos['o/a'], autonomy: { level: 'low' } } } };
    for (const template of ['builtin/implement-review', 'builtin/implement']) {
      redFixRun('flow-red-10', 'feat/7-x', head, template);
      if (template === 'builtin/implement-review') {
        const unreviewed = await gate([10], { files: A_TXT });
        assert.ok(unreviewed.lines.some((l) => l.startsWith(`o/a#10: wait: no valid verdicts at ${head}: a full review, review follow-up `)), unreviewed.lines.join('\n'));
        assert.deepEqual(unreviewed.gh.filter((c) => c.startsWith('pr merge') || c.includes('--add-label')), []);
        redVerdict(head);
      }
      // Low merge risk and no owner's path: it merges with no label and no comment, and waits as any other where a merge at its risk asks.
      const asks = await gate([10], { files: A_TXT, config: asksHigh });
      assert.ok(asks.lines.includes(`o/a#10: not merged, labelled cl:needs-human: the fix of red main, merge at high risk asks you first at ${head}`), asks.lines.join('\n'));
      const plain = await gate([10], { files: A_TXT });
      mergedLine(plain);
      assert.deepEqual(plain.gh.filter((c) => c.startsWith('pr comment') || c.includes('--add-label cl:needs-human')), []);
      // A workflow file waits where its row asks, and merges where the row lets it.
      for (const config of [asksHigh, {}]) {
        const held = await gate([10], { config });
        assert.ok(held.lines.includes(WAITS_CI), held.lines.join('\n'));
        assert.deepEqual(held.gh.filter((c) => c.startsWith('pr merge')), []);
      }
      mergedLine(await gate([10], { config: { autonomy: { actions: { ciPaths: 'notify' } } } }), '; merged without asking past owner-only paths (ciPaths) .github/workflows/ci.yml');
      // A medium grade waits for no window while main is red.
      mergedLine(await gate([10], { files: A_TXT, config: { mergeHours: `${at(2)}-${at(3)}` }, grade: { body: risk(LOW[0]!, 'Impact: medium - the merge step of every repository.', ...LOW.slice(2)) } }), '; merge grade medium (merge risk lines medium)');
      // A run its files raised to critical grades high, as any critical run does.
      redFixRun('flow-red-10', 'feat/7-x', head, template, 'critical');
      if (template === 'builtin/implement-review') redVerdict(head, 'critical');
      const raised = await gate([10], { files: A_TXT });
      assert.ok(raised.lines.some((l) => l.startsWith('o/a#10: not merged, labelled cl:needs-human: the fix of red main, merge grade high (')), raised.lines.join('\n'));
      rmSync(runDir('vfix'), { recursive: true, force: true });
    }
  });
});

test('watcher merge: after a merge, no other pull request of the repository is judged in the same poll, as its base moved', async () => {
  const { lines, gh } = await gate([10, 11], { files: '[{"path":"a.txt","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]' });
  assert.ok(lines.some((l) => l.startsWith('o/a#10: merged ')), lines.join('\n'));
  assert.ok(lines.includes('o/a#11: wait: green, a merge of this repository ran this poll, judged against its base on the next poll'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith('api repos/o/a/pulls/11 ') || c.startsWith('pr merge 11 ')), []);
});

test('watcher merge: a base that moved after the poll read it holds the pull request until the next poll, and notices no failed step', async () => {
  const { lines, gh } = await gate([10], { files: '[{"path":"a.txt","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]', base: 'f'.repeat(40) });
  assert.ok(lines.includes('o/a#10: not merged: main moved to fffffff since this poll read it, judged on the next poll'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
  const notices = join(root, 'state', 'cedarloom', 'watcher', 'notices.json');
  assert.ok(!existsSync(notices) || !readFileSync(notices, 'utf8').includes('step failed o/a#10'));
});

test('watcher merge: a step that fails on a pull request is the owner\'s until a poll gets through it, not while the next poll only waits', async () => {
  const files = '[{"path":"a.txt","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]';
  const noted = () => { const { text, hold } = notes.get('o/a#10')!; return [text, hold]; };
  await gate([10], { files, base: 'none' });
  assert.deepEqual(noted(), ['step failed at https://github.com/o/a/pull/10 (not merged: the tip of main has no commit id)', 'owner']);
  await gate([10], { files, base: 'f'.repeat(40) });
  assert.deepEqual(noted(), ['not through yet at https://github.com/o/a/pull/10 (not merged: main moved to fffffff since this poll read it, judged on the next poll)', 'owner']);
  await gate([10], { files });
  assert.equal(noted()[1], null);
});

// The dev container CLI: read-configuration reads the workspace's config, up and build start nothing, and exec runs its command with
// sh -c in the workspace folder. The engine has every image and runs nothing.
writeFileSync(join(bin, 'devcontainer'), `#!${process.execPath}
const { readFileSync } = require('node:fs');
const { spawnSync } = require('node:child_process');
const [cmd, ...rest] = process.argv.slice(2);
const ws = rest[rest.indexOf('--workspace-folder') + 1];
const file = ws + '/.devcontainer/devcontainer.json';
if (cmd === 'read-configuration') console.log(JSON.stringify({ configuration: { ...JSON.parse(readFileSync(file, 'utf8')), configFilePath: { fsPath: file } } }));
if (cmd === 'exec') process.exitCode = spawnSync('/bin/sh', rest.slice(rest.indexOf('sh') + 1), { cwd: ws, stdio: 'inherit' }).status ?? 1;
`, { mode: 0o755 });
// The plain provider reads a job's start time with ps outside Linux.
if (process.platform !== 'linux') symlinkSync('/bin/ps', join(bin, 'ps'));
writeFileSync(join(bin, 'docker'), `#!/bin/sh\n[ "$1 $2" = 'context show' ] && echo default\nexit 0\n`, { mode: 0o755 });
// A comment key stays out of the job's spec.
const conflictPoint = (gate: string) => ({ flow: { points: { followUp: { conflict: { '//': 'the lockfile from package.json', steps: [{ container: "printf 'lock regenerated\\n' > pnpm-lock.yaml" }], gate: { container: gate } } } } } });
const CONFLICT = conflictPoint('test -f pnpm-lock.yaml');
const plainJobs = join(root, 'state', 'cedarloom', 'session', 'plain');

// One cycle on conflicting pull request n with room for a worker (a home that does not exist: the host check cannot read the machine;
// git keeps its config) and o/a's cedarloom.json config; its log lines. prs: the open pull requests, none for '[]'.
const roomy = async (n: number, config: object | null, prs?: string) => {
  repoAnswer(config);
  Object.assign(process.env, { HOME: join(root, 'none'), GIT_CONFIG_GLOBAL: join(root, '.gitconfig') });
  try { return prs === undefined ? await conflicting(n) : (writeFileSync(join(root, 'prs'), prs), await conflicting.cycle()); } finally {
    process.env['HOME'] = root;
    delete process.env['GIT_CONFIG_GLOBAL'];
    repoAnswer(null);
  }
};
// Whether process pid is gone or a zombie, which nothing reaps in a container.
const ended = (pid: number) => (spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()[0] ?? 'Z') === 'Z';
// The regenerate job a cycle started for pull request n, from jobs.json, once its script wrote its result (a deadline of a minute).
const regenerated = async (n: number) => {
  const job = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).find((j: Job) => j.pr === n && j.regenerate);
  assert.ok(job, `no regenerate job for #${n}`);
  for (const end = Date.now() + 60_000; !existsSync(join(plainJobs, job.job, '.cedarloom', 'result.json')) && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
  // The script writes its result before it exits: a cycle that finds it alive reads the pull request, which the gh fake does not answer.
  const { pid } = JSON.parse(readFileSync(join(plainJobs, job.job, 'job.json'), 'utf8'));
  for (const end = Date.now() + 60_000; !ended(pid) && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
  return { job, result: JSON.parse(readFileSync(join(plainJobs, job.job, '.cedarloom', 'result.json'), 'utf8')), log: readFileSync(join(plainJobs, job.job, 'regenerate.log'), 'utf8') };
};
// The worker start a conflict follow-up tries: no claude on PATH, so the plain provider's start fails with that line.
const workerTried = (lines: string[], n: number) => lines.some((l: string) => l.startsWith(`o/a#${n}: `) && l.includes('claude is in no absolute folder of PATH'));

test('watcher merge: generated conflict merge: a conflict in a lockfile alone is regenerated in the dev container, gated and pushed by a regenerate job, no worker', async () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const head = tip('feat/13-x');
  const lines = await roomy(13, CONFLICT);
  assert.ok(lines.some((l) => /^o\/a#13: conflict follow-up: regenerate job \S+ started for pnpm-lock\.yaml, no worker$/.test(l)), lines.join('\n'));
  assert.ok(!workerTried(lines, 13), lines.join('\n'));
  const { result, log } = await regenerated(13);
  const pushed = tip('feat/13-x');
  assert.deepEqual(result, { summary: `regenerated pnpm-lock.yaml, gate passed, pushed ${pushed}`, reason: null }, log);
  assert.equal(git(origin, 'log', '-1', '--format=%P%n%s', pushed), `${head} ${MAIN}\nMerge branch 'main' into feat/13-x`);
  assert.equal(git(origin, 'show', `${pushed}:pnpm-lock.yaml`), 'lock regenerated');
  const ended = await roomy(13, CONFLICT, '[]');
  assert.ok(ended.includes(`o/a#13: conflict follow-up: regenerated pnpm-lock.yaml, gate passed, pushed ${pushed}, no worker`), ended.join('\n'));
  // The head a flow run that holds the pull request takes as its own.
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).map((j: Job) => j.left), [[pushed]]);
  assert.match(readFileSync(calls, 'utf8'), new RegExp(`pr comment 13 -R o/a --body-file -\\ninput: CedarLoom conflict follow-up at main ${MAIN}: a merge conflict with main on the (green )?head [0-9a-f]{40}\\. The watcher merged the base in, took its side of the generated files that conflicted \\(\`pnpm-lock\\.yaml\`\\)`));
});

test('watcher merge: generated conflict config globs: a conflict in a file the config\'s generated globs name is regenerated by a regenerate job, no worker; without the glob the worker takes it', async () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const point = { flow: { points: { followUp: { conflict: { steps: [{ container: "printf '{}\\n' > cli/contract/contract.json" }], gate: { container: 'test -f cli/contract/contract.json' } } } } } };
  const unset = await roomy(16, point);
  assert.ok(workerTried(unset, 16), unset.join('\n'));
  const lines = await roomy(16, { ...point, generated: ['cli/contract/*.json'] });
  assert.ok(lines.some((l) => /^o\/a#16: conflict follow-up: regenerate job \S+ started for cli\/contract\/contract\.json, no worker$/.test(l)), lines.join('\n'));
  assert.ok(!workerTried(lines, 16), lines.join('\n'));
  const { result, log } = await regenerated(16);
  assert.deepEqual(result, { summary: `regenerated cli/contract/contract.json, gate passed, pushed ${tip('feat/16-x')}`, reason: null }, log);
});

test('watcher merge: generated conflict no sandbox: without followUp.conflict in the default branch\'s cedarloom.json, or with a head that changes the dev container config, the worker takes the conflict', async () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const unset = await roomy(14, null);
  assert.ok(workerTried(unset, 14), unset.join('\n'));
  const changed = await roomy(15, CONFLICT);
  assert.ok(workerTried(changed, 15), changed.join('\n'));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).filter((j: Job) => j.regenerate), []);
});

test('watcher merge: generated conflict red gate: a gate that fails pushes nothing, and the next cycle starts the conflict worker', async () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  const head = tip('feat/14-x');
  const lines = await roomy(14, conflictPoint('exit 1'));
  assert.ok(lines.some((l) => l.startsWith('o/a#14: conflict follow-up: regenerate job ')), lines.join('\n'));
  const { job, result, log } = await regenerated(14);
  assert.deepEqual(result, { reason: 'the gate failed: exit 1' }, log);
  assert.equal(tip('feat/14-x'), head);
  const next = await roomy(14, conflictPoint('exit 1'));
  assert.ok(next.includes(`o/a#14: conflict follow-up: regenerate job ${job.job} failed: the gate failed: exit 1`), next.join('\n'));
  assert.ok(workerTried(next, 14), next.join('\n'));
  assert.ok(!next.some((l) => l.includes('regenerate job') && l.includes('started')), next.join('\n'));
});

test('watcher: the follow-up cap comes from flow.followUps: at 0 a red pull request goes to the owner with no follow-up', async () => {
  const files = '[{"path":"a.txt","previousPath":null,"status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]';
  const own = (lines: string[]) => lines.filter((l: string) => l.startsWith('o/a#10: '));
  const capped = await gate([10], { conclusion: 'FAILURE', files, config: { flow: { followUps: 0 } } });
  assert.deepEqual(own(capped.lines), ['o/a#10: needs-human: 0 follow-ups ran and still CI red: checks']);
  assert.ok(capped.gh.includes('api -X POST repos/o/a/issues/10/labels -f labels[]=cl:needs-human'), capped.gh.join('\n'));
});

// A merge.before step on PATH: it records its stdin and the variables it sees in <name>.log, and prints verdict.
const step = (name: string, verdict: string) => {
  writeFileSync(join(bin, name), `#!/bin/sh
read -r input
empty=yes
for f in "$GH_CONFIG_DIR"/* "$GH_CONFIG_DIR"/.[!.]*; do [ -e "$f" ] && empty=no; done
printf '%s\\n' "$input" "GH_TOKEN=\${GH_TOKEN-unset}" "GITHUB_TOKEN=\${GITHUB_TOKEN-unset}" "GIT_CONFIG_NOSYSTEM=$GIT_CONFIG_NOSYSTEM" "GIT_CONFIG_GLOBAL=$GIT_CONFIG_GLOBAL" "GH_CONFIG_DIR empty=$empty" >> '${join(root, `${name}.log`)}'
printf '%s\\n' '${verdict}'
`, { mode: 0o755 });
  writeFileSync(join(root, `${name}.log`), '');
  return () => readFileSync(join(root, `${name}.log`), 'utf8').split('\n').filter(Boolean);
};
const points = (...steps: object[]) => ({ flow: { points: { merge: { before: steps } } } });

test('watcher merge: merge.before hold: a user step that holds keeps the pull request open with cl:needs-human, naming the step and its reason', async () => {
  holdsMain();
  step('license-hold', '{"pass":false,"text":"a file without a license header"}');
  const held = await gate([10], { files: A_TXT, config: points({ run: ['license-hold', '--strict'] }) });
  assert.ok(held.lines.includes('o/a#10: not merged, labelled cl:needs-human: merge.before held by run license-hold --strict (user): a file without a license header'), held.lines.join('\n'));
  assert.deepEqual(held.gh.filter((c) => c.startsWith('pr merge')), []);
  step('license-pass', '{"pass":true}');
  const passed = await gate([10], { files: A_TXT, config: points({ run: ['license-pass'] }) });
  assert.ok(passed.lines.some((l) => l.startsWith('o/a#10: merged ')), passed.lines.join('\n'));
});

test('watcher merge: a change request whose worker ended without a push goes to the owner, and one whose worker pushed merges', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  const said = (id: number, body: string, at: string) => JSON.stringify({ url: `https://github.com/o/a/pull/10#issuecomment-${id}`, author: 'me', association: 'OWNER', editors: [], body, at });
  writeFileSync(issueComments, ['2', said(1, 'rename foo', '2026-12-07T10:00:00Z'), said(2, `CedarLoom follow-up 1 of 2 at ${SEVEN}: 1 trusted review text(s) asking for changes. A worker is on it. It got the trusted text up to 2026-12-07T10:00:00Z.\n\n<!-- cedarloom: agent -->`, '2026-12-07T11:00:00Z')].join('\n') + '\n');
  const after = async (startedOn: string) => {
    writeFileSync(jobsFile, JSON.stringify([...JSON.parse(before), { job: 'asked-10', sessionProvider: providerScript, repo: 'o/a', pr: 10, branch: 'feat/7-x', followUp: true, requested: true, head: startedOn, left: [head], started: '2026-12-07T11:00:00Z', handled: true, outcome: true }]));
    return (await gate([10], { files: A_TXT })).lines;
  };
  try {
    const idle = await after(head);
    assert.ok(idle.includes('o/a#10: needs-human: a follow-up answered the trusted text without a push'), idle.join('\n'));
    const pushed = await after(SEVEN);
    assert.ok(pushed.some((l) => l.startsWith('o/a#10: merged ')), pushed.join('\n'));
  } finally { writeFileSync(issueComments, '0\n'); writeFileSync(jobsFile, before); }
});

test('watcher merge: a comment that comes while a merge.before step runs holds the merge until the next poll reads it', async () => {
  holdsMain();
  const late = JSON.stringify({ url: 'https://github.com/o/a/pull/10#issuecomment-9', author: 'me', association: 'OWNER', editors: [], body: 'rename foo', at: '2026-12-09T00:00:00Z' });
  writeFileSync(join(bin, 'slow-pass'), `#!/bin/sh\nprintf '1\\n%s\\n' '${late}' > '${issueComments}'\necho '{"pass":true}'\n`, { mode: 0o755 });
  try {
    const { lines, gh } = await gate([10], { files: A_TXT, config: points({ run: ['slow-pass'] }) });
    assert.ok(lines.includes('o/a#10: not merged: a new text came while its merge.before steps ran, judged on the next poll'), lines.join('\n'));
    assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
  } finally { writeFileSync(issueComments, '0\n'); }
});

test('watcher merge: merge.before atNever per step: at autonomy full a step set to hold keeps it open with one comment per head, and one set to merge merges past it and names the step', async () => {
  holdsMain();
  const head = tip('feat/7-x');
  step('never-hold', '{"pass":false,"text":"not yet"}');
  const config = { ...atLevel('full'), ...points({ run: ['never-hold'] }) };
  const first = await gate([10], { files: A_TXT, config });
  assert.ok(first.lines.includes('o/a#10: not merged: merge.before held by run never-hold (user): not yet'), first.lines.join('\n'));
  assert.deepEqual(first.gh.filter((c) => c.startsWith('pr merge') || c.includes('labels[]=cl:needs-human')), []);
  const said = first.gh.indexOf('pr comment 10 -R o/a --body-file -');
  assert.ok(said >= 0 && first.gh[said + 1]!.startsWith(`input: CedarLoom merge.before held ${head}: run never-hold (user): not yet.`), first.gh.join('\n'));
  assert.equal(first.gh.filter((c) => c.startsWith('pr comment')).length, 1, first.gh.join('\n'));
  // The next poll of the same head reads that comment and posts none.
  const body = `CedarLoom merge.before held ${head}: run never-hold (user): not yet. It stays open while these steps hold, also where nobody is asked.\n\n<!-- cedarloom: agent -->`;
  writeFileSync(issueComments, `1\n${JSON.stringify({ author: 'me', association: 'OWNER', body, at: new Date().toISOString(), url: 'https://github.com/o/a/pull/10#issuecomment-1' })}\n`);
  try {
    const again = await gate([10], { files: A_TXT, config });
    assert.ok(again.lines.includes('o/a#10: not merged: merge.before held by run never-hold (user): its hold on this head stands'), again.lines.join('\n'));
    assert.deepEqual(again.gh.filter((c) => c.startsWith('pr comment')), [], again.gh.join('\n'));
  } finally { writeFileSync(issueComments, '0\n'); }
  step('never-merge', '{"pass":false,"text":"advisory"}');
  const taken = await gate([10], { files: A_TXT, config: { ...atLevel('full'), ...points({ run: ['never-merge'], atNever: 'merge' }) } });
  assert.ok(taken.lines.some((l) => l.startsWith('o/a#10: merged ') && l.endsWith('; merged without asking past merge.before run never-merge (user): advisory')), taken.lines.join('\n'));
});

test('watcher merge: merge.before cache per head: a verdict is reused for the same head tree, base tip and steps, run again once the steps or the head tree change, and a step with no verdict holds and runs again', async () => {
  holdsMain();
  const ran = step('cache-hold', '{"pass":false,"text":"held"}');
  const line = (lines: string[]) => lines.find((l: string) => l.startsWith('o/a#10: not merged'));
  assert.equal(line((await gate([10], { files: A_TXT, config: points({ run: ['cache-hold'] }) })).lines), 'o/a#10: not merged, labelled cl:needs-human: merge.before held by run cache-hold (user): held');
  assert.equal(line((await gate([10], { files: A_TXT, config: points({ run: ['cache-hold'] }) })).lines), 'o/a#10: not merged, labelled cl:needs-human: merge.before held by run cache-hold (user): its hold on this head stands');
  assert.equal(line((await gate([10], { files: A_TXT, config: points({ run: ['cache-hold', 'v2'] }) })).lines), 'o/a#10: not merged, labelled cl:needs-human: merge.before held by run cache-hold v2 (user): held');
  const input = JSON.parse(ran()[0]!);
  assert.deepEqual(input, { point: 'merge.before', repo: 'o/a', pr: 10, head: tip('feat/7-x'), tree: git(origin, 'rev-parse', `${tip('feat/7-x')}^{tree}`), base: { ref: 'main', sha: MAIN }, files: ['a.txt'] });
  // A new head with another tree runs the step again.
  const copy = mkdtempSync(join(root, 'copy-'));
  git(copy, 'clone', '--quiet', '--branch', 'feat/7-x', origin, '.');
  writeFileSync(join(copy, 'd.txt'), 'd\n');
  git(copy, 'add', 'd.txt');
  git(copy, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '--quiet', '--no-gpg-sign', '-m', 'd');
  git(copy, 'push', '--quiet', 'origin', 'feat/7-x');
  assert.equal(line((await gate([10], { files: A_TXT, config: points({ run: ['cache-hold'] }) })).lines), 'o/a#10: not merged, labelled cl:needs-human: merge.before held by run cache-hold (user): held');
  step('cache-bad', 'not json');
  for (let i = 0; i < 2; i++) assert.equal(line((await gate([10], { files: A_TXT, config: points({ run: ['cache-bad'] }) })).lines), 'o/a#10: not merged, labelled cl:needs-human: merge.before held by run cache-bad (user): no verdict: its output is no JSON');
});

test('watcher merge: step env scrubbed: a merge.before step runs without GH_TOKEN and with an empty gh config folder and no global git config', async () => {
  holdsMain();
  const seen = step('env-pass', '{"pass":true}');
  const saved = { GH_TOKEN: process.env['GH_TOKEN'], GITHUB_TOKEN: process.env['GITHUB_TOKEN'] };
  Object.assign(process.env, { GH_TOKEN: 'secret-token', GITHUB_TOKEN: 'secret-token' });
  try { await gate([10], { files: A_TXT, config: points({ run: ['env-pass'] }) }); } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  assert.deepEqual(seen().slice(1), ['GH_TOKEN=unset', 'GITHUB_TOKEN=unset', 'GIT_CONFIG_NOSYSTEM=1', `GIT_CONFIG_GLOBAL=${process.platform === 'win32' ? '\\\\.\\nul' : '/dev/null'}`, 'GH_CONFIG_DIR empty=yes']);
});

// One cycle of #10 built as high work, by a build job, else by flow run flow-v10 alone where built is false, with a pass by opus
// recorded on head's tree and base in that run, of class high, when head is given. The flow of the trigger pull-requests reviews.
const care = (fields: object) => ({ triggers: { 'pull-requests': fields } });
const REVIEWS = care({ flow: 'builtin/implement-review' }), OFF = care({ enabled: false });
const reviewed = async (head: string | null, cycles = 1, built = true, labels: { name: string }[] = [], files = A_TXT) => {
  const runId = built ? 'v10' : 'flow-v10';
  const jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  if (built) writeFileSync(jobsFile, JSON.stringify([...JSON.parse(before), { job: 'high-10', sessionProvider: providerScript, repo: 'o/a', branch: 'feat/7-x', flow: { run: 'flow-b', step: 'build', occurrence: 1, kind: 'build' }, started: '2026-12-08T10:00:00Z', handled: true, outcome: true, role: { build: { candidates: [] }, risk: 'high' } }]));
  if (head) {
    appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'high', pr: 10, branch: 'feat/7-x' });
    appendEvent(runId, { event: 'verdict.recorded', step: 'build', reviewer: 'opus', verdict: 'pass', treeSha: git(origin, 'rev-parse', `${head}^{tree}`), baseSha: git(origin, 'merge-base', head, MAIN), headSha: head, ruleHash: ruleHashOf('high', FLOW.gates.high) });
    if (!built) judged(runId, head);
  }
  const rounds: Awaited<ReturnType<typeof gate>>[] = [];
  try {
    for (let i = 0; i < cycles; i++) rounds.push(await gate([10], { files, built, labels, config: { flow: REVIEWS } }));
    return rounds;
  } finally {
    writeFileSync(jobsFile, before);
    rmSync(runDir(runId), { recursive: true, force: true });
  }
};

test('watcher merge: flow run class: a flow run\'s pull request that no build job holds is judged at its run\'s class, so a high run\'s valid verdicts merge it', async () => {
  holdsMain();
  const [valid] = await reviewed(tip('feat/7-x'), 1, false);
  assert.ok(valid!.lines.some((l) => l.startsWith('o/a#10: merged ')), valid!.lines.join('\n'));
});

test('watcher merge: valid verdicts merge a high pull request of the watcher; without them it waits for its review follow-up, unlabelled', async () => {
  holdsMain();
  const head = tip('feat/7-x');
  // Whether its review follow-up then starts, is held or fails to start depends on this host: the wait it names does not.
  const [none] = await reviewed(null);
  assert.ok(none!.lines.some((l) => l.startsWith(`o/a#10: wait: no valid verdicts at ${head}: a full review, review follow-up `)), none!.lines.join('\n'));
  assert.deepEqual(none!.gh.filter((c) => c.startsWith('pr merge') || c.includes('--add-label')), []);
  const [valid] = await reviewed(head);
  assert.ok(valid!.lines.some((l) => l.startsWith('o/a#10: merged ')), valid!.lines.join('\n'));
});

test('watcher merge: a run of the pull request whose journal cannot be read holds a merge its other verdicts allow, and the line names the run', async () => {
  holdsMain();
  const head = tip('feat/7-x'), runId = 'rv10', jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'high', pr: 10, branch: 'feat/7-x' });
  appendEvent(runId, { event: 'verdict.recorded', step: 'follow-up', reviewer: 'codex', verdict: 'needs-human', reason: 'no rule for it', treeSha: git(origin, 'rev-parse', `${head}^{tree}`), baseSha: git(origin, 'merge-base', head, MAIN), headSha: head, ruleHash: ruleHashOf('high', FLOW.gates.high) });
  const started = readFileSync(journalPath(runId), 'utf8').split('\n')[0];
  const held = async (journal: string) => {
    writeFileSync(journalPath(runId), journal);
    const [out] = await reviewed(head);
    assert.ok(out!.lines.some((l) => l.startsWith('o/a#10: step failed at ') && l.includes('run rv10 cannot be read')), out!.lines.join('\n'));
    assert.deepEqual(out!.gh.filter((c) => c.startsWith('pr merge')), []);
  };
  try {
    await held(`${started}\n{"cut\n{}\n`);
    // Without its first line, its job names the pull request.
    writeFileSync(jobsFile, JSON.stringify([...JSON.parse(before), { job: runId, sessionProvider: providerScript, repo: 'o/a', pr: 10, followUp: true, review: true, branch: 'feat/7-x', started: '2026-12-08T10:00:00Z', handled: true, outcome: true }]));
    await held('{"cut\n{}\n');
  } finally {
    writeFileSync(jobsFile, before);
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

test('watcher merge: a pull request of a run that runs no reviews (builtin/implement) merges with no review verdicts at high, where one of builtin/implement-review waits for its review follow-up', async () => {
  holdsMain();
  const head = tip('feat/7-x');
  const at = async (...templates: string[]) => {
    const runs = templates.map((template, i) => {
      const runId = `flow-v1${i}`;
      appendEvent(runId, { event: 'run.started', repo: 'o/a', template, risk: 'high', pr: 10, branch: 'feat/7-x' });
      judged(runId, head);
      if (i < templates.length - 1) appendEvent(runId, { event: 'run.ended', outcome: 'succeeded' });
      return runId;
    });
    try { return await gate([10], { files: A_TXT, built: false, labels: [] }); } finally { for (const runId of runs) rmSync(runDir(runId), { recursive: true, force: true }); }
  };
  const build = await at('builtin/implement-review');
  assert.ok(build.lines.some((l) => l.startsWith(`o/a#10: wait: no valid verdicts at ${head}`)), build.lines.join('\n'));
  const plain = await at('builtin/implement');
  assert.ok(plain.lines.some((l) => l.startsWith('o/a#10: merged ')), plain.lines.join('\n'));
  assert.ok(!plain.lines.some((l) => l.includes('no valid verdicts') || l.includes('review follow-up')), plain.lines.join('\n'));
  // A later Implement run lifts no review from a pull request a run with reviews worked on too.
  const both = await at('builtin/implement-review', 'builtin/implement');
  assert.ok(both.lines.some((l) => l.startsWith(`o/a#10: wait: no valid verdicts at ${head}`)), both.lines.join('\n'));
});

test('watcher merge: a risk label raises the class a pull request is judged at, so its high verdicts no longer merge it under cl:risk:critical', async () => {
  holdsMain();
  const head = tip('feat/7-x');
  const [raised] = await reviewed(head, 1, true, [{ name: 'CL:Risk:Critical' }]);
  assert.ok(raised!.lines.some((l) => l.startsWith(`o/a#10: wait: no valid verdicts at ${head}`)), raised!.lines.join('\n'));
  assert.deepEqual(raised!.gh.filter((c) => c.startsWith('pr merge')), []);
});

test('watcher merge: carried verdicts merge a head the watcher merged the default branch into, with no new review', async () => {
  // #10 back at its first head, behind main, with a pass on that head.
  git(origin, 'update-ref', 'refs/heads/feat/7-x', SEVEN);
  // Its rules ask for an up-to-date branch.
  const rules = join(dir, 'branch-rules.json');
  writeFileSync(rules, JSON.stringify({ '["https://github.com/o/a.git","me","main"]': { at: new Date().toISOString(), rules: { ...noRules(), upToDate: true } } }));
  let behind: Awaited<ReturnType<typeof gate>> | undefined, merged: Awaited<ReturnType<typeof gate>> | undefined;
  try { [behind, merged] = await reviewed(SEVEN, 2); } finally { rmSync(rules); }
  const pushed = tip('feat/7-x');
  assert.deepEqual(git(origin, 'rev-list', '--parents', '-n', '1', pushed).split(' ').slice(1), [SEVEN, MAIN]);
  assert.ok(behind!.lines.includes(`o/a#10: wait: main moved to ${MAIN.slice(0, 7)}, merged it in as ${pushed.slice(0, 7)}, merges once that head is green`), behind!.lines.join('\n'));
  assert.ok(merged!.lines.some((l) => l.startsWith('o/a#10: merged ')), merged!.lines.join('\n'));
  for (const run of [behind, merged]) assert.ok(!run!.lines.some((l) => l.includes('no valid verdicts') || l.includes('review follow-up')), run!.lines.join('\n'));
});

test('watcher merge: at autonomy full a pull request whose flow run ended escalated does not merge at the head the run pushed; below it goes by its label', async (t) => {
  const runId = 'flow-escalated-10';
  t.after(() => rmSync(runDir(runId), { recursive: true, force: true }));
  holdsMain();
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'gated', risk: 'medium', issue: null, pr: null, branch: 'feat/7-x', taskKeys: [] });
  appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: tip('feat/7-x') });
  appendEvent(runId, { event: 'run.ended', outcome: 'escalated', reason: 'fix rounds spent' });
  const { lines, gh } = await gate([10], { files: A_TXT, config: atLevel('full'), built: false });
  assert.deepEqual([gh.filter((c) => c.startsWith('pr merge')), gh.filter((c) => c.includes('labels[]=cl:needs-human'))], [[], []], lines.join('\n'));
  const below = await gate([10], { files: A_TXT, built: false });
  assert.equal(below.gh.filter((c) => c.startsWith('pr merge')).length, 1, below.lines.join('\n'));
});

test('watcher merge: a failed flow run leaves its pull request to its owner by each reviewer\'s last verdict at the head, in whatever order they finished, at the run\'s end and at each poll', async (t) => {
  holdsMain();
  const head = tip('feat/7-x'), older = git(origin, 'rev-parse', `${head}^`), start = Date.now() - 60_000, at = (s: number) => new Date(start + s * 1000).toISOString();
  // The owner took off the label the watcher set after the verdicts.
  const cleared = [{ event: 'labeled', by: 'me', at: at(10) }, { event: 'unlabeled', by: 'o', at: at(20) }].map((e) => JSON.stringify({ ...e, label: 'cl:needs-human' }));
  t.after(() => writeFileSync(labelEventsFile, '0\n'));
  const rows: [string, [reviewer: string, verdict: 'pass' | 'fail' | 'needs-human' | 'void', on?: string][], boolean, string[]?][] = [
    ['a pass, then a fail', [['a', 'pass'], ['b', 'fail']], true],
    ['a fail, then a pass', [['b', 'fail'], ['a', 'pass']], true],
    ['a fail, then a void one of its reviewer', [['b', 'fail'], ['b', 'void']], true],
    ['a fail its reviewer passed since', [['b', 'fail'], ['a', 'pass'], ['b', 'pass']], false],
    ['a void one', [['a', 'pass'], ['b', 'void']], false],
    ['a fail on an older head, with a pass at the head', [['a', 'pass'], ['b', 'fail', older]], false],
    ['a fail on an older head, with no verdict at the head', [['b', 'fail', older]], true],
    ['a fail on an older head, with a void one at the head', [['b', 'fail', older], ['b', 'void']], true],
    ['a cleared one, then a pass', [['b', 'needs-human'], ['a', 'pass']], false, cleared],
    ['a pass, then a cleared one', [['a', 'pass'], ['b', 'needs-human']], false, cleared],
    ['a fail, then a cleared one of its reviewer', [['b', 'fail'], ['b', 'needs-human']], false, cleared],
  ];
  for (const [i, [name, verdicts, held, events = []]] of rows.entries()) {
    const runId = `flow-order-${i}`;
    t.after(() => rmSync(runDir(runId), { recursive: true, force: true }));
    writeFileSync(labelEventsFile, `${[events.length, ...events].join('\n')}\n`);
    appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement', risk: 'medium', issue: null, pr: null, branch: 'feat/7-x', taskKeys: [], trigger: 'mend', dedupKey: runId }, { at: at(0) });
    recordStart(runId);
    appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: head }, { at: at(0) });
    for (const [n, [reviewer, verdict, on = head]] of verdicts.entries()) appendEvent(runId, { event: 'verdict.recorded', step: 'review', reviewer, verdict, ...(verdict === 'needs-human' ? { reason: 'no rule for it' } : {}), treeSha: git(origin, 'rev-parse', `${on}^{tree}`), baseSha: MAIN, headSha: on, ruleHash: ruleHashOf('medium', FLOW.gates.medium) }, { at: at(1 + n) });
    appendEvent(runId, { event: 'run.ended', outcome: 'failed', reason: 'a step failed' }, { at: at(5) });
    writeFileSync(calls, '');
    flowEnded(reduceRun(runId, readJournal(runId).events));
    assert.equal(readFileSync(calls, 'utf8').includes('issues/10/labels -f labels[]=cl:needs-human'), held, `end: ${name}`);
    const { lines, gh } = await gate([10], { files: A_TXT, config: atLevel('full'), built: false });
    assert.deepEqual([gh.some((c) => c.startsWith('pr merge')), lines.includes(`o/a#10: skip: its flow run ${runId} ended failed at this head, left open without asking`)], [!held, held], `poll: ${name}\n${lines.join('\n')}`);
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

test('watcher merge: a pull request whose flow run was cancelled in its review loop does not merge at the head the run pushed', async (t) => {
  const runId = 'flow-loop-10';
  t.after(() => rmSync(runDir(runId), { recursive: true, force: true }));
  holdsMain();
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'gated', risk: 'medium', issue: null, pr: null, branch: 'feat/7-x', taskKeys: [] });
  appendEvent(runId, { event: 'pr.pushed', pr: 10, headSha: tip('feat/7-x') });
  appendEvent(runId, { event: 'step.started', step: 'review', kind: 'skill', round: 1 });
  appendEvent(runId, { event: 'run.ended', outcome: 'stopped' });
  const { lines, gh } = await gate([10], { files: A_TXT, built: false });
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), [], lines.join('\n'));
});

// One cycle of #10, which no flow run built: high by its risk label, else critical, as nothing names its class, which the merge row lets merge; the last
// line on it, which the log leaves out where an earlier cycle held it for the same reason. jobs: more jobs of it.
const unbuilt = async (risk: string, flow: object, options: Gate = {}, jobs: Partial<Job>[] = [], m = memory()) => {
  m.green.set('o/a#10', { head: tip('feat/7-x'), since: 0 });
  const jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8');
  const job = { sessionProvider: providerScript, repo: 'o/a', pr: 10, branch: 'feat/7-x', started: '2026-12-08T10:00:00Z', handled: true, outcome: true };
  writeFileSync(jobsFile, JSON.stringify([...JSON.parse(before), ...jobs.map((j) => ({ ...job, followUp: true, ...j }))]));
  try { await gate([10], { files: A_TXT, built: false, labels: risk === 'high' ? [{ name: 'cl:risk:high' }] : [], m, ...options, config: { autonomy: { actions: { merge: { upTo: 'critical' } } }, ...(options.config ?? { flow }) } }); } finally { writeFileSync(jobsFile, before); }
  return m.seen.get('o/a#10');
};
const waitsForReview = (line: string | undefined) => assert.ok(line?.startsWith(`wait: no valid verdicts at ${tip('feat/7-x')}: a full review, review follow-up `), line);
const merges = (line: string | undefined) => assert.ok(line?.startsWith('merged '), line);

// What the line of a follow-up says: held where this host has no room, else its worker's start is tried.
const FIXES = /^(follow-up held: |refused start: claude is in no absolute folder of PATH)/;
const THREAD = { id: 'PRRT_1', comment: '41', bot: true, author: 'coderabbitai[bot]', path: 'a.txt', line: 1, outdated: false, url: 'https://github.com/o/a/pull/10#discussion_r41', body: 'handle null', answeredBy: null };

test('watcher merge: with no settings a pull request no flow run built merges with no review, whatever flow.default and flow.select name, and a failed check or a CodeRabbit thread starts a fix follow-up', async () => {
  holdsMain();
  const unset = { config: { reviewBots: undefined } };
  for (const risk of ['high', 'critical']) {
    merges(await unbuilt(risk, {}));
    merges(await unbuilt(risk, { default: 'builtin/implement-review', select: [{ when: { risk: ['high', 'critical'] }, template: 'builtin/implement-review' }] }));
    assert.match((await unbuilt(risk, {}, { conclusion: 'FAILURE' }))!, FIXES);
    assert.match((await unbuilt(risk, {}, { threads: [THREAD], ...unset }))!, FIXES);
    merges(await unbuilt(risk, {}, { threads: [THREAD], config: { reviewBots: { logins: [] } } }));
    merges(await unbuilt(risk, {}, { threads: [THREAD], config: { reviewBots: { logins: ['other-bot[bot]'] } } }));
  }
  // A review a handback asked for holds the merge past the follow-up that ran it, until its verdicts are valid.
  waitsForReview(await unbuilt('critical', {}, {}, [{ job: 'back-10', stage: 'review' }, { job: 'review-10', review: true }]));
});

test('watcher merge: a repository whose trigger pull-requests names a flow with a review step gets a review of the green head, another repository gets none', async () => {
  holdsMain();
  const only = (repo: string) => ({ config: { repos: { 'o/a': { path: join(root, 'a'), autonomy: { level: 'high' } }, [repo]: { path: join(root, 'a'), autonomy: { level: 'high' }, flow: REVIEWS } } } });
  for (const risk of ['high', 'critical']) {
    waitsForReview(await unbuilt(risk, {}, only('o/a')));
    merges(await unbuilt(risk, {}, only('o/other')));
  }
});

test('watcher merge: a flow of the trigger pull-requests that does not load keeps the review, with one log line', async () => {
  holdsMain();
  const m = memory();
  waitsForReview(await unbuilt('critical', care({ flow: 'gone' }), {}, [], m));
  assert.match(m.seen.get('o/a#10 flow')!, /^not read, its review stays: template gone: /);
});

test('watcher merge: a copy of the fix flow with a review step reviews though it keeps noReviews, and a flow run journal that cannot be read keeps the review', async () => {
  holdsMain();
  const flows = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'flows'), copy = join(flows, 'fix-and-review.flow.json');
  const shipped = JSON.parse(readFileSync(new URL('../../../plugins/cedarloom/skills/workflow/assets/flows/fix-pull-request.flow.json', import.meta.url), 'utf8'));
  const [fix, ...rest] = shipped.steps;
  const steps = [{ ...fix, transitions: { ...fix.transitions, ok: 'review' } }, { id: 'review', kind: 'skill', writeAccess: 'read-only', role: 'review', skill: 'code-review', transitions: { ok: 'checks', findings: 'failed', fail: 'failed' } }, ...rest];
  const runId = 'flow-unread-1';
  mkdirSync(flows, { recursive: true });
  try {
    writeFileSync(copy, JSON.stringify({ ...shipped, id: 'fix-and-review', steps }));
    const m = memory();
    waitsForReview(await unbuilt('critical', care({ flow: 'fix-and-review' }), {}, [], m));
    assert.equal(m.seen.get('o/a#10 flow'), undefined);
    appendEvent(runId, { event: 'run.started', repo: 'o/a', template: 'builtin/implement-review', risk: 'critical', issue: null, pr: 10, branch: 'feat/7-x', taskKeys: [] });
    for (const f of readdirSync(runDir(runId))) if (f.endsWith('.jsonl')) writeFileSync(join(runDir(runId), f), 'no json\n{}\n');
    waitsForReview(await unbuilt('critical', {}));
  } finally {
    rmSync(copy, { force: true });
    rmSync(runDir(runId), { recursive: true, force: true });
  }
});

// #10 with a run of template, started by trigger and going on on its branch where continued, which adds the verdict given.
const withRun = async (template: string, flow: object, { trigger = null, continued = false, verdict = null }: { trigger?: string | null; continued?: boolean; verdict?: { verdict: 'fail' | 'needs-human'; reason?: string; findings?: { blocking: number; important: number; minor: number } } | null } = {}) => {
  const runId = 'flow-care-10', head = tip('feat/7-x');
  appendEvent(runId, { event: 'run.started', repo: 'o/a', template, risk: 'high', issue: null, pr: 10, branch: 'feat/7-x', taskKeys: [], ...(trigger ? { trigger, dedupKey: 'k' } : {}) });
  const start = join(mkdtempSync(join(tmpdir(), 'start-')), 'start.json');
  writeFileSync(start, JSON.stringify(continued ? { continued: head } : {}));
  recordArtifact(runId, { sourcePath: start, name: 'start.json', kind: 'run-start' });
  if (verdict) appendEvent(runId, { event: 'verdict.recorded', step: 'build', reviewer: 'opus', ...verdict, treeSha: git(origin, 'rev-parse', `${head}^{tree}`), baseSha: git(origin, 'merge-base', head, MAIN), headSha: head, ruleHash: ruleHashOf('high', FLOW.gates.high) });
  judged(runId, head);
  appendEvent(runId, { event: 'run.ended', outcome: 'succeeded' });
  try { return await unbuilt('high', flow); } finally { rmSync(runDir(runId), { recursive: true, force: true }); }
};

test('watcher merge: a pull request a flow run built follows that run\'s flow, one a run of your own trigger only continued the flow of pull-requests', async () => {
  holdsMain();
  merges(await withRun('builtin/implement', REVIEWS));
  waitsForReview(await withRun('builtin/implement-review', {}));
  waitsForReview(await withRun('builtin/implement', REVIEWS, { trigger: 'mend', continued: true }));
  merges(await withRun('builtin/implement', {}, { trigger: 'mend', continued: true }));
});

test('watcher merge: under a flow with no review step a verdict that asks for the owner still holds the merge, and a failed one holds nothing', async () => {
  holdsMain();
  assert.match((await withRun('builtin/implement', {}, { verdict: { verdict: 'needs-human', reason: 'no rule for it' } }))!, /^needs-human: /);
  merges(await withRun('builtin/implement', {}, { verdict: { verdict: 'fail', findings: { blocking: 1, important: 0, minor: 0 } } }));
});

test('watcher merge: while the trigger pull-requests is off no fix and no review worker starts and each pull request that waits is the owner\'s step, while merges and merges in code go on', async () => {
  holdsMain();
  const WAITS = 'waits for you at https://github.com/o/a/pull/10 (the trigger pull-requests is off (user)), no worker starts: ';
  const review = care({ enabled: false, flow: 'builtin/implement-review' });
  const waiting: [object, Gate, string][] = [[OFF, { conclusion: 'FAILURE' }, 'CI red: checks'], [OFF, { threads: [THREAD] }, `1 unresolved review thread(s) at ${tip('feat/7-x')}`], [review, {}, `a review, no valid verdicts at ${tip('feat/7-x')}: a full review`]];
  for (const [flow, options, needs] of waiting) {
    assert.equal(await unbuilt('critical', flow, options), WAITS + needs);
    assert.equal(notes.get('o/a#10')?.hold, 'owner');
  }
  // Its next poll that needs no worker ends the step.
  merges(await unbuilt('critical', OFF));
  assert.equal(notes.get('o/a#10')?.hold, null);
  const real = await gate([11], { conflict: true, built: false, config: { flow: OFF } });
  assert.ok(real.lines.some((l) => l.startsWith('o/a#11: waits for you at https://github.com/o/a/pull/11 (the trigger pull-requests is off (user)), no worker starts: a merge conflict with main')), real.lines.join('\n'));
  git(origin, 'update-ref', 'refs/heads/feat/9-x', NINE);
  const clean = await gate([12], { conflict: true, built: false, config: { flow: OFF } });
  assert.ok(clean.lines.some((l) => l.startsWith('o/a#12: conflict follow-up: merged main in code and pushed ')), clean.lines.join('\n'));
});

test('watcher merge: a real conflict that waits while pull-requests is off is not read or merged in code again until it changes, and its owner step stays', async () => {
  const m = memory(), clone = join(root, 'a'), ref = 'refs/remotes/origin/feat/8-x';
  // One poll: whether it read the pull request's texts and fetched its branch, which the merge in code does first.
  const poll = async (conclusion = 'SUCCESS') => {
    git(clone, 'update-ref', '-d', ref);
    const { gh } = await gate([11], { conflict: true, built: false, conclusion, config: { flow: OFF }, m });
    assert.equal(notes.get('o/a#11')?.hold, 'owner');
    assert.match(m.seen.get('o/a#11')!, /^waits for you at /);
    return [gh.some((c) => c.includes('issues/11/comments')), git(clone, 'for-each-ref', ref) !== ''];
  };
  assert.deepEqual([await poll(), await poll(), await poll(''), await poll('')], [[true, true], [false, false], [true, true], [false, false]]);
  // Another line took the step's place: read again, so the step comes back.
  m.seen.set('o/a#11', 'skip: taken');
  assert.deepEqual(await poll(''), [true, true]);
});

test('watcher merge: outside the activeHours of pull-requests no worker starts, and that is no step of the owner', async () => {
  holdsMain();
  const at = (h: number) => `${String((new Date().getHours() + h) % 24).padStart(2, '0')}:00`, hours = `${at(2)}-${at(3)}`;
  assert.equal(await unbuilt('critical', care({ activeHours: hours }), { conclusion: 'FAILURE' }), `no worker starts outside activeHours ${hours} of the trigger pull-requests: CI red: checks`);
  assert.equal(notes.get('o/a#10')?.hold, 'start');
});

test('watcher merge: the safety stop, one worker per pull request, whose text is trusted and the merge rules hold under a flow with a review step', async () => {
  holdsMain();
  assert.equal(await unbuilt('critical', { ...REVIEWS, followUps: 0 }, { conclusion: 'FAILURE' }), 'needs-human: 0 follow-ups ran and still CI red: checks');
  assert.match((await unbuilt('critical', REVIEWS, { conclusion: 'FAILURE' }, [{ job: 'at-work', handled: false, started: new Date().toISOString() }]))!, /^skip: /);
  assert.match((await unbuilt('critical', REVIEWS, { conclusion: 'FAILURE', author: 'stranger' }))!, /^skip: /);
  // Its review done, the owner's paths still hold it.
  const [held] = await reviewed(tip('feat/7-x'), 1, false, [], WORKFLOW);
  assert.ok(held!.lines.includes('o/a#10: not merged, labelled cl:needs-human: sensitive paths .github/workflows/ci.yml'), held!.lines.join('\n'));
});

test('watcher merge: the watcher\'s own draft becomes ready once a fix is pushed while a session works on its branch, and a person\'s draft stays', async () => {
  holdsMain();
  const drafts = join(dir, 'drafts.json'), clone = join(root, 'a'), lead = join(root, 'lead-7'), ready = (gh: string[]) => gh.filter((c) => c.startsWith('pr ready '));
  git(clone, 'fetch', '--quiet', 'origin', 'feat/7-x:feat/7-x');
  git(clone, 'worktree', 'add', '--quiet', lead, 'feat/7-x');
  const busy = spawn('sleep', ['60'], { cwd: lead, stdio: 'ignore' });
  // The watcher's draft for a request made at the head from, whose thread is resolved since.
  const asked = 'https://github.com/o/a/pull/10#discussion_r41 w 2026-12-07T10:00:00Z';
  const made = (from: string) => writeFileSync(drafts, JSON.stringify({ 'o/a#10': { at: new Date(Date.now() - 600_000).toISOString(), head: from, asked: { [asked]: from }, told: true } }));
  try {
    made(MAIN);
    const own = await gate([10], { files: A_TXT, draft: true });
    assert.deepEqual(ready(own.gh), ['pr ready 10 -R o/a'], own.lines.join('\n'));
    // The session still holds the merge.
    const next = await gate([10], { files: A_TXT });
    assert.ok(next.lines.some((l) => l.startsWith('o/a#10: skip: a session works on its branch in ')), next.lines.join('\n'));
    made(MAIN);
    const labelled = await gate([10], { files: A_TXT, draft: true, labels: [{ name: 'cl:session' }] });
    assert.deepEqual(ready(labelled.gh), ['pr ready 10 -R o/a'], labelled.lines.join('\n'));
    rmSync(drafts);
    const person = await gate([10], { files: A_TXT, draft: true });
    assert.deepEqual(ready(person.gh), [], person.lines.join('\n'));
  } finally {
    busy.kill();
    rmSync(drafts, { force: true });
    git(clone, 'worktree', 'remove', '--force', lead);
    git(clone, 'branch', '--quiet', '-D', 'feat/7-x');
  }
});

test('watcher merge: a running follow-up takes its pull request out of the merge queue, which gets it again at the pushed head once its checks are green', async () => {
  holdsMain();
  const head = tip('feat/7-x'), jobsFile = join(dir, 'jobs.json'), before = readFileSync(jobsFile, 'utf8'), m = memory();
  const at = (queued: boolean, removed: object | null = null) => writeFileSync(queueFile, `true\n${queued}\n${JSON.stringify(removed)}\n`);
  const job = (more: object) => writeFileSync(jobsFile, JSON.stringify([...JSON.parse(before), { job: 'fix-10', sessionProvider: providerScript, repo: 'o/a', pr: 10, branch: 'feat/7-x', followUp: true, head, started: new Date().toISOString(), ...more }]));
  const moves = (gh: string[]) => gh.flatMap((c) => /\b(?:en|de)queuePullRequest/.exec(c)?.[0] ?? []);
  const poll = async (more: Gate = {}) => { m.green.set('o/a#10', { head: tip('feat/7-x'), since: 0 }); return await gate([10], { files: A_TXT, m, ...more }); };
  try {
    at(true);
    // A review pushes nothing.
    job({ review: true });
    const review = await poll();
    assert.deepEqual(moves(review.gh), [], review.lines.join('\n'));
    job({});
    const out = await poll();
    assert.ok(out.lines.includes('o/a#10: taken out of the merge queue of main: a follow-up works on its branch'), out.lines.join('\n'));
    assert.deepEqual(moves(out.gh), ['dequeuePullRequest']);
    at(false, { reason: 'manual', at: new Date().toISOString(), commit: null });
    const works = await poll();
    assert.deepEqual(moves(works.gh), [], works.lines.join('\n'));
    const pushed = git(origin, 'commit-tree', '-p', head, '-m', 'fix', `${head}^{tree}`);
    git(origin, 'update-ref', 'refs/heads/feat/7-x', pushed);
    job({ handled: true, outcome: true, left: [pushed] });
    const pending = await poll({ conclusion: '' });
    assert.deepEqual(moves(pending.gh), [], pending.lines.join('\n'));
    const green = await poll();
    assert.ok(green.lines.includes(`o/a#10: queued ${pushed}`), green.lines.join('\n'));
  } finally {
    rmSync(queueFile, { force: true });
    git(origin, 'update-ref', 'refs/heads/feat/7-x', head);
    writeFileSync(jobsFile, before);
  }
});

// A pull request of o/a behind a merge queue: queue holds it, or left it with the error its own merge group's job unit failed with at at, or never had it.
type InQueue = { n: number; branch: string; title?: string; created?: string; queue?: 'last' | { error: string; at?: string } };
const TEN: InQueue = { n: 10, branch: 'feat/7-x', queue: { error: 'badge server: timed out after 10 s' } };
const ELEVEN: InQueue = { n: 11, branch: 'feat/8-x', queue: { error: 'badge server: timed out after 12 s', at: '2026-12-09T01:03:00Z' } };
const FIX: InQueue = { n: 12, branch: 'feat/9-x', title: 'ci(unit): a slow badge server fails no merge queue run', created: '2026-12-09T02:00:00Z' };
// Polls of o/a with those pull requests open, each green: merged, the time each one that merged did; jump, whether the host lets the login put one at the front.
// Gives the log lines, the enqueued pull requests as `<number> <head> <jump>`, the numbers taken out of the queue, those labelled and the workers started.
const queuePolls = async (act: (poll: (pulls: InQueue[], more?: { m?: Memory; merged?: Record<number, string>; jump?: boolean }) => Promise<{ m: Memory; lines: string[]; enqueued: string[]; dequeued: string[]; labelled: string[]; workers: string[] }>) => void | Promise<void>) => {
  const user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), before = readFileSync(user, 'utf8'), jobsFile = join(dir, 'jobs.json'), jobs = readFileSync(jobsFile, 'utf8');
  const gh = join(bin, 'gh'), base = readFileSync(gh, 'utf8'), started = join(root, 'queue-starts.log');
  const session = installSessionProvider(`import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2), brief = args[args.indexOf('--brief-file') + 1];
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false })); process.exit(0); }
if (args[0] === 'start') appendFileSync(${JSON.stringify(started)}, JSON.stringify(readFileSync(brief, 'utf8')) + '\\n');
console.log(JSON.stringify(args[0] === 'start' ? { job: 'queue-' + readFileSync(${JSON.stringify(started)}, 'utf8').split('\\n').length } : args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
  const { reviewBots, repos } = JSON.parse(before);
  // A home that does not exist: the host check cannot read the machine, whose load would hold the starts, and allows 2.
  Object.assign(process.env, { HOME: join(root, 'no-home'), GIT_CONFIG_GLOBAL: join(root, '.gitconfig') });
  writeFileSync(user, JSON.stringify({ maxWorkers: 4, session, reviewBots, repos, flow: { triggers: { 'pull-requests': { flow: 'builtin/implement' }, 'red-main': { flow: 'builtin/implement' } } } }));
  writeFileSync(join(bin, 'gh-base'), base, { mode: 0o755 });
  writeFileSync(compared, A_TXT);
  holdsMain();
  const all = [TEN, ELEVEN, FIX];
  writeFileSync(jobsFile, JSON.stringify(all.map(({ n, branch }) => ({ job: `built-${n}`, sessionProvider: session, repo: 'o/a', branch, flow: { run: 'flow-b', step: 'build', occurrence: 1, kind: 'build' }, started: '2026-12-08T10:00:00Z', handled: true, outcome: true, role: { build: { candidates: [] }, risk: 'medium' } }))));
  const sha = (letter: string, n: number) => letter.repeat(38) + String(n);
  const say = (value: unknown) => `printf '%s\\n' '${JSON.stringify(value).replaceAll("'", `'\\''`)}'`;
  try {
    await act(async (pulls, { m, merged = {}, jump = true } = {}) => {
      const view = (n: number, branch: string, created: string) => ({ number: n, title: 'x', state: merged[n] ? 'MERGED' : 'OPEN', author: { login: 'me' }, body: risk(...LOW), headRefName: branch, headRefOid: n === 30 ? sha('3', 30) : tip(branch), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeStateStatus: 'CLEAN', reviewDecision: '', autoMergeRequest: null, createdAt: created, closedAt: merged[n] ?? null, mergedAt: merged[n] ?? null, mergeCommit: null });
      const left = (p: InQueue) => (typeof p.queue === 'object' ? { at: '2026-12-09T00:03:00Z', ...p.queue } : null);
      writeFileSync(gh, `#!/bin/sh
case "$*" in
${pulls.map((p) => { const l = left(p), at = Date.parse(l?.at ?? '2026-12-09T00:03:00Z'), ago = (s: number) => new Date(at - s * 1000).toISOString(); return `  *isMergeQueueEnabled*"-F n=${p.n} "*) printf '%s\\n' true ${p.queue === 'last'} '${JSON.stringify(l && { reason: 'failed_checks', at: l.at, commit: sha('d', p.n) })}' ${p.queue === 'last' ? 'false' : 'null'} ;;
  "api --paginate repos/o/a/actions/runs?head_sha=${sha('d', p.n)}&"*) ${say({ id: 500 + p.n, name: 'ci', path: 'ci.yml', workflowId: 1, event: 'merge_group', status: 'completed', conclusion: 'failure', attempt: 1, headSha: sha('d', p.n), headRepository: 'o/a', createdAt: ago(180), updatedAt: ago(30), url: 'u' })} ;;
  "api --paginate repos/o/a/actions/runs/${500 + p.n}/jobs?"*) ${say({ id: 600 + p.n, name: 'unit', conclusion: 'failure', startedAt: ago(180), completedAt: ago(30), steps: [{ name: 'test', conclusion: 'failure', startedAt: ago(120), completedAt: ago(30) }] })} ;;
  "api --allow-escape-sequences repos/o/a/actions/jobs/${600 + p.n}/logs") printf '%s\\n' '${ago(60)} ${l?.error}' '${ago(40)} ##[error]Process completed with exit code 1.' ;;
  "api repos/o/a/commits/${sha('d', p.n)} --jq .parents"*) echo ${MAIN} ;;
  "api repos/o/a/commits/${sha('e', p.n)} --jq .parents"*) printf '%s\\n' ${MAIN} ${tip(p.branch)} ;;
  "api repos/o/a/pulls/${p.n} --jq .head.sha") echo ${tip(p.branch)} ;;
  "api repos/o/a/pulls/${p.n} --jq"*) printf '%s\\n' ${tip(p.branch)} ${sha('e', p.n)} ;;
  "api repos/o/a/compare/${MAIN}...${sha('e', p.n)} --jq .files"*) ${say(JSON.parse(A_TXT))} ;;
  "pr view ${p.n} -R o/a --json id --jq .id") echo PR_${p.n} ;;
  "pr view ${p.n} -R o/a --json closingIssuesReferences "*) echo '[]' ;;`; }).join('\n')}
${[...all, { n: 30, branch: 'cedarloom/queue-x' }].map((p: InQueue) => `  "pr view ${p.n} -R o/a --json number,"*) ${say(view(p.n, p.branch, p.created ?? '2026-12-08T00:00:00Z'))} ;;`).join('\n')}
  *"/actions/runs?head_sha="*) ${say({ id: 41, name: 'ci', path: 'ci.yml', workflowId: 1, event: 'pull_request', status: 'completed', conclusion: 'success', attempt: 1, headSha: 'x', headRepository: 'o/a', createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-08T00:00:00Z', url: 'u' })} ;;
  *enqueuePullRequest*) ${jump ? '' : `case "$*" in *jump=true*) echo "$*" >> '${calls}'; echo 'refused' >&2; exit 1 ;; esac; `}echo "$*" >> '${calls}'; for a; do case "$a" in head=*) echo "\${a#head=}" ;; esac; done; exit 0 ;;
  *) exec '${join(bin, 'gh-base')}' "$@" ;;
esac
`, { mode: 0o755 });
      writeFileSync(prs, JSON.stringify(pulls.map((p) => ({ number: p.n, url: `https://github.com/o/a/pull/${p.n}`, title: p.title ?? 'x', author: { login: 'me' }, headRefName: p.branch, headRefOid: tip(p.branch), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], createdAt: p.created ?? '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' }))));
      writeFileSync(calls, '');
      writeFileSync(started, '');
      if (!m) { m = memory(); for (const p of all) m.green.set(`o/a#${p.n}`, { head: tip(p.branch), since: 0 }); }
      const lines: string[] = [], log = console.log;
      console.log = (line: unknown) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
      try { await cycle(m); } finally { console.log = log; }
      const made = readFileSync(calls, 'utf8').split('\n');
      const of = (call: string) => made.filter((c) => c.includes(call));
      return {
        m, lines, dequeued: of('dequeuePullRequest').map((c) => /id=PR_(\d+)/.exec(c)?.[1] ?? c), labelled: of('labels[]=cl:needs-human'),
        enqueued: of('enqueuePullRequest').map((c) => ['id=PR_', 'head=', 'jump='].map((k) => new RegExp(`${k}(\\w+)`).exec(c)?.[1]).join(' ')),
        workers: readFileSync(started, 'utf8').split('\n').filter(Boolean).map((l): string => JSON.parse(l)),
      };
    });
  } finally {
    process.env['HOME'] = root;
    delete process.env['GIT_CONFIG_GLOBAL'];
    writeFileSync(gh, base);
    writeFileSync(user, before);
    writeFileSync(jobsFile, jobs);
    writeFileSync(prs, '[]');
    writeFileSync(compared, WORKFLOW);
    rmSync(join(dir, 'queue-faults.json'), { force: true });
  }
};

const HELD = (n: number) => `o/a#${n}: wait: unit / test fails in the merge queue of main for other pull requests too, queued again once that is fixed`;
const queueRuns = () => (existsSync(dirname(runDir('x'))) ? readdirSync(dirname(runDir('x'))) : []).filter((id) => readJournal(id).events.some((e) => e.event === 'run.started' && e['branch']?.toString().startsWith('cedarloom/queue-')));

test('watcher merge: merge queue fault: two pull requests that fail alike start one fix and no follow-ups, and are queued again at their heads once it merged', async () => {
  await queuePolls(async (poll) => {
    const { m, ...first } = await poll([TEN, ELEVEN]);
    const runs = queueRuns();
    try {
      assert.equal(runs.length, 1, first.lines.join('\n'));
      const again = await poll([TEN, ELEVEN], { m });
      for (const n of [10, 11]) assert.ok(first.lines.includes(HELD(n)), first.lines.join('\n'));
      for (const { lines, enqueued, labelled } of [first, again]) assert.deepEqual([lines.filter((l) => l.includes('follow-up')), enqueued, labelled], [[], [], []]);
      assert.deepEqual(queueRuns(), runs);
      appendEvent(runs[0]!, { event: 'pr.pushed', pr: 30, headSha: '3'.repeat(40) });
      appendEvent(runs[0]!, { event: 'run.ended', outcome: 'succeeded' });
      const { enqueued, lines, labelled } = await poll([TEN, ELEVEN], { m, merged: { 30: '2026-12-10T00:00:00Z' } });
      assert.deepEqual([enqueued, labelled], [[`10 ${tip('feat/7-x')} false`, `11 ${tip('feat/8-x')} false`], []], lines.join('\n'));
    } finally { for (const id of runs) rmSync(runDir(id), { recursive: true, force: true }); }
  });
});

test('watcher merge: merge queue fault: a different error, or one pull request alone, gets its own follow-up, which stops and counts no try once another fails alike', async () => {
  await queuePolls(async (poll) => {
    const other = await poll([TEN, { ...ELEVEN, queue: { error: 'test failed: 1 is not 2' } }]);
    for (const n of [10, 11]) assert.ok(other.lines.includes(`o/a#${n}: follow-up 1 started: merge queue CI red: unit`), other.lines.join('\n'));
    assert.deepEqual([queueRuns(), other.enqueued], [[], []]);
  });
  await queuePolls(async (poll) => {
    const { m, ...alone } = await poll([TEN, { n: 11, branch: 'feat/8-x', queue: 'last' }]);
    assert.ok(alone.lines.includes('o/a#10: follow-up 1 started: merge queue CI red: unit'), alone.lines.join('\n'));
    assert.deepEqual(queueRuns(), []);
    const both = await poll([TEN, ELEVEN, FIX], { m });
    assert.ok(both.lines.some((l) => /^o\/a#10: follow-up \S+ stopped: /.test(l)), both.lines.join('\n'));
    assert.deepEqual([both.labelled, both.workers], [[], []]);
  });
});

test('watcher merge: merge queue fault: an open pull request that names the queue and the job is its fix and goes to the front, at the end where the host refuses that', async () => {
  const head = tip('feat/9-x');
  await queuePolls(async (poll) => {
    const { lines, enqueued } = await poll([TEN, ELEVEN, FIX]);
    assert.deepEqual([enqueued, queueRuns()], [[`12 ${head} true`], []], lines.join('\n'));
  });
  await queuePolls(async (poll) => {
    const { lines, enqueued } = await poll([TEN, ELEVEN, FIX], { jump: false });
    assert.deepEqual(enqueued, [`12 ${head} true`, `12 ${head} false`], lines.join('\n'));
  });
  // One queued behind others moves to the front, once.
  await queuePolls(async (poll) => {
    const { m, lines, dequeued, enqueued } = await poll([TEN, ELEVEN, { ...FIX, queue: 'last' }]);
    assert.deepEqual([dequeued, enqueued], [['12'], [`12 ${head} true`]], lines.join('\n'));
    const again = await poll([TEN, ELEVEN, { ...FIX, queue: 'last' }], { m });
    assert.deepEqual([again.dequeued, again.enqueued], [[], []], again.lines.join('\n'));
    // The fix merged: what it held is queued again, at the same heads.
    const after = await poll([TEN, ELEVEN], { m, merged: { 12: '2026-12-10T00:00:00Z' } });
    assert.deepEqual(after.enqueued, [`10 ${tip('feat/7-x')} false`, `11 ${tip('feat/8-x')} false`], after.lines.join('\n'));
  });
});

test('watcher merge: merge queue fault: with whoseWork mine it starts no fix and asks its owner, and a fix merged by hand queues the held pull requests again', async () => {
  await queuePolls(async (poll) => {
    const user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), cfg = JSON.parse(readFileSync(user, 'utf8'));
    cfg.repos['o/a'].whoseWork = 'mine';
    writeFileSync(user, JSON.stringify(cfg));
    const { m, lines, enqueued } = await poll([TEN, ELEVEN]);
    assert.deepEqual([queueRuns(), enqueued], [[], []], lines.join('\n'));
    assert.ok(lines.some((l) => l.includes(' fix: ') && l.includes('queue yours again once it is fixed')), lines.join('\n'));
    await poll([TEN, ELEVEN, FIX], { m });
    const after = await poll([TEN, ELEVEN], { m, merged: { 12: '2026-12-10T00:00:00Z' } });
    assert.deepEqual(after.enqueued, [`10 ${tip('feat/7-x')} false`, `11 ${tip('feat/8-x')} false`], after.lines.join('\n'));
  });
});

// Last in this file: a 429 pauses every GitHub call of this process for a minute.
test('watcher merge: a 429 at the merge is left to the next poll with no label', () => {
  writeFileSync(calls, '');
  writeFileSync(headFile, 'outage-429\n');
  assert.throws(() => merge('o/r', 7, 'outage-429', JUDGED, 'main', false, () => false), NextPoll);
  assert.ok(!readFileSync(calls, 'utf8').includes('labels[]=cl:needs-human'));
});
