import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from './ext-provider.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-red-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
// o/a is listed first; one worker at most, which a running worker elsewhere takes.
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, merge: true, watch: { repos: { 'o/a': { path: join(root, 'a') }, 'o/r': { path: join(root, 'r') } } } }));

const RED = 'b'.repeat(40);
const HEAD = 'c'.repeat(40);
const FIX_HEAD = 'e'.repeat(40);
const STALE_HEAD = 'f'.repeat(40);
// A head whose comparison with RED fails.
const UNCOMPARED_HEAD = '1'.repeat(40);
// gh: o/r's default branch is red at RED, o/a's is green and o/a has pull request #1 with a failed check; o/r's owner issue #4 is open
// and no pull request has a red fix branch. Each call is logged with its input on one line (only shell builtins: PATH holds bin alone).
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
// o/r's completed runs on main, one JSON line each, and the watcher's issues titled "Workflow failed", as each test sets them.
// o/r's head state is the stateFile's.
// The runs of RED that did not pass, one JSON line each, as a test sets them.
const runsFile = join(root, 'runs'), issuesFile = join(root, 'issues'), stateFile = join(root, 'head'), redRunsFile = join(root, 'red-runs'), prsFile = join(root, 'prs');
writeFileSync(runsFile, '');
writeFileSync(redRunsFile, '');
writeFileSync(stateFile, 'FAILURE');
writeFileSync(issuesFile, '[]');
writeFileSync(prsFile, '[]');
// The check contexts of RED, one JSON line each: run 12 is o/r's own, run 13 one a fork pull request started at RED.
const contextsFile = join(root, 'contexts');
const context = (run, conclusion, startedAt) => JSON.stringify({ name: 'unit', status: 'COMPLETED', conclusion, startedAt, completedAt: startedAt, detailsUrl: `https://github.com/o/r/actions/runs/${run}/job/${run}0`, checkSuite: { workflowRun: { databaseId: run, workflow: { name: 'ci' } } } });
const ownRed = `${context(12, 'FAILURE', '2026-12-07T06:00:00Z')}\n`;
writeFileSync(contextsFile, ownRed);
// The checks o/r's recent pull requests report, one JSON line each: ci's lint and unit run on pull requests too.
const prChecksFile = join(root, 'pr-checks');
const prCheck = (conclusion) => ['lint', 'unit'].map((name) => `${JSON.stringify({ name, status: 'COMPLETED', conclusion: name === 'unit' ? conclusion : 'SUCCESS', checkSuite: { workflowRun: { workflow: { name: 'ci' } } } })}\n`).join('');
writeFileSync(prChecksFile, prCheck('SUCCESS'));
// The watcher's issues titled "Main red at bbbbbbb", and issue 9's last comment, as a test sets them.
const ownFile = join(root, 'own'), commentFile = join(root, 'comment');
writeFileSync(ownFile, '[]');
writeFileSync(commentFile, '');
const head = (name, state) => `{"target":{"oid":"${name === 'r' ? RED : 'd'.repeat(40)}","statusCheckRollup":{"state":"${state}"}}}`;
const repo = (name, state) => `{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${name === 'r' ? RED : 'd'.repeat(40)}","statusCheckRollup":{"state":"${state}"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
read -r state < '${stateFile}'
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$* <<$input>>" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head('a', 'SUCCESS')}},"r1":{"defaultBranchRef":${head('r', `'"$state"'`)}}}}' ;;
  *defaultBranchRef*name=r) echo '${repo('r', `'"$state"'`)}' ;;
  *defaultBranchRef*name=a) echo '${repo('a', 'SUCCESS')}' ;;
  "pr list -R o/a --state open"*) echo '[{"number":1,"url":"https://github.com/o/a/pull/1","title":"x","author":{"login":"me"},"headRefName":"feat/1-x","headRefOid":"${HEAD}","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN","reviewDecision":"","statusCheckRollup":[{"name":"checks","workflowName":"ci","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://github.com/o/a/actions/runs/1/job/2"}],"updatedAt":"2026-12-09T00:00:00Z"}]' ;;
  "pr list -R o/r --state open"*) while IFS= read -r l || [ -n "$l" ]; do printf '%s\\n' "$l"; done < '${prsFile}' ;;
  "api repos/o/r/compare/${RED}...${FIX_HEAD}?per_page=1 --jq .status") echo ahead ;;
  "api repos/o/r/compare/${RED}...${STALE_HEAD}?per_page=1 --jq .status") echo diverged ;;
  "api repos/o/r/compare/${RED}...${UNCOMPARED_HEAD}?per_page=1 --jq .status") echo 'HTTP 502: Bad Gateway' >&2; exit 1 ;;
  "api repos/o/r/commits/"*" --jq .commit.committer.date") echo 2026-12-09T00:00:00Z ;;
  *"-f oid=${RED} --jq"*) while IFS= read -r l; do echo "$l"; done < '${contextsFile}' ;;
  *"pullRequests(states: [OPEN, MERGED]"*"name=r --jq"*) while IFS= read -r l; do echo "$l"; done < '${prChecksFile}' ;;
  "api repos/o/r/actions/runs/12 "*) echo o/r ;;
  "api repos/o/a/actions/runs/1 "*) echo o/a ;;
  "api repos/o/r/actions/runs/13 "*) echo fork/r ;;
  "api repos/o/r/actions/runs/14 "*) exit 1 ;;
  "api -i repos/o/r/actions/runs?branch=main&"*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n2\\n'; while IFS= read -r l; do echo "$l"; done < '${runsFile}' ;;
  *'in:title "Workflow failed"'*|'issue list -R o/r --state open --search in:title "Main red at" '*) while IFS= read -r l || [ -n "$l" ]; do printf '%s\\n' "$l"; done < '${issuesFile}' ;;
  "api -i repos/o/r/actions/workflows?per_page=100"*) printf 'HTTP/2.0 200 OK\\r\\n\\r\\n2\\n9\\n' ;;
  "api --paginate repos/o/r/actions/runs?head_sha=${RED}&"*) while IFS= read -r l; do echo "$l"; done < '${redRunsFile}' ;;
  "api --paginate repos/o/r/actions/runs/12/jobs"*) echo '{"id":12,"name":"unit","conclusion":"failure","startedAt":"2026-12-07T06:00:00Z","completedAt":"2026-12-07T06:00:09Z","steps":[{"name":"Test","conclusion":"failure","startedAt":"2026-12-07T06:00:01Z","completedAt":"2026-12-07T06:00:08Z"}]}' ;;
  "api --allow-escape-sequences repos/o/r/actions/jobs/12/logs") printf '2026-12-07T06:00:05.000Z ##[error]The job was not acquired by Runner of type hosted even after multiple attempts\n' ;;
  "api --paginate repos/o/r/actions/runs/"*"/jobs"*) echo '{"id":11,"name":"refresh","conclusion":"failure","startedAt":"2026-12-07T06:00:00Z","completedAt":"2026-12-07T06:00:09Z","steps":[{"name":"Fetch the directory","conclusion":"failure","startedAt":"2026-12-07T06:00:01Z","completedAt":"2026-12-07T06:00:08Z"}]}' ;;
  "api --allow-escape-sequences repos/o/r/actions/jobs/11/logs") printf '2026-12-07T06:00:00.100Z Set up job\n2026-12-07T06:00:05.000Z Error: the directory answered 503\n' ;;
  'issue list -R o/r --state all --search in:title "Main red at bbbbbbb" '*) while IFS= read -r l || [ -n "$l" ]; do echo "$l"; done < '${ownFile}' ;;
  "issue view 9 -R o/r --json comments"*) while IFS= read -r l || [ -n "$l" ]; do echo "$l"; done < '${commentFile}' ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  "issue create -R o/r"*) echo https://github.com/o/r/issues/5 ;;
  "issue view "[456]" -R o/r --json state,"*) echo '{"state":"OPEN","stateReason":"","title":"Main red at bbbbbbb","body":"","labels":[],"milestone":null,"createdAt":"2026-12-07T00:00:00Z","updatedAt":"2026-12-07T00:00:00Z"}' ;;
  *) ;;
esac
`, { mode: 0o755 });
linkGit(bin);
process.env.PATH = bin;
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });

