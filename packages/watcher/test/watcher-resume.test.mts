import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider, linkGit } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';
import { memory } from './poll-memory.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'watcher-resume-'));
process.env['XDG_STATE_HOME'] = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
mkdirSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom'), { recursive: true });
// One worker at most, which a running worker elsewhere takes, so a follow-up that is due logs that it is held.
writeFileSync(join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, repos: { 'o/a': { path: join(root, 'a') } } }));

const HEAD = 'c'.repeat(40);
const green = [{ name: 'checks', workflowName: 'ci', status: 'COMPLETED', conclusion: 'SUCCESS' }];
const pr = (number: number, over?: object) => ({ number, url: `https://github.com/o/a/pull/${number}`, title: 'x', author: { login: 'me' }, headRefName: `feat/${number}-x`, headRefOid: HEAD, baseRefName: 'main', isDraft: false, isCrossRepository: false, labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: green, updatedAt: '2026-12-09T00:00:00Z', ...over });
// The time so many minutes ago.
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
// gh: the open pull requests are those in the file prs; each call is logged. Pull request 31 got its question 59 minutes ago, then cl:needs-human.
const bin = join(root, 'bin');
mkdirSync(bin);
const calls = join(root, 'gh.log');
const prs = join(root, 'prs');
writeFileSync(join(bin, 'gh'), `#!/bin/sh
input=''
while IFS= read -r line || [ -n "$line" ]; do input="$input $line"; done
echo "$* <<$input>>" >> '${calls}'
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=a) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${'d'.repeat(40)}","statusCheckRollup":{"state":"SUCCESS"}}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/a --state open"*) while IFS= read -r line || [ -n "$line" ]; do printf '%s\\n' "$line"; done < '${prs}' ;;
  "pr list"*|"issue list"*|"label list"*) echo '[]' ;;
  "api repos/o/a/commits/${HEAD} "*) echo 2026-12-08T00:00:00Z ;;
  "api -i repos/o/a/issues/31/comments?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n'; while IFS= read -r line; do printf '%s\\n' "$line"; done < '${join(root, 'comments-31')}' ;;
  "api -i repos/o/a/issues/31/events?"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n%s\\n' '{"event":"labeled","label":"cl:needs-human","at":"${ago(58)}"}' ;;
  "api repos/o/a/collaborators/o/permission") echo '{"permission":"admin"}' ;;
  *) ;;
esac
`, { mode: 0o755 });
// git: the system's, but a fetch does nothing (origin is GitHub).
const GIT = realpathSync(linkGit(bin));
rmSync(join(bin, 'git'));
writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" fetch "*) exit 0 ;; esac\nexec '${GIT}' "$@"\n`, { mode: 0o755 });
process.env['PATH'] = bin;
// A home that does not exist: the host check cannot read the machine and allows 2, whatever this machine's memory and load.
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

const providerScript = installSessionProvider(`import { existsSync, writeFileSync } from 'node:fs';
const [cmd, id] = process.argv.slice(2);
if (cmd === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: true, limit: false, link: false, account: false })); process.exit(0); }
// A worker on pull request 31 that waits for an answer until it is stopped.
const stopped = ${JSON.stringify(join(root, 'asks-stopped'))};
if (cmd === 'stop' && id === 'asks') writeFileSync(stopped, '');
const asks = existsSync(stopped) ? { status: 'stopped', result: null } : { status: 'needs-you', result: null, reason: 'Which port?' };
// A worker on pull request 30 that took a default in place of a question.
const took = { status: 'done', result: { pr: 'https://github.com/o/a/pull/30', question: null, default: 'Port 8080.', reason: null, summary: 'Built it.' } };
console.log(JSON.stringify(cmd === 'status' ? { job: id, ...(id === 'took' ? took : id === 'asks' ? asks : { status: 'running', result: null }) } : { job: id, stopped: true }));
`);
const busy = { job: 'busy', sessionProvider: providerScript, repo: 'o/x', pr: 3, followUp: true, branch: 'feat/3-x', started: new Date().toISOString() };
writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy]));
// The log lines of one cycle on the open pull requests open.
const run = async (open: object[]) => {
  writeFileSync(prs, JSON.stringify(open));
  writeFileSync(calls, '');
  const lines: string[] = [];
  const log = console.log;
  console.log = (line) => lines.push(String(line).replace(/^\S+ \w+ /, ''));
  try { await cycle(memory()); } finally { console.log = log; }
  return { lines, gh: readFileSync(calls, 'utf8') };
};
const { cycle } = await import('../src/poll/cycle.mts');

test('watcher resume: a default taken is posted on the pull request without cl:needs-human at autonomy medium, and as a question with cl:needs-human at none', async () => {
  const user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  const kept = readFileSync(user, 'utf8');
  const end = async (level: string | null) => {
    writeFileSync(user, JSON.stringify({ maxWorkers: 1, repos: { 'o/a': { path: join(root, 'a'), ...(level ? { autonomy: { level } } : {}) } } }));
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([busy, { job: 'took', sessionProvider: providerScript, repo: 'o/a', pr: 30, followUp: true, branch: 'feat/30-x', started: new Date().toISOString() }]));
    return (await run([pr(30)])).gh;
  };
  try {
    const medium = await end('medium');
    assert.match(medium, /pr comment 30 -R o\/a --body-file - << CedarLoom default taken: .*Port 8080\./);
    assert.doesNotMatch(medium, /issues\/30\/labels -f labels\[\]=cl:needs-human/);

    const every = await end(null);
    assert.doesNotMatch(every, /CedarLoom default taken:/);
    assert.match(every, /pr comment 30 -R o\/a --body-file - << CedarLoom follow-up question: .*Port 8080\./);
    assert.match(every, /issues\/30\/labels -f labels\[\]=cl:needs-human/);
  } finally { writeFileSync(user, kept); }
});

test('watcher resume: a worker that waits for an answer ends as stopped once a reply starts the next one', async () => {
  const user = join(process.env['XDG_CONFIG_HOME']!, 'cedarloom', 'cedarloom.json');
  const kept = readFileSync(user, 'utf8');
  const comments = [
    { author: 'me', association: 'OWNER', body: 'CedarLoom follow-up question:\n\n> Which port?\n\n<!-- cedarloom: agent -->', at: ago(59) },
    { author: 'o', association: 'OWNER', body: 'Port 8080.', at: ago(5) },
  ];
  writeFileSync(join(root, 'comments-31'), comments.map((c) => `${JSON.stringify(c)}\n`).join(''));
  mkdirSync(join(root, 'a'));
  const git = initRepo(join(root, 'a'));
  git('remote', 'add', 'origin', 'https://github.com/o/a.git');
  git('update-ref', 'refs/remotes/origin/feat/31-x', 'HEAD');
  try {
    writeFileSync(user, JSON.stringify({ maxWorkers: 3, session: providerScript, repos: { 'o/a': { path: join(root, 'a') } } }));
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'asks', sessionProvider: providerScript, repo: 'o/a', pr: 31, followUp: true, asked: true, branch: 'feat/31-x', started: ago(120), waited: [{ cause: 'owner', from: ago(59) }] }]));
    const open = [pr(31, { labels: [{ name: 'cl:needs-human' }] })];
    const { lines } = await run(open);
    assert.ok(existsSync(join(root, 'asks-stopped')), lines.join('\n'));
    await run(open);
    const ended = readFileSync(join(dir, 'tasks.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.event === 'ended' && e.job === 'asks');
    assert.deepEqual(ended.map((e) => e.outcome), ['stopped']);
  } finally { writeFileSync(user, kept); }
});
