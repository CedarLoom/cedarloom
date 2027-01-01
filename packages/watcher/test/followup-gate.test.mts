import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
const git = initRepo(clone);
git('remote', 'add', 'origin', 'https://github.com/o/a.git');
const HEAD = 'c'.repeat(40);
// The open pull requests, as gh lists them.
const prs = join(root, 'prs.json');
const pr = { number: 1, url: 'https://github.com/o/a/pull/1', title: 'x', author: { login: 'me' }, headRefName: 'feat/1-x', headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'BLOCKED', reviewDecision: '', statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS', workflowName: 'ci' }], createdAt: '2026-12-08T00:00:00Z' };
writeFileSync(prs, JSON.stringify([pr]));

const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${prs}' ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
// git: the system's, but a fetch does nothing and a push only logs its refspec (origin is GitHub).
const GIT = ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git'].find((p) => existsSync(p));
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) exit 0 ;; *" push "*) for last; do :; done; echo "$last" >> '${join(root, 'pushes')}'; exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
process.env['PATH'] = `${bin}:${process.env['PATH']}`;

// A session provider whose start runs a worker named started, which runs until the file done exists, and adds its brief to briefs.
const done = join(root, 'done'), briefs = join(root, 'briefs');
const provider = installSessionProvider(`import { appendFileSync, existsSync, readFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
if (cmd === 'start') appendFileSync(${JSON.stringify(briefs)}, JSON.stringify(readFileSync(process.argv[process.argv.indexOf('--brief-file') + 1], 'utf8')) + '\\n');
console.log(JSON.stringify(cmd === 'capabilities' ? { permissionMode: true, plugins: false, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: false, link: false, account: false } : cmd === 'start' ? { job: 'started', worktree: '/w/started' } : cmd === 'status' ? { job: id, status: existsSync(${JSON.stringify(done)}) ? 'done' : 'running', result: existsSync(${JSON.stringify(done)}) ? { question: null, reason: null } : null } : { job: id, stopped: true }));
`);
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ session: provider, caps: { minutes: false }, models: { build: [{ agent: 'claude', model: 'opus', effort: 'high' }] }, repos: { 'o/a': { path: clone } } }));

const { cycle } = await import('../src/poll/cycle.mts');
const { logAt } = await import('../src/common.mts');
const memory = (): Memory => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });

// One poll over no jobs; its log lines.
const poll = async () => {
  const lines: string[] = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  logAt('info');
  // A home that does not exist: the host check cannot read the machine's load and allows 2.
  process.env['HOME'] = join(root, 'no-home');
  try { await cycle(memory()); } finally { console.log = log; process.env['HOME'] = root; }
  return lines;
};