// A session provider: busy runs, a job whose id starts with rerun has ended asking for a rerun, one whose id starts with clean has
// ended with nothing to say, every other job has ended with its reason.
const providerScript = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
const result = id.startsWith('rerun') ? { question: null, reason: null, rerun: 'The runner lost its network.' } : id.startsWith('clean') ? { question: null, reason: null, rerun: null } : { question: null, reason: 'The failure is in a third-party service.' };
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: id === 'busy' ? 'running' : 'done', result } : { job: id, stopped: true }));
`);
const busy = { job: 'busy', sessionProvider: providerScript, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() };
const jobs = (list) => writeFileSync(join(dir, 'jobs.json'), JSON.stringify(list));
const memory = (red) => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), readyWaits: new Map(), labelers: new Map(), retried: new Map(), red, empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), refused: new Map(), machine: { incident: null } });
// The log lines of one cycle, and the gh calls it made; given, the memory of an earlier cycle of the same watcher run.
const run = (red, given) => {
  writeFileSync(calls, '');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  // A fresh memory is a new watcher run, and so is the log's hold tracking.
  if (!given) logAt('info');
  const mem = given ?? memory(red);
  try { cycle(mem); } finally { console.log = log; }
  return { lines, gh: readFileSync(calls, 'utf8'), mem };
};
const { cycle } = await import('../watcher/cedarloom.mts');
const { logAt } = await import('../watcher/common.mts');

test('watcher red default branch: the fix of a red default branch comes first in the start order, and while its fix waits for room no other worker starts', () => {
  jobs([busy]);
  const { lines, gh } = run(new Map());
  assert.ok(lines.some((l) => l.startsWith('o/r main: red at bbbbbbb, merges held, the fix waits: ')), lines.join('\n'));
  // The owner issue opens while the fix waits.
  assert.match(gh, /^issue create -R o\/r --title Main red at bbbbbbb --label cl:needs-human /m);
  assert.ok(lines.includes('o/a#1: follow-up held: the fix of red o/r goes first, behind o/r main'), lines.join('\n'));
});

test('watcher red default branch: a fix worker that ended without a pull request leaves the owner issue with cl:needs-human and its reason, and no second worker starts for that commit', () => {
  jobs([busy, { job: 'fix', sessionProvider: providerScript, repo: 'o/r', branch: 'cedarloom/red-bbbbbbb', red: RED, issue: 4, started: new Date().toISOString() }]);
  const { lines, gh } = run(new Map());
  const edit = gh.split('\n').find((l) => l.startsWith('issue edit 4 -R o/r '));
  assert.match(edit, /--add-label cl:needs-human/);
  assert.match(edit, /> The failure is in a third-party service\./);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).filter((j) => j.red === RED).map((j) => [j.job, j.handled]), [['fix', true]]);
  // No fix starts or waits for the commit, and the other repository's start is not held for it.
  assert.ok(!lines.some((l) => l.startsWith('o/r main: ')), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('the fix of red')), lines.join('\n'));
});

test('watcher red fix heads: a follow-up of the watcher on the fix branch, started on a head the fix left, adds the head it ends on; one started on another head and a review follow-up add none', () => {
  // A worktree whose one commit is the head the worker ended on.
  const ended = (name) => {
    const wt = join(root, name);
    mkdirSync(wt);
    const git = (...args) => execFileSync('git', ['-C', wt, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
    git('init', '-q');
    writeFileSync(join(wt, 'f'), name);
    git('add', 'f');
    git('commit', '-qm', name);
    return [wt, git('rev-parse', 'HEAD')];
  };
  const [on, onHead] = ended('wt-on'), [off] = ended('wt-off'), [review] = ended('wt-review');
  const branch = 'cedarloom/red-bbbbbbb', started = new Date().toISOString();
  const follow = (job, worktree, head, over = {}) => ({ job, sessionProvider: providerScript, repo: 'o/r', pr: 7, followUp: true, branch, head, worktree, started, ...over });
  jobs([busy, { job: 'fixed', sessionProvider: providerScript, repo: 'o/r', branch, red: RED, issue: 4, pr: 7, left: [FIX_HEAD], started, handled: true, outcome: true },
    follow('clean-on', on, FIX_HEAD), follow('clean-off', off, STALE_HEAD), follow('clean-review', review, FIX_HEAD, { review: true })]);
  run(new Map());
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8')).find((j) => j.job === 'fixed').left, [FIX_HEAD, onHead]);
});

test('watcher red default branch: a failed job whose runner log says no runner took it reruns once, with no worker and no owner issue', () => {
  writeFileSync(redRunsFile, `${JSON.stringify({ id: 12, name: 'ci', event: 'push', conclusion: 'failure', status: 'completed', attempt: 1, workflowId: 3, createdAt: '2026-12-07T06:00:00Z', headRepository: 'o/r' })}\n`);
  try {
    jobs([busy]);
    const { lines, gh } = run(new Map());
    assert.deepEqual(gh.split('\n').filter((l) => l.startsWith('run rerun ')), ['run rerun 12 --failed -R o/r <<>>']);
    assert.ok(lines.includes('o/r main: red at bbbbbbb, merges held, reran ci (12): the runs failed outside the code'), lines.join('\n'));
    assert.doesNotMatch(gh, /^issue (create|edit) -R o\/r --title Main red/m);
  } finally {
    writeFileSync(redRunsFile, '');
  }
});

test('watcher red rerun asked: a fix worker that found no cause in the code gets the failed runs rerun once, and a commit still red after it keeps the owner issue', () => {
  const attempt = (n) => writeFileSync(redRunsFile, `${JSON.stringify({ id: 12, name: 'ci', event: 'push', conclusion: 'failure', status: 'completed', attempt: n, workflowId: 3, createdAt: '2026-12-07T06:00:00Z', headRepository: 'o/r' })}\n`);
  const fix = { job: 'rerun', sessionProvider: providerScript, repo: 'o/r', branch: 'cedarloom/red-bbbbbbb', red: RED, issue: 4, started: new Date().toISOString() };
  const edit = (gh) => gh.split('\n').find((l) => l.startsWith('issue edit 4 -R o/r '));
  try {
    attempt(1);
    jobs([busy, fix]);
    const asked = run(new Map());
    assert.deepEqual(asked.gh.split('\n').filter((l) => l.startsWith('run rerun ')), ['run rerun 12 --failed -R o/r <<>>']);
    assert.match(edit(asked.gh), /--add-label cl:needs-human/);
    assert.match(edit(asked.gh), /> The runner lost its network\./);
    // Pending while the rerun runs, then still red after it, with the fix's record gone from jobs.json: no second rerun and no fix
    // worker, and the owner issue stays open.
    writeFileSync(stateFile, 'PENDING');
    run(undefined, asked.mem);
    writeFileSync(stateFile, 'FAILURE');
    attempt(2);
    jobs([busy]);
    const red = run(undefined, asked.mem);
    assert.doesNotMatch(red.gh, /^run rerun /m);
    assert.doesNotMatch(red.gh, /^issue close /m);
    assert.ok(!red.lines.some((l) => l.startsWith('o/r main: ')), red.lines.join('\n'));
    // A rerun asked for runs already rerun once is none: the owner issue keeps cl:needs-human.
    jobs([busy, { ...fix, job: 'rerun-again' }]);
    const again = run(new Map());
    assert.doesNotMatch(again.gh, /^run rerun /m);
    assert.match(edit(again.gh), /--add-label cl:needs-human/);
  } finally {
    writeFileSync(redRunsFile, '');
    writeFileSync(stateFile, 'FAILURE');
  }
});

test('watcher red default branch: a fork pull request run at the head commit neither turns it red nor hides the own red run', () => {
  try {
    writeFileSync(contextsFile, `${context(12, 'SUCCESS', '2026-12-07T06:00:00Z')}\n${context(13, 'FAILURE', '2026-12-07T07:00:00Z')}\n`);
    jobs([busy]);
    const green = run(new Map());
    assert.ok(!green.lines.some((l) => l.startsWith('o/r main: red at')), green.lines.join('\n'));
    assert.doesNotMatch(green.gh, /^issue create -R o\/r --title Main red/m);
    writeFileSync(contextsFile, `${context(12, 'FAILURE', '2026-12-07T06:00:00Z')}\n${context(13, 'SUCCESS', '2026-12-07T07:00:00Z')}\n`);
    jobs([busy]);
    assert.match(run(new Map()).gh, /^issue create -R o\/r --title Main red at bbbbbbb /m);
    // A run whose head repository cannot be read keeps GitHub's red.
    writeFileSync(contextsFile, `${context(14, 'FAILURE', '2026-12-07T06:00:00Z')}\n`);
    jobs([busy]);
    assert.match(run(new Map()).gh, /^issue create -R o\/r --title Main red at bbbbbbb /m);
  } finally {
    writeFileSync(contextsFile, ownRed);
  }
});

test('watcher red default branch: a failed push-only run holds no merge and starts no fix, and its note names the workflow and its run', () => {
  try {
    // Pull requests skip ci's unit job (its if:), so it runs on pushes only.
    writeFileSync(prChecksFile, prCheck('SKIPPED'));
    jobs([busy]);
    const { lines, gh } = run(new Map());
    assert.ok(!lines.some((l) => l.startsWith('o/r main: red at') || l.includes('the fix of red')), lines.join('\n'));
    assert.doesNotMatch(gh, /^issue create -R o\/r --title Main red/m);
    assert.ok(lines.includes('o/r main push-only: failed at bbbbbbb, merges go on: ci https://github.com/o/r/actions/runs/12'), lines.join('\n'));
  } finally {
    writeFileSync(prChecksFile, prCheck('SUCCESS'));
  }
});

const WORKFLOW = '.github/workflows/refresh.yml';
const TITLE = `Workflow failed: ${WORKFLOW}`;
const wfRun = (id, conclusion, event = 'schedule') => JSON.stringify({ id, name: 'refresh', path: WORKFLOW, event, conclusion, status: 'completed', attempt: 1, workflowId: 9, createdAt: `2026-12-0${id}T06:00:00Z`, url: `https://github.com/o/r/actions/runs/${id}` });
const workflowCase = (runs, issues) => {
  writeFileSync(runsFile, `${runs.join('\n')}\n`);
  writeFileSync(issuesFile, JSON.stringify(issues));
  jobs([busy]);
  return run(new Map()).gh.split('\n');
};
const openIssue = [{ number: 6, title: TITLE, state: 'OPEN', body: 'https://github.com/o/r/actions/runs/7' }];

