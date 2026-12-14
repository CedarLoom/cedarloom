import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';

// The watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-merge-'));
Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), HOME: root, XDG_DATA_HOME: join(root, 'data') });
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
// One worker at most, which a running worker elsewhere takes, so a conflict follow-up that is due logs that it is held.
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, watch: { repos: { 'o/a': { path: join(root, 'a') } } } }));

// o/a's origin, git@github.com:o/a.git, is the bare repository o/a.git under root, through an ssh command of the global git config that
// runs git's command there, without the caller's git settings, as ssh carries none; with "off" in the file network it fails, as a
// network blip does. A rule of origin refuses every push to feat/13-x. main and feat/7-x change different files since their fork, as do main and its twin feat/12-x; main and
// feat/8-x change the same line. feat/10-x changes a.txt on top of main. feat/13-x and feat/14-x are feat/12-x's twins.
const origin = join(root, 'o', 'a.git');
const ssh = join(root, 'ssh');
const network = join(root, 'network');
writeFileSync(network, 'on\n');
writeFileSync(ssh, `#!/bin/sh\nread -r state < '${network}'\n[ "$state" = on ] || { echo 'ssh: connect to host github.com port 22: Network is unreachable' >&2; exit 255; }\nunset GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT\nfor last; do :; done\ncd '${root}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
writeFileSync(join(root, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.com\n[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n`);
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const work = join(root, 'work');
mkdirSync(work);
git(work, 'init', '--quiet', '-b', 'main');
const commit = (file, text) => { writeFileSync(join(work, file), text); git(work, 'add', file); git(work, 'commit', '--quiet', '--no-gpg-sign', '-m', file); };
commit('a.txt', '1\n');
commit('b.txt', '1\n');
git(work, 'branch', 'feat/7-x');
git(work, 'branch', 'feat/8-x');
for (const branch of ['feat/12-x', 'feat/13-x', 'feat/14-x']) git(work, 'branch', branch);
commit('b.txt', '2\n');
git(work, 'branch', 'feat/10-x');
for (const branch of ['feat/7-x', 'feat/10-x', 'feat/12-x', 'feat/13-x', 'feat/14-x']) {
  git(work, 'switch', '--quiet', branch);
  commit('a.txt', '2\n');
}
git(work, 'switch', '--quiet', 'feat/8-x');
commit('b.txt', '3\n');
mkdirSync(origin, { recursive: true });
git(origin, 'init', '--quiet', '--bare');
git(work, 'push', '--quiet', origin, 'main', 'feat/7-x', 'feat/8-x', 'feat/10-x', 'feat/12-x', 'feat/13-x', 'feat/14-x');
writeFileSync(join(origin, 'hooks', 'pre-receive'), '#!/bin/sh\nwhile read -r old new ref; do [ "$ref" = refs/heads/feat/13-x ] && exit 1; done\nexit 0\n', { mode: 0o755 });
const tip = (branch) => git(origin, 'rev-parse', `refs/heads/${branch}`);
const MAIN = tip('main');
mkdirSync(join(root, 'a'));
git(join(root, 'a'), 'init', '--quiet');
git(join(root, 'a'), 'remote', 'add', 'origin', 'git@github.com:o/a.git');