// One poll over the pull requests #21 and #22, whose merge of main conflicts in a.js and in b.js, and which change files as listed; its
// lines on follow-ups.
const conflicting = async (files: Record<21 | 22, string[]>, labels: { name: string }[] = []) => {
  const commit = (parent: string[], a: string, b: string) => {
    writeFileSync(join(clone, 'a.js'), a);
    writeFileSync(join(clone, 'b.js'), b);
    git('add', 'a.js', 'b.js');
    return String(git('commit-tree', ...parent, '-m', 'x', String(git('write-tree')).trim())).trim();
  };
  const fork = commit([], '1\n', '1\n');
  const heads = { 21: commit(['-p', fork], '2\n', '1\n'), 22: commit(['-p', fork], '1\n', '2\n') };
  git('update-ref', 'refs/remotes/origin/main', commit(['-p', fork], '3\n', '3\n'));
  for (const n of [21, 22] as const) git('update-ref', `refs/remotes/origin/feat/${n}-x`, heads[n]);
  writeFileSync(join(dir, 'jobs.json'), '[]');
  writeFileSync(prs, JSON.stringify(([21, 22] as const).map((n) => ({ ...pr, labels, number: n, url: `https://github.com/o/a/pull/${n}`, headRefName: `feat/${n}-x`, headRefOid: heads[n], mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY', files: files[n].map((path) => ({ path })), changedFiles: files[n].length }))));
  try { return (await poll()).flatMap((l) => /^o\/a#2[12]: (?:follow-up held: .*|conflict follow-up started)/.exec(l)?.[0] ?? []).sort(); } finally { writeFileSync(prs, JSON.stringify([pr])); }
};

test('conflict follow-ups: two pull requests that share a changed file both get theirs in one round', async () => {
  assert.deepEqual(await conflicting({ 21: ['a.js', 'c.js'], 22: ['b.js', 'c.js'] }), ['o/a#21: conflict follow-up started', 'o/a#22: conflict follow-up started']);
});

test('conflict follow-up: the config facts list the reviewers only for a critical pull request', async () => {
  const user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  const former = readFileSync(user, 'utf8');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(former), flow: { triggers: { 'pull-requests': { flow: 'builtin/implement-review' } } } }));
  const started = async (labels: { name: string }[]) => {
    writeFileSync(briefs, '');
    await conflicting({ 21: ['a.js'], 22: ['b.js'] }, labels);
    return String(JSON.parse(readFileSync(briefs, 'utf8').split('\n')[0]!));
  };
  try {
    const high = await started([]), critical = await started([{ name: 'cl:risk:critical' }]);
    assert.match(high, /model roles[\s\S]*\n- trustedAuthors: [\s\S]* --risk high /);
    assert.doesNotMatch(high, /\n- Reviewer |End of the text of the skill/);
    assert.match(critical, /\n- Reviewer [\s\S]*End of the text of the skill/);
  } finally {
    writeFileSync(user, former);
  }
});

test('followUp.conflictFix: a conflict only in generated files is solved by the command on this machine, without an agent or a dev container', async () => {
  const commit = (parent: string[], a: string, lock: string) => {
    writeFileSync(join(clone, 'a.js'), a);
    writeFileSync(join(clone, 'pnpm-lock.yaml'), lock);
    git('add', 'a.js', 'pnpm-lock.yaml');
    return String(git('commit-tree', ...parent, '-m', 'x', String(git('write-tree')).trim())).trim();
  };
  const fork = commit([], '1\n', 'fork\n');
  const head = commit(['-p', fork], '2\n', 'head\n'), base = commit(['-p', fork], '1\n', 'base\n');
  git('update-ref', 'refs/remotes/origin/main', base);
  git('update-ref', 'refs/remotes/origin/feat/23-x', head);
  // The command sees the merged sources and the base's lockfile.
  writeFileSync(join(bin, 'make-lock'), '#!/bin/sh\necho "$(cat pnpm-lock.yaml) and $(cat a.js)" > pnpm-lock.yaml\n', { mode: 0o755 });
  const user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  const former = readFileSync(user, 'utf8');
  writeFileSync(user, JSON.stringify({ ...JSON.parse(former), flow: { points: { followUp: { conflictFix: [{ run: ['make-lock'] }] } } } }));
  writeFileSync(join(dir, 'jobs.json'), '[]');
  writeFileSync(prs, JSON.stringify([{ ...pr, number: 23, url: 'https://github.com/o/a/pull/23', headRefName: 'feat/23-x', headRefOid: head, mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }]));
  try {
    const lines = await poll();
    const jobs = JSON.parse(readFileSync(join(dir, 'jobs.json'), 'utf8'));
    assert.equal(jobs.length, 1, lines.join('\n'));
    const [job] = jobs;
    assert.ok(lines.includes(`o/a#23: conflict follow-up: regenerate job ${job.job} started for pnpm-lock.yaml, no worker`), lines.join('\n'));
    const folder = join(root, 'state', 'cedarloom', 'session', 'plain', job.job);
    const { pid } = JSON.parse(readFileSync(join(folder, 'job.json'), 'utf8'));
    const alive = () => (spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim()[0] ?? 'Z') !== 'Z';
    for (const end = Date.now() + 60_000; alive() && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
    const log = readFileSync(join(folder, 'regenerate.log'), 'utf8');
    assert.equal(readFileSync(join(root, 'pushes'), 'utf8'), 'HEAD:refs/heads/feat/23-x\n', log);
    const merged = String(spawnSync(GIT!, ['-C', job.worktree, 'log', '-1', '--format=%P %s'], { encoding: 'utf8' }).stdout).trim();
    assert.equal(merged, `${head} ${base} Merge branch 'main' into feat/23-x`);
    assert.equal(readFileSync(join(job.worktree, 'pnpm-lock.yaml'), 'utf8'), 'base and 2\n');
    writeFileSync(prs, '[]');
    const next = await poll();
    assert.ok(next.some((l) => l.startsWith('o/a#23: conflict follow-up: make-lock regenerated pnpm-lock.yaml, pushed ')), next.join('\n'));
  } finally {
    writeFileSync(user, former);
    writeFileSync(prs, JSON.stringify([pr]));
  }
});

test('conflict follow-up: only the brief of a critical pull request that reviews holds the workflow skill', async () => {
  const { brief } = await import('../src/starts/brief.mts');
  const common = { repo: 'o/a', pr: { ...pr, labels: [] }, reasons: ['a merge conflict with main'], failed: [], texts: [], facts: '', risk: 'high', labels: { needsHuman: 'cl:needs-human' }, reviewBots: [], reviewAfter: null, merge: { commit: 'd'.repeat(40), conflicts: [] } };
  const of = (noReviews: boolean) => brief({ ...common, noReviews } as unknown as Parameters<typeof brief>[0]);
  assert.ok(of(true).includes(' --risk high --changed origin/main -- <check command>`') && of(true).includes('run it again with `--risk critical`'), of(true));
  assert.doesNotMatch(of(true), /End of the text of the skill|Classify your fix|cedarloom:recheck/);
  // Only a critical one gets the skill's text; any other follows the critical flow where the gate raises its fix.
  assert.doesNotMatch(of(false), /End of the text of the skill|Classify your fix/);
  assert.match(of(false), /--risk high --changed origin\/main[^\n]*follow the critical flow of `[^`]*skills\/workflow\/SKILL\.md`[\s\S]*cedarloom:recheck[^\n]*config\.mts' --notes --agent/);
  assert.doesNotMatch(of(true), /follow the critical flow|--notes/);
  const critical = brief({ ...common, risk: 'critical', noReviews: false } as unknown as Parameters<typeof brief>[0]);
  assert.match(critical, /End of the text of the skill[\s\S]*Classify your fix[\s\S]*cedarloom:recheck/);
  assert.doesNotMatch(critical, /--changed origin\/main|follow the critical flow/);
  // Every worker's rules follow the steps, without the branch check of their own.
  for (const text of [of(true), of(false), critical]) {
    assert.match(text, /\nEvery worker's rules, over which a line above wins:\n\n## Rules\n[\s\S]*## Merge conflicts/);
    assert.equal(text.split('Stop only processes you started').length, 2);
    assert.doesNotMatch(text, /\{branch-check\.mts\}|\{devcontainer\.mts\}/);
  }
});