test('watcher red workflow: a failed scheduled run opens one owner issue that quotes failing step, and a newer passing push run leaves it', () => {
  const gh = workflowCase([wfRun(8, 'success', 'push'), wfRun(7, 'failure')], []);
  const created = gh.filter((l) => l.startsWith(`issue create -R o/r --title ${TITLE} --label cl:needs-human `));
  assert.equal(created.length, 1, gh.join('\n'));
  assert.match(created[0], /actions\/runs\/7/);
  assert.match(created[0], /refresh \/ Fetch the directory/);
  assert.match(created[0], /Error: the directory answered 503/);
  assert.doesNotMatch(created[0], /Set up job/);
});

test('watcher red workflow: a newer failed run updates workflow issue, and the run it quotes already changes nothing', () => {
  const edit = workflowCase([wfRun(8, 'failure')], openIssue).find((l) => l.startsWith('issue edit 6 -R o/r '));
  assert.match(edit, /--title Workflow failed: \.github\/workflows\/refresh\.yml --add-label cl:needs-human /);
  assert.match(edit, /actions\/runs\/8/);
  const again = workflowCase([wfRun(7, 'failure')], openIssue);
  assert.ok(!again.some((l) => l.startsWith('issue edit 6 ') || l.startsWith(`issue create -R o/r --title ${TITLE}`)), again.join('\n'));
});

