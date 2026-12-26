import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import type { Memory } from '../src/common.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'followup-gate-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: root, XDG_DATA_HOME: join(root, 'data') });

const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');
// The head the first follow-up started on, and the head its push left.
const PREV = 'b'.repeat(40), HEAD = 'c'.repeat(40);
// The push from PREV to HEAD adds lines 6 to 8 of a.js, before old line 6 (new side 6, 7, 8; old side 6).
const pushed = [{ path: 'a.js', previousPath: null, status: 'modified', additions: 3, patch: '@@ -5,2 +5,5 @@\n x\n+a\n+b\n+c\n y' }];
// Four review bot threads at HEAD: a.js line 11, 3 lines from the push's new side, and line 12, 4 lines from it; b.js line 1 on the
// base's side of the diff (left); c.js, which the push did not touch.
const thread = (id: number, path: string, line: number, left?: boolean) => ({ id, comment: id, path, line, ...(left ? { left } : {}), outdated: false, author: 'review-bot[bot]', bot: true, url: `https://github.com/o/a/pull/1#discussion_r${id}`, body: 'A finding.' });
const threads = [thread(11, 'a.js', 11), thread(12, 'a.js', 12), thread(13, 'b.js', 1, true), thread(14, 'c.js', 1)];
// The first follow-up's count comment, by the watcher's login, which the file comments holds where a follow-up ran.
const count = { author: 'me', association: 'OWNER', body: `CedarLoom follow-up 1 of 6 at ${PREV}: 4 unresolved review thread(s) at ${PREV}. A worker is on it.\n\n<!-- cedarloom: agent -->`, at: '2026-12-09T00:01:00Z' };
const comments = join(root, 'comments');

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
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  *reviewThreads*) printf '%s\\n' '${threads.map((t) => JSON.stringify(t)).join("' '")}' ;;
  "api repos/o/a/commits/${HEAD} "*) echo 2026-12-09T00:00:00Z ;;
  "api -i repos/o/a/issues/1/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; while IFS= read -r line; do printf '%s\\n' "$line"; done < '${comments}' ;;
  "api repos/o/a/compare/${PREV}...${HEAD}?per_page=1 --jq .status") echo ahead ;;
  "api repos/o/a/compare/${PREV}...${HEAD} --jq"*) printf '%s\\n' '${JSON.stringify(pushed)}' ;;
  *) ;;
esac
`, { mode: 0o755 });
// git: the system's, but a fetch does nothing (origin is GitHub).
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;

// A session provider whose start runs a worker named started, which runs until the file done exists.
const done = join(root, 'done');
const provider = installSessionProvider(`import { existsSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
console.log(JSON.stringify(cmd === 'capabilities' ? { permissionMode: true, plugins: false, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: false, link: false, account: false } : cmd === 'start' ? { job: 'started', worktree: '/w/started' } : cmd === 'status' ? { job: id, status: existsSync(${JSON.stringify(done)}) ? 'done' : 'running', result: existsSync(${JSON.stringify(done)}) ? { question: null, reason: null } : null } : { job: id, stopped: true }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: provider, merge: false, caps: { minutes: false }, reviewBots: { logins: ['review-bot[bot]'] }, models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, watch: { repos: { 'o/a': { path: clone } } } }));

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const memory = (): Memory => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });

// One poll over no jobs; its log lines.
const poll = () => {
  writeFileSync(calls, '');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  // A home that does not exist: the host check cannot read the machine's load and allows 2.
  process.env['HOME'] = join(root, 'no-home');
  try { cycle(memory()); } finally { console.log = log; process.env['HOME'] = root; }
  return lines;
};
const shadow = (lines: string[]) => lines.filter((l) => l.includes('round gate shadow'));

test('round gate shadow: a second follow-up for review bot threads logs would-start for a thread on the last push and would-skip for one away from it, starts as before, and its ended event carries the counts', () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  writeFileSync(comments, `${JSON.stringify(count)}\n`);
  const lines = poll();
  const at = (r: number) => `https://github.com/o/a/pull/1#discussion_r${r}`;
  assert.deepEqual(shadow(lines), [`o/a#1: round gate shadow, follow-up 2: would-start ${at(11)}`, `o/a#1: round gate shadow, follow-up 2: would-skip ${at(12)}`, `o/a#1: round gate shadow, follow-up 2: would-start ${at(13)}`, `o/a#1: round gate shadow, follow-up 2: would-skip ${at(14)}`], lines.join('\n'));
  assert.ok(lines.includes(`o/a#1: follow-up 2 started: 4 unresolved review thread(s) at ${HEAD}`), lines.join('\n'));
  const [job] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([job.job, job.pr, job.followUp, job.roundGate], ['started', 1, true, { wouldStart: 2, wouldSkip: 2 }]);

  // Its worker ends: the ended event in tasks.jsonl carries the counts.
  writeFileSync(done, '');
  try { poll(); } finally { rmSync(done); }
  const ended = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.event === 'ended' && e.job === 'started');
  assert.deepEqual(ended.map((e) => e.roundGate), [{ wouldStart: 2, wouldSkip: 2 }]);
});

test('round gate shadow: a first follow-up for review bot threads logs and records none, also after a review fix pushed', () => {
  writeFileSync(join(dir, 'jobs.json'), '[]');
  // A review fix counts toward fixRounds, not toward the follow-ups.
  const fix = { ...count, body: `CedarLoom review fix 1 of 2 at ${PREV}: the review's findings. A worker is on it.\n\n<!-- cedarloom: agent -->` };
  writeFileSync(comments, `${JSON.stringify(fix)}\n`);
  const lines = poll();
  assert.deepEqual(shadow(lines), [], lines.join('\n'));
  assert.ok(lines.includes(`o/a#1: follow-up 1 started: 4 unresolved review thread(s) at ${HEAD}`), lines.join('\n'));
  const [job] = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
  assert.deepEqual([job.job, job.roundGate], ['started', undefined]);
});