// gh: pull request #7 of o/r is green and clean at the head in head.txt, and merged once a merge ran; o/a's open pull requests are
// those in the file prs. Each call's arguments are logged on one line, and its input, if any, on the next (only shell builtins and git: PATH holds bin and git's folder).
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const headFile = join(root, 'head.txt');
const prs = join(root, 'prs');
// The files of GitHub's compare of MAIN with a head that contains it and the links of MAIN's tree, as the watcher's --jq filters print
// them; the compare's status comes from origin.
const compared = join(root, 'compared');
const WORKFLOW = '[{"filename":"a.txt","status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"},{"filename":".github/workflows/ci.yml","status":"added","additions":1,"patch":"@@ -0,0 +1 @@\\n+on: push"}]';
writeFileSync(compared, WORKFLOW);
const treeFile = join(root, 'tree');
// The tip of o/a's main as GitHub gives it when a merge is decided.
const baseFile = join(root, 'base');
writeFileSync(baseFile, MAIN);
const NO_LINKS = '{"truncated":false,"links":[]}';
writeFileSync(treeFile, NO_LINKS);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$*" >> '${calls}'
[ -z "$input" ] || echo "input:$input" >> '${calls}'
read -r head < '${headFile}'
case "$*" in
  "pr view 7 -R o/r --json number,"*) [ "$head" = fork ] && echo '{"number":7,"headRefName":"feat/7-x","headRefOid":"fork","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"statusCheckRollup":[{"name":"checks","workflowName":"ci","status":"COMPLETED","conclusion":"FAILURE","startedAt":"2026-12-08T00:00:00Z","detailsUrl":"https://github.com/o/r/actions/runs/21/job/1"},{"name":"checks","workflowName":"ci","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-12-08T01:00:00Z","detailsUrl":"https://github.com/o/r/actions/runs/22/job/2"}],"mergeStateStatus":"CLEAN"}' || echo '{"number":7,"headRefName":"feat/7-x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"statusCheckRollup":[{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS"}],"mergeStateStatus":"CLEAN"}' ;;
  "pr view 7 -R o/r --json state,autoMergeRequest") echo '{"state":"MERGED","autoMergeRequest":null}' ;;
  "api repos/o/r/actions/runs/21 "*) echo o/r ;;
  "api repos/o/r/actions/runs/22 "*) echo fork/r ;;
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${MAIN}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${MAIN}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${prs}' ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  "api repos/o/a/git/ref/heads/main --jq .object.sha") read -r base < '${baseFile}'; echo "$base" ;;
  "api repos/o/a/compare/${MAIN}..."*) git -C '${origin}' merge-base --is-ancestor ${MAIN} "\${2##*...}" && status=ahead || status=diverged
    printf '{"status":"%s","files":' "$status"; while IFS= read -r line || [ -n "$line" ]; do printf '%s' "$line"; done < '${compared}'; echo '}' ;;
  "api repos/o/a/git/trees/${MAIN}?recursive=1 --jq"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${treeFile}' ;;
  "api repos/o/a/git/blobs/b1 --jq .content") printf '%s\\n' 'Li4v' 'Y2k=' ;;
  "pr view 1"[0-9]" -R o/a --json number,"*) echo '{"number":'"$3"',"headRefName":"feat/x","headRefOid":"'"$head"'","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"statusCheckRollup":[{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS"}],"mergeStateStatus":"CLEAN"}' ;;
  "pr view 1"[0-9]" -R o/a --json state,autoMergeRequest") echo '{"state":"MERGED","autoMergeRequest":null}' ;;
  "api repos/o/a/commits/"*) echo 2026-12-08T00:00:00Z ;;
  "api repos/o/a --jq"*) echo '{"type":"User","id":1}' ;;
  "api repos/o/a/pulls/"*"/requested_reviewers --jq"*) echo '{"users":[],"teams":[]}' ;;
  *) ;;
esac
`, { mode: 0o755 });
writeFileSync(headFile, '\n');
process.env.PATH = `${bin}${delimiter}${dirname(execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim())}`;

const runtime = join(root, 'adapter.mjs');
writeFileSync(runtime, `const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'status' ? { job: id, status: 'running', result: null } : { job: id, stopped: true }));
`);
writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'busy', runtime, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() }]));

const { cycle, merge } = await import('../watcher/cedarloom.mts');
// The result of merging #7 at head abc while GitHub reads the head as current, and the gh calls it made.
const run = (current) => {
  writeFileSync(calls, '');
  writeFileSync(headFile, `${current}\n`);
  const result = merge('o/r', 7, 'abc', 'main');
  return { result, gh: readFileSync(calls, 'utf8').split('\n').filter(Boolean) };
};

test('watcher merge: a squash merge pinned to the judged head, never with --admin or --auto', () => {
  const { result, gh } = run('abc');
  assert.equal(result, 'merged abc');
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), ['pr merge 7 -R o/r --squash --match-head-commit abc']);
  assert.deepEqual(gh.filter((c) => /--admin|--auto/.test(c)), []);
});

test('watcher merge: a passing run a fork pull request started at the head does not hide its own failed run', () => {
  writeFileSync(headFile, 'fork\n');
  assert.equal(merge('o/r', 7, 'fork', 'main'), 'not merged: the checks changed');
});

test('watcher merge: a head that moved since the gate judged it is not merged', () => {
  const { result, gh } = run('def');
  assert.equal(result, 'not merged: the head moved to def');
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
});

const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), readyWaits: new Map(), labelers: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), refused: new Set(), machine: { incident: null } });
// The log lines of one cycle on pull request n of o/a, which GitHub reads as conflicting with main.
const conflicting = (n) => {
  const branch = `feat/${n}-x`;
  writeFileSync(prs, JSON.stringify([{ number: n, url: `https://github.com/o/a/pull/${n}`, title: 'x', author: { login: 'me' }, headRefName: branch, headRefOid: tip(branch), baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', reviewDecision: '', statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }], createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' }]));
  writeFileSync(calls, '');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { cycle(memory()); } finally { console.log = log; }
  return lines;
};

