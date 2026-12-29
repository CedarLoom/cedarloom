import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { installSessionProvider } from '../../shared/test/ext-provider.mts';
import { clonedRepo, gitAt } from '../../shared/test/git-repo.mts';
import { UNEDITED } from './unedited.mts';

const WATCHER = fileURLToPath(new URL('../src/poll/cycle.mts', import.meta.url));
const PLAN = fileURLToPath(new URL('../src/plan.mts', import.meta.url));
const TRIAGE = fileURLToPath(new URL('../src/triage-open.mts', import.meta.url));
const ENDS = fileURLToPath(new URL('../src/ends.mts', import.meta.url));
const CLIENT = 'Iv23liWATCHER1';
const LOW_BODY = [
  'Implemented feature.',
  '',
  '## Merge risk',
  '- Alignment: low - matches spec.',
  '- Impact: low - local change.',
  '- Verification: low - tests pass.',
  '- Door: two-way - easy revert.',
  '- Error detection: low - CI fails fast.',
].join('\n');

test('app bot counts as the owner: cycle resolves the App bot from GET /app, merges and grades its PR, queries --app past 200 PRs, closes done App issues, refuses App plan acceptance, rejects other bots and fails closed on GET /app error', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'watcher-app-bot-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  // Local TLS fake GitHub API for GET /api/v3/app.
  const tls = join(root, 'tls');
  mkdirSync(tls);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', join(tls, 'key.pem'), '-out', join(tls, 'cert.pem'), '-days', '1', '-nodes', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore', timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });
  let apiMode = 'ok';
  let failAfterFirst = false;
  let served = 0;
  const server = createHttpsServer({ key: readFileSync(join(tls, 'key.pem')), cert: readFileSync(join(tls, 'cert.pem')) }, (req, res) => {
    if (req.method === 'GET' && req.url === '/api/v3/app') {
      served++;
      if (apiMode === 'ok' && (!failAfterFirst || served === 1)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 7, slug: 'cedar-app', client_id: CLIENT }));
        return;
      }
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Internal Server Error' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const host = `127.0.0.1:${address.port}`;

  // User config with GitHub App source outside worker-writable folders.
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const secrets = join(root, 'secrets');
  mkdirSync(secrets, { mode: 0o700 });
  const keyFile = join(secrets, 'app.pem');
  writeFileSync(keyFile, privateKey, { mode: 0o600 });

  const state = join(root, 'state');
  const configHome = join(root, 'config');
  const dataHome = join(root, 'data');
  const home = join(root, 'home');
  const origin = join(root, 'o', 'r.git');
  const clone = clonedRepo(root);
  const watcherDir = join(state, 'cedarloom', 'watcher');
  for (const d of [watcherDir, join(configHome, 'cedarloom'), dataHome, home, origin]) mkdirSync(d, { recursive: true });
  const ssh = join(root, 'ssh');
  writeFileSync(ssh, `#!/bin/sh\nfor last; do :; done\ncd '${root}' && eval "exec git \${last#git-}"\n`, { mode: 0o755 });
  writeFileSync(join(home, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.com\n[core]\n\tsshCommand = ${ssh}\n[ssh]\n\tvariant = simple\n`);
  const g = gitAt(clone);
  const TIP = g('rev-parse', 'HEAD').toString().trim();
  g('checkout', '-qb', 'feat/10');
  writeFileSync(join(clone, 'a.txt'), 'change\n');
  g('add', 'a.txt');
  g('commit', '-qm', 'feat');
  const HEAD = g('rev-parse', 'HEAD').toString().trim();
  gitAt(origin)('init', '-q', '--bare');
  g('push', '-q', origin, 'main', 'feat/10', 'feat/10:refs/heads/feat/12', 'feat/10:refs/heads/feat/14');
  g('remote', 'set-url', 'origin', 'gh-test:o/r.git');
  g('checkout', '-q', 'main');
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({
    autonomy: { actions: { merge: { upTo: 'critical' } } },
    workers: { tokens: { github: { app: { client: CLIENT, key: { file: keyFile } } } } },
    watch: { repos: { 'o/r': { path: clone, workMode: 'build' } } },
  }));

  // Fake session provider of the handled jobs below, which no poll asks.
  const provider = installSessionProvider('console.log("{}");\n', { env: { ...process.env, XDG_STATE_HOME: state } });

  // Fake gh CLI logging calls and serving PRs, issues, merge, and plan events.
  const bin = join(root, 'bin');
  mkdirSync(bin);
  const ghLog = join(root, 'gh.log');
  const prsFile = join(root, 'prs.json');
  const prObj = (n: number, login: string, head = HEAD) => ({
    number: n, url: `https://github.com/o/r/pull/${n}`, title: `PR ${n}`, author: { login },
    headRefName: `feat/${n}`, headRefOid: head, baseRefName: 'main', isDraft: false, isCrossRepository: false,
    labels: [], mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '',
    statusCheckRollup: [{ name: 'checks', status: 'COMPLETED', conclusion: 'SUCCESS' }],
    createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
  });

  const PLAN_BODY = [
    '- [x] 1. Task title',
    '<!-- cl-plan-item {"n":1,"at":"2026-12-01T09:00:00Z","key":"k1","title":"Task title","why":"w","impact":"i","evidence":"e","removal":false,"body":"Task body"} -->',
  ].join('\n');
  const PLAN_LIST = JSON.stringify([{ number: 40, title: 'Plan: maintain', state: 'OPEN', body: PLAN_BODY, url: 'https://github.com/o/r/issues/40', labels: [{ name: 'cl:from-maintain' }, { name: 'cl:plan-accepted' }], createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-01T10:00:00Z', closedAt: null }]);
  const PLAN_VIEW = JSON.stringify({ state: 'OPEN', stateReason: null, title: 'Plan: maintain', body: PLAN_BODY, labels: [{ name: 'cl:from-maintain' }, { name: 'cl:plan-accepted' }], milestone: null, createdAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-01T10:00:00Z' });
  writeFileSync(join(root, 'plan-list.json'), PLAN_LIST);
  writeFileSync(join(root, 'plan-view.json'), PLAN_VIEW);
  const labelledBy = (actor: string) => writeFileSync(join(root, 'plan-event.json'), JSON.stringify({ event: 'labeled', label: 'cl:plan-accepted', actor, at: '2026-12-01T10:00:00Z' }));
  labelledBy('cedar-app[bot]');
  writeFileSync(join(root, 'plan-edits.json'), UNEDITED);

  writeFileSync(join(bin, 'gh'), `#!/bin/sh
cat > /dev/null
echo "$*" >> '${ghLog}'
case "$*" in
  *n=40*userContentEdits*|*userContentEdits*n=40*) cat '${join(root, 'plan-edits.json')}' ;;
  *userContentEdits*) echo '${UNEDITED}' ;;
  "api user --jq .login") echo me ;;
  "label list"*) echo '[]' ;;
  *"r0: repository"*) echo '{"data":{"r0":{"defaultBranchRef":{"target":{"oid":"${TIP}","statusCheckRollup":{"state":"SUCCESS"}}}}}}' ;;
  *defaultBranchRef*name=r*) echo '{"data":{"repository":{"defaultBranchRef":{"name":"main","target":{"oid":"${TIP}","statusCheckRollup":{"state":"SUCCESS"}},"history":{"nodes":[]}},"f0":null,"f1":null,"f2":null,"f3":null}}}' ;;
  "pr list -R o/r --state open --limit 200 --json "*) cat '${prsFile}' ;;
  "pr list -R o/r --state open --author @me"*) echo '[]' ;;
  "pr list -R o/r --state open --app cedar-app"*) echo '[{"number":10,"headRefName":"feat/10","headRefOid":"${HEAD}","isCrossRepository":false,"labels":[],"createdAt":"2026-12-01T00:00:00Z","closedAt":null}]' ;;
  "pr view 10 -R o/r --json closingIssuesReferences"*) echo '[]' ;;
  "pr view 10 -R o/r --json number,"*) printf '%s\\n' '${JSON.stringify({ ...prObj(10, 'app/cedar-app'), state: 'OPEN', body: LOW_BODY, autoMergeRequest: null, closedAt: null, mergedAt: null, mergeCommit: null })}' ;;
  "pr view 11 -R o/r --json number,"*) printf '%s\\n' '${JSON.stringify({ ...prObj(11, 'app/other-app'), state: 'OPEN', body: LOW_BODY, autoMergeRequest: null, closedAt: null, mergedAt: null, mergeCommit: null })}' ;;
  "pr view 13 -R o/r --json number,"*) printf '%s\\n' '${JSON.stringify({ ...prObj(13, 'me'), state: 'OPEN', body: 'Mine.', autoMergeRequest: null, closedAt: null, mergedAt: null, mergeCommit: null })}' ;;
  "pr view 12 -R o/r --json number,"*) printf '%s\\n' '${JSON.stringify({ ...prObj(12, 'app/cedar-app'), state: 'OPEN', body: LOW_BODY, autoMergeRequest: null, closedAt: null, mergedAt: null, mergeCommit: null })}' ;;
  "pr view 14 -R o/r --json number,"*) printf '%s\\n' '${JSON.stringify({ ...prObj(14, 'app/cedar-app'), state: 'OPEN', body: LOW_BODY, autoMergeRequest: null, closedAt: null, mergedAt: null, mergeCommit: null })}' ;;
  "api repos/o/r/commits/${HEAD} --jq .commit.committer.date") echo 2026-12-01T00:00:00Z ;;
  "api -i repos/o/r/issues/10/comments"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api -i repos/o/r/issues/10/events"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api -i repos/o/r/issues/13/comments"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api -i repos/o/r/issues/13/events"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api -i repos/o/r/issues/12/comments"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api -i repos/o/r/issues/14/comments"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api -i repos/o/r/issues/12/events"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api -i repos/o/r/issues/14/events"*) printf 'HTTP/2.0 200 OK\\n\\n1\\n' ;;
  "api repos/o/r/git/ref/heads/main"*) echo '${TIP}' ;;
  "api repos/o/r/pulls/10 --jq .head.sha"*) printf '${HEAD}\\n${'e'.repeat(40)}\\n' ;;
  "api repos/o/r/pulls/12 --jq .head.sha"*) printf '${HEAD}\\n${'e'.repeat(40)}\\n' ;;
  "api repos/o/r/pulls/14 --jq .head.sha"*) printf '${HEAD}\\n${'e'.repeat(40)}\\n' ;;
  "api repos/o/r/commits/${'e'.repeat(40)} --jq .parents"*) printf '${TIP}\\n${HEAD}\\n' ;;
  "api repos/o/r/compare/${TIP}...${'e'.repeat(40)}"*) echo '[{"path":"src/a.mts","previousPath":null,"status":"modified","additions":1,"patch":"+export const x = 1;"}]' ;;
  "api repos/o/r/git/trees/${TIP}?recursive=1"*) echo '{"truncated":false,"links":[]}' ;;
  "api repos/o/r/compare/${TIP}...main"*) echo identical ;;
  "api repos/o/r/compare/${TIP}...${HEAD}"*) echo ahead ;;
  *isMergeQueueEnabled*) printf 'false\\nfalse\\nnull\\n' ;;
  *statusCheckRollup*contexts*) echo '{"name":"checks","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-12-01T00:00:00Z","completedAt":"2026-12-01T00:01:00Z","detailsUrl":"","checkSuite":null}' ;;
  "api repos/o/r/issues/30 --jq "*) echo '{"author":"cedar-app[bot]","association":"NONE","body":"Goal","at":"2026-12-01T00:00:00Z","url":"https://github.com/o/r/issues/30"}' ;;
  "issue list -R o/r --label cl:plan-accepted"*) cat '${join(root, 'plan-list.json')}' ;;
  "issue view 40 -R o/r --json "*) cat '${join(root, 'plan-view.json')}' ;;
  "api repos/o/r/issues/40/events --paginate --jq "*) cat '${join(root, 'plan-event.json')}' ;;
  "api repos/o/r/issues/40 --jq "*) echo '{"author":"me","association":"OWNER","body":"","at":"2026-12-01T09:00:00Z","url":"","number":40,"title":"Plan: maintain","state":"OPEN","labels":[],"repo":"o/r","pullRequest":false}' ;;
  "issue list -R o/r --state open"*) cat '${join(root, 'open-issues.json')}' ;;
  "issue create -R o/r "*) echo https://${host}/o/r/issues/41 ;;
  "api repos/o/r/collaborators/"*) echo read ;;
  "pr merge "*) echo merged ;;
  *closedByPullRequestsReferences*) echo '{"data":{"repository":{"issue":{"state":"OPEN","labels":{"nodes":[]},"closedByPullRequestsReferences":{"nodes":[]}}}}}' ;;
  *) echo '[]' ;;
esac
`, { mode: 0o755 });

  writeFileSync(join(root, 'open-issues.json'), '[]');

  const env = {
    ...process.env,
    HOME: home,
    XDG_STATE_HOME: state,
    XDG_CONFIG_HOME: configHome,
    XDG_DATA_HOME: dataHome,
    GH_HOST: host,
    NODE_EXTRA_CA_CERTS: join(tls, 'cert.pem'),
    PATH: `${bin}:${process.env['PATH']}`,
  };

  const runNode = (args: string[]) => new Promise<{ status: number | null; stdout: string; stderr: string; gh: string[] }>((resolve) => {
    writeFileSync(ghLog, '');
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (b: Buffer) => { stdout += b; });
    child.stderr.on('data', (b: Buffer) => { stderr += b; });
    child.on('close', (status) => resolve({ status, stdout, stderr, gh: readFileSync(ghLog, 'utf8').trim().split('\n').filter(Boolean) }));
  });
  const runScript = (script: string) => runNode(['-e', script]);
  const runCycle = (setupScript: string, extraAfter = '') => runScript(`
      const { cycle } = await import(${JSON.stringify(WATCHER)});
      const mem = { scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(['o/r']), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } };
      ${setupScript}
      await cycle(mem);
      ${extraAfter}
    `);
  // closeDone of the done build worker of App-authored issue #30 at TIP, with appBot as the poll read the App's bot login (undefined: unread).
  const closeDone30 = (appBot: string) => runScript(`
      const { closeDone } = await import(${JSON.stringify(ENDS)});
      console.log(String(closeDone({ repo: 'o/r', issue: 30, ready: 'cl:ready-for-agent' }, ${JSON.stringify(TIP)}, ${appBot})));
    `);

  // 1) Normal poll at autonomy none: App PR #10 merges ONLY because mergeGrade reads its low Merge risk lines, other bot PR #11 is
  //    not merged, pollPlans removes cl:plan-accepted from plan #40 (valid ticked item) without filing an issue, and a second cycle(mem) in
  //    the same process still merges App PR #12 even though the fake API now fails any second GET /app request.
  failAfterFirst = true;
  writeFileSync(prsFile, JSON.stringify([prObj(10, 'app/cedar-app'), prObj(11, 'app/other-app')]));
  // The App's pull requests come from ended medium build jobs, which no review gate holds.
  writeFileSync(join(watcherDir, 'jobs.json'), JSON.stringify([10, 12].map((n) => ({ job: `b${n}`, sessionProvider: provider, repo: 'o/r', pr: n, branch: `feat/${n}`, started: '2026-12-01T00:00:00Z', handled: true, outcome: true, role: { build: { candidates: [] }, risk: 'medium' } }))));
  const secondPr = JSON.stringify([prObj(12, 'app/cedar-app')]);
  const first = await runCycle(
    `mem.green.set('o/r#10', { head: ${JSON.stringify(HEAD)}, since: 0 }); mem.alerted.set('o/r', Date.now());`,
    `const { writeFileSync } = await import('node:fs'); writeFileSync(${JSON.stringify(prsFile)}, ${JSON.stringify(secondPr)}); mem.green.set('o/r#12', { head: ${JSON.stringify(HEAD)}, since: 0 }); await cycle(mem);`,
  );
  assert.equal(first.status, 0, first.stderr);
  assert.ok(first.gh.some((c) => c.startsWith('pr merge 10 -R o/r --squash --match-head-commit ')), first.gh.join('\n') + '\n' + first.stdout);
  assert.equal(first.gh.some((c) => c.startsWith('pr edit 10 ') && c.includes('--add-label needs-owner')), false, first.gh.join('\n'));
  assert.equal(first.gh.some((c) => c.startsWith('pr merge 11 ')), false, first.gh.join('\n'));
  assert.ok(first.gh.some((c) => c.startsWith('pr merge 12 -R o/r --squash --match-head-commit ')), first.gh.join('\n') + '\n' + first.stdout);
  // pollPlans must refuse a plan labelled cl:plan-accepted by cedar-app[bot]: removes the label and creates no issue.
  assert.ok(first.gh.some((c) => c === 'issue edit 40 -R o/r --remove-label cl:plan-accepted'), first.gh.join('\n') + '\n' + first.stdout);
  assert.equal(first.gh.some((c) => c.startsWith('issue create -R o/r')), false, first.gh.join('\n'));
  failAfterFirst = false;

  // 2) At autonomy full: >=200 open PRs queries --author @me and --app cedar-app.
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({
    autonomy: { level: 'full' },
    workers: { tokens: { github: { app: { client: CLIENT, key: { file: keyFile } } } } },
    watch: { repos: { 'o/r': { path: clone, workMode: 'build' } } },
  }));
  writeFileSync(join(watcherDir, 'jobs.json'), '[]');
  writeFileSync(prsFile, JSON.stringify(Array.from({ length: 200 }, (_, i) => prObj(100 + i, 'outsider'))));
  const many = await runCycle(`mem.alerted.set('o/r', Date.now()); mem.issuesRead.set('o/r', Date.now());`);
  assert.equal(many.status, 0, many.stderr);
  assert.ok(many.gh.some((c) => c.includes('pr list -R o/r --state open --author @me --limit 1000')), many.gh.join('\n'));
  assert.ok(many.gh.some((c) => c.includes('pr list -R o/r --state open --app cedar-app --limit 1000')), many.gh.join('\n'));

  // 3) Fail-closed when GET /app fails: App PR #10 is never merged.
  writeFileSync(join(watcherDir, 'jobs.json'), '[]');
  apiMode = 'fail';
  writeFileSync(prsFile, JSON.stringify([prObj(10, 'app/cedar-app')]));
  const failed = await runCycle(`mem.green.set('o/r#10', { head: ${JSON.stringify(HEAD)}, since: 0 }); mem.alerted.set('o/r', Date.now()); mem.issuesRead.set('o/r', Date.now());`);
  assert.equal(failed.status, 0, failed.stderr);
  assert.equal(failed.gh.some((c) => c.startsWith('pr merge 10')), false);

  // 4) GET /app still fails, the App's bot trusted by name: its green pull request is not graded, as it would read as another author's
  //    and go to the owner.
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({
    autonomy: { actions: { merge: { upTo: 'critical' } } },
    trustedAuthors: ['cedar-app[bot]'],
    workers: { tokens: { github: { app: { client: CLIENT, key: { file: keyFile } } } } },
    watch: { repos: { 'o/r': { path: clone, workMode: 'build' } } },
  }));
  writeFileSync(join(watcherDir, 'jobs.json'), JSON.stringify([{ job: 'c14', sessionProvider: provider, repo: 'o/r', issue: 33, branch: 'feat/14', started: '2026-12-01T00:00:00Z', agent: 'claude', handled: true, flow: { run: 'r14', step: 'build', occurrence: 1, kind: 'build' }, role: { build: { candidates: [] }, risk: 'medium' } }]));
  writeFileSync(prsFile, JSON.stringify([prObj(14, 'app/cedar-app')]));
  const unread = await runCycle(`mem.green.set('o/r#14', { head: ${JSON.stringify(HEAD)}, since: 0 }); mem.alerted.set('o/r', Date.now()); mem.issuesRead.set('o/r', Date.now());`);
  assert.equal(unread.status, 0, unread.stderr);
  assert.match(unread.stdout, /o\/r#14: .*not graded: the GitHub App bot login was not read this poll/);
  assert.deepEqual(unread.gh.filter((c) => / 14( |$)/.test(c) && /^pr (merge|edit)|^issue edit/.test(c)), [], unread.gh.join('\n') + '\n' + unread.stdout);
  apiMode = 'ok';

  // 5) A worker's done report on the App's issue at autonomy full while the App's bot login is unread: the issue stays open, with no label
  //    change, and nothing is decided; once it is read, the issue closes.
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({
    autonomy: { level: 'full' },
    workers: { tokens: { github: { app: { client: CLIENT, key: { file: keyFile } } } } },
    watch: { repos: { 'o/r': { path: clone, workMode: 'build' } } },
  }));
  const waiting = await closeDone30('undefined');
  assert.equal(waiting.status, 0, waiting.stderr);
  assert.equal(waiting.stdout.trim(), 'undefined');
  assert.deepEqual(waiting.gh.filter((c) => /^issue (close|edit) 30 /.test(c)), [], waiting.gh.join('\n') + '\n' + waiting.stdout);
  const closes = await closeDone30("'cedar-app[bot]'");
  assert.equal(closes.status, 0, closes.stderr);
  assert.ok(closes.gh.some((c) => c.startsWith('issue close 30 -R o/r --reason completed')), closes.gh.join('\n') + '\n' + closes.stdout);

  // 6) The plan accept run by hand reads the App's bot too: a plan the App edited waits while its login is unread, and files its item once it is read.
  writeFileSync(join(configHome, 'cedarloom', 'cedarloom.json'), JSON.stringify({ trustedAuthors: ['me'], workers: { tokens: { github: { app: { client: CLIENT, key: { file: keyFile } } } } } }));
  labelledBy('me');
  const edits40 = JSON.parse(UNEDITED);
  edits40.data.repository.issueOrPullRequest.userContentEdits.nodes.push({ editor: { __typename: 'Bot', login: 'cedar-app' } });
  writeFileSync(join(root, 'plan-edits.json'), JSON.stringify(edits40));
  const accept = () => runNode([PLAN, 'accept', 'o/r', '40']);
  apiMode = 'fail';
  const held = await accept();
  assert.match(held.stderr, /the GitHub App bot login was not read/);
  assert.deepEqual(held.gh.filter((c) => /^issue (create|edit|close)/.test(c)), [], held.gh.join('\n'));
  apiMode = 'ok';
  const accepted = await accept();
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.deepEqual(JSON.parse(accepted.stdout), { plan: 40, filed: [{ n: 1, issue: 41 }], dropped: [] }, accepted.stderr);
  // The triage run by hand reads it as well: a ticket the App edited stops the run while the login is unread, and goes on to the model, which this test has none of, once it is read.
  writeFileSync(join(root, 'open-issues.json'), JSON.stringify([{ number: 40, title: 'Edited by the App', state: 'OPEN', url: `https://${host}/o/r/issues/40`, labels: [], updatedAt: '2026-12-01T00:00:00Z', closedAt: null }]));
  const triage = () => runNode([TRIAGE, 'o/r', '--dry-run']);
  apiMode = 'fail';
  assert.match((await triage()).stderr, /the GitHub App bot login was not read/);
  apiMode = 'ok';
  const triaged = await triage();
  assert.match(triaged.stdout, /^o\/r#40 no triage: no usable answer of a model$/m, triaged.stderr);
});