test('watcher red workflow: a passing run closes workflow issue', () => {
  const gh = workflowCase([wfRun(9, 'success')], openIssue);
  assert.ok(gh.some((l) => l.startsWith('issue close 6 -R o/r --comment ') && l.includes('actions/runs/9')), gh.join('\n'));
});

// The watcher's owner issue of a red commit and the owner's issue of the same title form, both under the one shared login.
const redIssues = [{ number: 7, title: 'Main red at aaaaaaa', body: 'Red.\n\n<!-- cedarloom: agent -->' }, { number: 8, title: 'Main red at eeeeeee', body: 'Red, mine.' }];
const headCase = (state) => {
  writeFileSync(stateFile, state);
  writeFileSync(runsFile, '');
  writeFileSync(issuesFile, JSON.stringify(redIssues));
  jobs([busy]);
  try { return run(new Map()).gh.split('\n'); } finally { writeFileSync(stateFile, 'FAILURE'); }
};

test('watcher red default branch: a green head closes stale Main red issues of the watcher, naming the green commit, and an owner\'s stays open', () => {
  const gh = headCase('SUCCESS');
  assert.ok(gh.some((l) => l.startsWith('issue close 7 -R o/r --comment ') && l.includes(`https://github.com/o/r/commit/${RED}`)), gh.join('\n'));
  assert.ok(!gh.some((l) => l.startsWith('issue close 8 ')), gh.join('\n'));
});