test('watcher merge: a conflict follow-up whose clean merge pushes with no worker', () => {
  const head = tip('feat/7-x');
  const lines = conflicting(7);
  const pushed = tip('feat/7-x');
  assert.ok(lines.includes(`o/a#7: conflict follow-up: merged main in code and pushed ${pushed}, no worker`), lines.join('\n'));
  assert.equal(git(origin, 'log', '-1', '--format=%P', pushed), `${head} ${MAIN}`);
  assert.equal(git(origin, 'show', `${pushed}:a.txt`), '2');
  assert.equal(git(origin, 'show', `${pushed}:b.txt`), '2');
  assert.ok(!lines.some((l) => l.includes('follow-up held')), lines.join('\n'));
  // Counted as the conflict follow-up at this head of main, so a conflict GitHub still reports reaches the safety stop.
  const gh = readFileSync(calls, 'utf8');
  assert.ok(gh.includes('pr comment 7 -R o/a --body-file -'), gh);
  assert.match(gh, new RegExp(`CedarLoom conflict follow-up at main ${MAIN}: a merge conflict with main\\. The watcher merged the base in and pushed ${pushed}`));
});

test('watcher merge: a real conflict starts a worker, its conflict follow-up held only by the full worker cap, and pushes nothing', () => {
  const head = tip('feat/8-x');
  const lines = conflicting(8);
  assert.equal(tip('feat/8-x'), head);
  // The merge in code fetched the head before it found the conflict.
  assert.equal(git(join(root, 'a'), 'rev-parse', 'refs/remotes/origin/feat/8-x'), head);
  assert.ok(lines.some((l) => l.startsWith('o/a#8: follow-up held: ') && !l.includes('conflict follow-up runs')), lines.join('\n'));
  assert.ok(!lines.some((l) => l.includes('in code')), lines.join('\n'));
});

test('watcher merge: a capped run continues: the conflict follow-up of #8 takes over the worktree of its capped worker through continue', () => {
  // An adapter that records each call and the brief continue gets; the capped worker's job is gone once continue moved it.
  const recording = join(root, 'continuing.mjs'), log = join(root, 'continuing.log');
  writeFileSync(log, '');
  writeFileSync(recording, `import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, brief: args[0] === 'continue' ? readFileSync(args[args.indexOf('--brief-file') + 1], 'utf8') : null }) + '\\n');
console.log(JSON.stringify(args[0] === 'continue' ? { job: 'next', worktree: '/w/next', branch: 'feat/8-x' } : { job: args[1], status: 'running', result: null }));
`);
  const capped = { job: 'capped', runtime: recording, repo: 'o/a', pr: 8, followUp: true, conflict: true, branch: 'feat/8-x', started: '2026-12-08T10:00:00Z', head: 'e'.repeat(40), outOfTime: true, capped: true, handled: true, outcome: true };
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([capped]));
  // A home that does not exist: the host check cannot read the machine and allows 2, whatever this machine's load; git keeps its config.
  Object.assign(process.env, { HOME: join(root, 'none'), GIT_CONFIG_GLOBAL: join(root, '.gitconfig') });
  let lines;
  try { lines = conflicting(8); } finally {
    process.env.HOME = root;
    delete process.env.GIT_CONFIG_GLOBAL;
  }
  const [call, ...more] = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.deepEqual([call.args.slice(0, 3), call.args[4], more.filter((c) => c.args[0] !== 'status')], [['continue', 'capped', '--brief-file'], '--host', []], lines.join('\n'));
  assert.ok(call.brief.startsWith('# CedarLoom conflict follow-up: o/a#8'));
  assert.ok(call.brief.includes(`## Capped run\n\nYou do not run at \`origin/feat/8-x\``));
  assert.ok(call.brief.includes(`Your start head is ${'e'.repeat(40)}, the earlier run's.`));
  const [old, next] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([old.job, old.continued], ['capped', true]);
  // Its start head stays the capped run's, so a run that continues it in turn rechecks from there too.
  assert.deepEqual([next.job, next.runtime, next.worktree, next.followUp, next.conflict, next.head], ['next', recording, '/w/next', true, true, 'e'.repeat(40)]);
});

