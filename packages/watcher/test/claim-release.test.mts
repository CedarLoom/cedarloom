import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { initRepo } from '../../shared/test/git-repo.mts';

// One state folder per test file: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'claim-release-'));
process.env.XDG_STATE_HOME = join(root, 'state');
const dir = join(root, 'state', 'cedarloom', 'watcher');
mkdirSync(dir, { recursive: true });
Object.assign(process.env, { HOME: join(root, 'no-home'), XDG_DATA_HOME: join(root, 'data') });

// o/a has cl:session on #5 (labelled long ago, no heartbeat), #6 (labelled long ago, a heartbeat of its owner just now), #7 (a worker
// of jobs.json holds it) and #8 (a heartbeat comment of an outsider just now). gh logs each call to gh.log.
const clone = join(root, 'a');
mkdirSync(clone);
initRepo(clone)('remote', 'add', 'origin', 'https://github.com/o/a.git');
const provider = installSessionProvider(`const args = process.argv.slice(2);
if (args[0] === 'capabilities') { console.log(JSON.stringify({ permissionMode: true, plugins: true, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: true, account: false, worktree: true })); process.exit(0); }
console.log(JSON.stringify(args[0] === 'status' ? { job: args[1], status: 'running', result: null } : { job: args[1], stopped: true }));
`);
const bin = join(root, 'bin');
mkdirSync(bin);
const head = '{"target":{"oid":"' + 'd'.repeat(40) + '","statusCheckRollup":{"state":"SUCCESS"},"history":{"nodes":[{"oid":"' + 'd'.repeat(40) + '","author":{"email":"me@example.com"}}]}}}';
const calls = join(root, 'gh.log');
const listed = [5, 6, 7, 8].map((n) => `{"number":${n},"title":"Issue ${n}","labels":[{"name":"cl:session"}],"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-12-01T00:00:00Z","body":"b"}`).join(',');
const claim = (association) => `{"author":"me","association":"${association}","editors":[],"body":"CedarLoom claim by \`alice\` at x.\\n\\n<!-- cedarloom: agent -->","at":"'"$now"'","url":""}`;
writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${calls}'
now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
case "$*" in
  "api user --jq .login") echo me ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":${head}}}}' ;;
  *"files(first: 100)"*) echo '{"data":{"repository":{}}}' ;;
  *defaultBranchRef*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main",${head.slice(1, -1)}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "issue list -R o/a --label cl:session "*) echo '[${listed}]' ;;
  *collaborators/me/permission*) echo '{"permission":"admin"}' ;;
  *issues/[5678]/events*) printf 'HTTP/2 200\\n\\n1\\n%s\\n' '{"event":"labeled","label":"cl:session","actor":"me","at":"2026-12-01T00:00:00Z"}' ;;
  *issues/6/comments*) echo '${claim('OWNER')}' ;;
  *issues/8/comments*) echo '${claim('NONE')}' ;;
  *--slurp*) echo '[[]]' ;;
  *matching-refs*) echo '[]' ;;
  *"/comments --jq"* | *"/comments --paginate"* | */dependencies/*) ;;
  "pr list"*) echo '[]' ;;
  "issue list"*) echo '[]' ;;
  *) ;;
esac
`, { mode: 0o755 });
process.env.PATH = `${bin}:${process.env.PATH}`;
mkdirSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom'), { recursive: true });
writeFileSync(join(process.env.XDG_CONFIG_HOME, 'cedarloom', 'cedarloom.json'), JSON.stringify({ maxWorkers: 1, session: provider, sandbox: 'none', watch: { repos: { 'o/a': { path: clone } } }, flow: { triggers: { implement: { enabled: false }, shape: { enabled: false } } } }));

const { cycle } = await import('../src/poll/cycle.mts');
const memory = () => ({ scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } });

test('stale issue claim: a poll removes cl:session, with a comment, from a claim no worker or heartbeat holds, and keeps the others', () => {
  const started = new Date(Date.now() - 600_000).toISOString();
  writeFileSync(join(dir, 'jobs.json'), JSON.stringify([{ job: 'job-7', sessionProvider: provider, repo: 'o/a', branch: 'fix/7-x', issue: 7, started, flow: { run: 'r7', step: 'build', occurrence: 1, kind: 'build' } }]));
  writeFileSync(calls, '');
  const log = console.log;
  console.log = () => {};
  try { cycle(memory()); } finally { console.log = log; }
  const gh = readFileSync(calls, 'utf8').split('\n');
  const removed = gh.filter((l) => l.startsWith('api -X DELETE repos/o/a/issues/') && l.endsWith('/labels/cl%3Asession'));
  assert.deepEqual(removed, ['api -X DELETE repos/o/a/issues/5/labels/cl%3Asession']);
  assert.deepEqual(gh.filter((l) => l.startsWith('issue comment')), ['issue comment 5 -R o/a --body-file -']);
});