test('watcher red default branch: a head still pending closes no Main red issue', () => {
  const gh = headCase('PENDING');
  assert.ok(!gh.some((l) => l.startsWith('issue close ')), gh.join('\n'));
});

test('watcher red default branch: the same commit red again reopens the Main red issue the watcher closed as green, and one the owner closed stays closed', () => {
  writeFileSync(ownFile, JSON.stringify([{ number: 9, title: 'Main red at bbbbbbb', state: 'CLOSED' }]));
  try {
    writeFileSync(commentFile, 'The default branch is green again at https://github.com/o/r/commit/x\n\n<!-- cedarloom: agent -->');
    jobs([busy]);
    assert.match(run(new Map()).gh, /^issue reopen 9 -R o\/r/m);
    writeFileSync(commentFile, 'Fixed by hand.');
    jobs([busy]);
    const { gh } = run(new Map());
    assert.doesNotMatch(gh, /^issue (reopen|edit) 9 /m);
  } finally {
    writeFileSync(ownFile, '[]');
  }
});

test('watcher red default branch: adopts a green fix pull request containing the red commit, ignores one without it, and falls back on failure or close', () => {
  const pr = (number, headRefOid, conclusion = 'SUCCESS') => ({
    number,
    url: `https://github.com/o/r/pull/${number}`,
    title: `fix ${number}`,
    author: { login: 'me' },
    headRefName: `fix/${number}`,
    headRefOid,
    baseRefName: 'main',
    isDraft: false,
    isCrossRepository: false,
    labels: [],
    mergeable: 'MERGEABLE',
    mergeStateStatus: 'CLEAN',
    reviewDecision: '',
    statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion, startedAt: '2026-12-09T00:00:00Z', completedAt: '2026-12-09T00:01:00Z' }],
    createdAt: '2026-12-09T00:00:00Z',
    updatedAt: '2026-12-09T00:01:00Z',
  });
  try {
    // A green pull request whose head does not contain RED is not adopted: it waits on the red hold and the fix worker queues.
    jobs([busy]);
    writeFileSync(prsFile, JSON.stringify([pr(2, STALE_HEAD)]));
    const stale = run(new Map());
    assert.ok(stale.lines.some((l) => l.startsWith('o/r main: red at bbbbbbb, merges held, the fix waits: ')), stale.lines.join('\n'));
    assert.ok(stale.lines.includes('o/r#2: wait: main is red at bbbbbbb, only its fix merges'), stale.lines.join('\n'));
    assert.ok(stale.lines.includes('o/a#1: follow-up held: the fix of red o/r goes first, behind o/r main'), stale.lines.join('\n'));

    // A green pull request whose head contains RED is adopted: no fix worker starts or holds other repositories, the owner issue and log name it, and it passes the red hold.
    jobs([busy]);
    writeFileSync(prsFile, JSON.stringify([pr(2, STALE_HEAD), pr(3, FIX_HEAD)]));
    const adopted = run(new Map());
    assert.ok(adopted.lines.includes('o/r main: red at bbbbbbb, merges held, adopted #3 as the fix, owner issue #5'), adopted.lines.join('\n'));
    const created = adopted.gh.split('\n').find((l) => l.startsWith('issue create -R o/r --title Main red at bbbbbbb '));
    assert.match(created, /adopted #3 as the fix/);
    // It passes the red hold, and as a pull request of the watcher it merges once its head has valid verdicts.
    assert.ok(adopted.lines.some((l) => l.startsWith(`o/r#3: wait: no valid verdicts at ${FIX_HEAD}: a full review, review follow-up `)), adopted.lines.join('\n'));
    assert.ok(adopted.lines.includes('o/r#2: wait: main is red at bbbbbbb, only its fix merges'), adopted.lines.join('\n'));
    assert.ok(!adopted.lines.some((l) => l.includes('the fix of red')), adopted.lines.join('\n'));

    // A new head of the adopted pull request that could not be compared with RED neither passes the red hold nor starts a fix worker.
    writeFileSync(prsFile, JSON.stringify([pr(2, STALE_HEAD), pr(3, UNCOMPARED_HEAD)]));
    const uncompared = run(new Map(), adopted.mem);
    assert.ok(uncompared.lines.includes("o/r main: red at bbbbbbb, merges held, the fix waits: a pull request's head was not compared with bbbbbbb"), uncompared.lines.join('\n'));
    assert.ok(uncompared.lines.includes('o/r#3: wait: main is red at bbbbbbb, only its fix merges'), uncompared.lines.join('\n'));
    assert.doesNotMatch(uncompared.gh, /cedarloom\/red-bbbbbbb/);

    // If the adopted pull request fails a check, adoption drops and the fix worker queues as today.
    writeFileSync(prsFile, JSON.stringify([pr(2, STALE_HEAD), pr(3, FIX_HEAD, 'FAILURE')]));
    const failed = run(new Map(), adopted.mem);
    assert.ok(failed.lines.some((l) => l.startsWith('o/r main: red at bbbbbbb, merges held, the fix waits: ')), failed.lines.join('\n'));
    assert.match(failed.gh, /^issue edit 5 -R o\/r .*cedarloom\/red-bbbbbbb/m);

    // If an adopted pull request closes, the fix worker queues as today too.
    jobs([busy]);
    writeFileSync(prsFile, JSON.stringify([pr(3, FIX_HEAD)]));
    const again = run(new Map());
    assert.ok(again.lines.includes('o/r main: red at bbbbbbb, merges held, adopted #3 as the fix, owner issue #5'), again.lines.join('\n'));
    writeFileSync(prsFile, '[]');
    const closed = run(new Map(), again.mem);
    assert.ok(closed.lines.some((l) => l.startsWith('o/r main: red at bbbbbbb, merges held, the fix waits: ')), closed.lines.join('\n'));
    assert.match(closed.gh, /^issue edit 5 -R o\/r .*cedarloom\/red-bbbbbbb/m);
  } finally {
    writeFileSync(prsFile, '[]');
  }
});