test('watcher reviews: a single owner needs-owner pull request gets no comment, and one log line per head', () => {
  // o/a is a user's repository, and its owner o opened #9: nobody but the author to ask for a review.
  const head = 'c'.repeat(40);
  writeFileSync(prs, JSON.stringify([{ number: 9, url: 'https://github.com/o/a/pull/9', title: 'x', author: { login: 'o' }, headRefName: 'feat/9-x', headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [{ name: 'needs-owner' }], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }], createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' }]));
  writeFileSync(calls, '');
  const m = memory();
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { cycle(m); cycle(m); } finally { console.log = log; }
  assert.deepEqual(lines.filter((l) => l.startsWith('o/a#9 reviews: ')), ['o/a#9 reviews: no review requested at ccccccc: nobody but the author to ask']);
  const gh = readFileSync(calls, 'utf8').split('\n');
  assert.deepEqual(gh.filter((c) => /comment|requested_reviewers -f/.test(c)), []);
});

// One watcher cycle with merge on, o/a's open pull requests numbered as in numbers (#10 at feat/10-x, #11 at feat/8-x, #12 to #14 at
// feat/12-x to feat/14-x), each green long enough to merge, GitHub's head the first one's, GitHub's compare and MAIN's links as given; its log lines
// and gh calls.
const gate = (numbers, { files = WORKFLOW, tree = NO_LINKS, base = MAIN } = {}) => {
  const user = join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), before = readFileSync(user, 'utf8');
  const heads = Object.fromEntries([[10, 'feat/10-x'], [11, 'feat/8-x'], [12, 'feat/12-x'], [13, 'feat/13-x'], [14, 'feat/14-x']].map(([n, branch]) => [n, [tip(branch), branch]]));
  writeFileSync(user, JSON.stringify({ ...JSON.parse(before), merge: true }));
  writeFileSync(headFile, `${heads[numbers[0]][0]}\n`);
  writeFileSync(compared, files);
  writeFileSync(treeFile, tree);
  writeFileSync(baseFile, base);
  writeFileSync(prs, JSON.stringify(numbers.map((number) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: 'me' }, headRefName: heads[number][1], headRefOid: heads[number][0], baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }], createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-09T00:00:00Z' }))));
  writeFileSync(calls, '');
  const m = memory();
  for (const number of numbers) m.green.set(`o/a#${number}`, { head: heads[number][0], since: 0 });
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { cycle(m); } finally { console.log = log; writeFileSync(user, before); writeFileSync(compared, WORKFLOW); writeFileSync(treeFile, NO_LINKS); writeFileSync(baseFile, MAIN); writeFileSync(prs, '[]'); }
  return { lines, gh: readFileSync(calls, 'utf8').split('\n') };
};

test('watcher merge: the changed files come from GitHub\'s compare of the base tip with the judged head, not from the clone, so a workflow file the clone does not show still takes needs-owner', () => {
  // feat/10-x changes a.txt alone in the clone's origin; GitHub's compare of that head also adds a workflow file.
  const { lines, gh } = gate([10]);
  assert.ok(lines.includes('o/a#10: not merged, labelled needs-owner: sensitive paths .github/workflows/ci.yml'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
});

test('watcher merge: a file a sensitive link of the default branch leads to, read from GitHub, takes needs-owner, and so does a tree GitHub truncates', () => {
  // MAIN's .github/workflows is a link to ../ci; its blob comes base64 with a line break, as GitHub sends it.
  const files = '[{"filename":"ci/x.yml","status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]';
  const linked = gate([10], { files, tree: '{"truncated":false,"links":[[".github/workflows","b1"]]}' });
  assert.ok(linked.lines.includes('o/a#10: not merged, labelled needs-owner: sensitive paths ci/x.yml'), linked.lines.join('\n'));
  assert.deepEqual(linked.gh.filter((c) => c.startsWith('pr merge')), []);
  const truncated = gate([10], { files, tree: '{"truncated":true,"links":[]}' });
  assert.ok(truncated.lines.includes(`o/a#10: not merged, labelled needs-owner: the tree of ${MAIN.slice(0, 7)} is more than GitHub lists`), truncated.lines.join('\n'));
  assert.deepEqual(truncated.gh.filter((c) => c.startsWith('pr merge')), []);
});

test('watcher merge: after a merge, no other pull request of the repository is judged in the same poll, as its base moved', () => {
  const { lines, gh } = gate([10, 11], { files: '[{"filename":"a.txt","status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]' });
  assert.ok(lines.some((l) => l.startsWith('o/a#10: merged ')), lines.join('\n'));
  assert.ok(lines.includes('o/a#11: wait: green, a merge of this repository ran this poll, judged against its base on the next poll'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith(`api repos/o/a/compare/${MAIN}...${tip('feat/8-x')} `) || c.startsWith('pr merge 11 ')), []);
});

test('watcher merge: a base that moved after the poll read it holds the pull request until the next poll', () => {
  const { lines, gh } = gate([10], { files: '[{"filename":"a.txt","status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]', base: 'f'.repeat(40) });
  assert.ok(lines.includes('o/a#10: not merged: main moved to fffffff since this poll read it, judged on the next poll'), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
});

const A_TXT = '[{"filename":"a.txt","status":"modified","additions":1,"patch":"@@ -1 +1 @@\\n-1\\n+2"}]';

test('watcher merge: a green pull request on a stale base gets the base merged in, and merges once its head contains the base tip', () => {
  const head = tip('feat/12-x');
  const stale = gate([12], { files: A_TXT });
  const pushed = tip('feat/12-x');
  assert.ok(stale.lines.includes(`o/a#12: base moved to ${MAIN.slice(0, 7)}, merged it in, waiting for green`), stale.lines.join('\n'));
  assert.equal(git(origin, 'log', '-1', '--format=%P', pushed), `${head} ${MAIN}`);
  // No worker, no attempt counted.
  assert.deepEqual(stale.gh.filter((c) => /^pr (merge|comment)/.test(c)), []);
  const current = gate([12], { files: A_TXT });
  assert.ok(current.lines.includes(`o/a#12: merged ${pushed}`), current.lines.join('\n'));
});

test('watcher merge: a stale base whose merge-in push a rule refuses takes needs-owner', () => {
  const head = tip('feat/13-x');
  const { lines, gh } = gate([13], { files: A_TXT });
  assert.equal(tip('feat/13-x'), head);
  assert.ok(lines.includes(`o/a#13: not merged, labelled needs-owner: base moved to ${MAIN.slice(0, 7)}, not merged in: origin refused the push: [remote rejected] (pre-receive hook declined)`), lines.join('\n'));
  assert.ok(gh.includes('api -X POST repos/o/a/issues/13/labels -f labels[]=needs-owner'), gh.join('\n'));
  assert.deepEqual(gh.filter((c) => c.startsWith('pr merge')), []);
});

test('watcher merge: a stale base whose fetch fails takes no label, judged again on the next poll', () => {
  const head = tip('feat/14-x');
  writeFileSync(network, 'off\n');
  let lines, gh;
  try { ({ lines, gh } = gate([14], { files: A_TXT })); } finally { writeFileSync(network, 'on\n'); }
  assert.equal(tip('feat/14-x'), head);
  assert.ok(lines.some((l) => l.startsWith('o/a#14: ') && l.includes('Network is unreachable')), lines.join('\n'));
  assert.deepEqual(gh.filter((c) => c.includes('/labels') || c.startsWith('pr merge')), []);
  const next = gate([14], { files: A_TXT });
  assert.ok(next.lines.includes(`o/a#14: base moved to ${MAIN.slice(0, 7)}, merged it in, waiting for green`), next.lines.join('\n'));
});
