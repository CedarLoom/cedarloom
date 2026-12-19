import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from './ext-provider.mjs';
import { initRepo } from './git-repo.mjs';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'followup-gate-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });

const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');
// The head the first follow-up started on, and the head its push left.
const PREV = 'b'.repeat(40), HEAD = 'c'.repeat(40);
// Two review bot threads at HEAD: one on a.js line 10, which the push changed, and one on b.js, which it did not touch.
const thread = (id, path, line) => ({ id, comment: id, path, line, outdated: false, author: 'review-bot[bot]', bot: true, url: `https://github.com/o/a/pull/1#discussion_r${id}`, body: 'A finding.' });
const threads = [thread(11, 'a.js', 10), thread(12, 'b.js', 1)];
// The push from PREV to HEAD replaces line 10 of a.js.
const pushed = [{ path: 'a.js', previousPath: null, status: 'modified', additions: 1, patch: '@@ -9,3 +9,3 @@\n x\n-y\n+z\n w' }];
// The first follow-up's count comment, by the watcher's login.
const count = { author: 'me', association: 'OWNER', body: `CedarLoom follow-up 1 of 6 at ${PREV}: 2 unresolved review thread(s) at ${PREV}. A worker is on it.\n\n<!-- cedarloom: agent -->`, at: '2026-12-09T00:01:00Z' };

// gh: o/a has the green pull request #1 that GitHub blocks for the two review bot threads, with the count comment above; each call is
// logged on one line.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) echo '[{"number":1,"url":"https://github.com/o/a/pull/1","title":"x","author":{"login":"me"},"headRefName":"feat/1-x","headRefOid":"${HEAD}","baseRefName":"main","isDraft":false,"isCrossRepository":false,"labels":[],"mergeable":"MERGEABLE","mergeStateStatus":"BLOCKED","reviewDecision":"","statusCheckRollup":[{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS","workflowName":"ci"}],"createdAt":"2026-12-08T00:00:00Z"}]' ;;
  "pr list"*|"issue list"*) echo '[]' ;;
  *reviewThreads*) printf '%s\\n' '${threads.map((t) => JSON.stringify(t)).join("' '")}' ;;
  "api repos/o/a/commits/${HEAD} "*) echo 2026-12-09T00:00:00Z ;;
  "api -i repos/o/a/issues/1/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; printf '%s\\n' '${JSON.stringify(count)}' ;;
  "api repos/o/a/compare/${PREV}...${HEAD}?per_page=1 --jq .status") echo ahead ;;
  "api repos/o/a/compare/${PREV}...${HEAD} --jq"*) printf '%s\\n' '${JSON.stringify(pushed)}' ;;
  *) ;;
esac
`, { mode: 0o755 });
// git: the system's, but a fetch does nothing (origin is GitHub).
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;

// A session provider whose start runs a worker, which stays running.
const provider = installSessionProvider(`const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'capabilities' ? { permissionMode: true, plugins: false, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: false, link: false, account: false } : cmd === 'start' ? { job: 'second', worktree: '/w/second' } : cmd === 'status' ? { job: id, status: 'running', result: null } : { job: id, stopped: true }));
`);
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: provider, merge: false, caps: { minutes: false }, reviewBots: { logins: ['review-bot[bot]'] }, models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, watch: { repos: { 'o/a': { path: clone } } } }));

const { cycle } = await import('../watcher/cedarloom.mts');
const { logAt } = await import('../watcher/common.mts');
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });

test('round gate shadow: a second follow-up for review bot threads logs would-start for a thread on the last push and would-skip for one away from it, and starts as before', () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  writeFileSync(calls, '');
  const lines = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  // A home that does not exist: the host check cannot read the machine's load and allows 2.
  process.env.HOME = join(root, 'no-home');
  try { cycle(memory()); } finally { console.log = log; process.env.HOME = root; }
  assert.ok(lines.includes('o/a#1: round gate shadow, follow-up 2: would-start https://github.com/o/a/pull/1#discussion_r11'), lines.join('\n'));
  assert.ok(lines.includes('o/a#1: round gate shadow, follow-up 2: would-skip https://github.com/o/a/pull/1#discussion_r12'), lines.join('\n'));
  assert.ok(lines.includes(`o/a#1: follow-up 2 started: 2 unresolved review thread(s) at ${HEAD}`), lines.join('\n'));
  const [job] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([job.job, job.pr, job.followUp, job.roundGate], ['second', 1, true, { wouldStart: 1, wouldSkip: 1 }]);
});
