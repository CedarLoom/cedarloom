// The watcher's merge on a running Gitea, Forgejo and GitLab, by whole polls of a test project: a pull request, one behind its base and, but for
// GitLab, whose free edition requires none, one that needs an approval merge at each autonomy level that merges, and the issue they close closes; at none nothing merges. Runs with the live contract suite
// (.github/scripts/live-hosts.mjs), where CEDARLOOM_LIVE_<NAME>_HOST and CEDARLOOM_LIVE_<NAME>_TOKEN name a host; it skips the others.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { ISSUE_PROVIDERS } from '@cedarloom/contracts/tracker';
import { hosted } from '../../providers/src/registry.mts';
import { HOSTS } from '../../providers/test/live-hosts.mts';
import { memory } from './poll-memory.mts';

// One state folder: the watcher reads XDG_STATE_HOME once, on import.
const root = mkdtempSync(join(tmpdir(), 'live-merge-'));
const config = join(root, 'config', 'cedarloom');
for (const dir of [join(root, 'state', 'cedarloom', 'watcher'), config]) mkdirSync(dir, { recursive: true });
Object.assign(process.env, { XDG_STATE_HOME: join(root, 'state'), XDG_CONFIG_HOME: join(root, 'config'), XDG_DATA_HOME: join(root, 'data'), HOME: join(root, 'no-home'), GIT_CONFIG_GLOBAL: join(root, '.gitconfig') });

const { cycle } = await import('../src/poll/cycle.mts');
const { gateCommand } = await import('../src/commands/gate.mts');
const { appendEvent, recordArtifact } = await import('@cedarloom/flow/journal');
const { FLOW } = await import('@cedarloom/config/flow');

const RISK = '## Merge risk\n\n- Alignment: low - as asked.\n- Impact: low - one file.\n- Verification: low - a test.\n- Door: two-way - a revert.\n- Error detection: low - the test.\n';
const numberOf = (url: string) => Number(/\/(\d+)$/.exec(url)?.[1]);
// An artifact of flow run runId, as the run records it.
const record = (runId: string, name: string, kind: 'head-judged' | 'run-start', text: string) => {
  const file = join(mkdtempSync(join(root, 'artifact-')), 'file');
  writeFileSync(file, text);
  recordArtifact(runId, { sourcePath: file, name, kind });
};

for (const name of ['gitea', 'forgejo', 'gitlab']) {
  const vars = `CEDARLOOM_LIVE_${name.toUpperCase()}`;
  const url = process.env[`${vars}_HOST`]?.replace(/\/+$/, '') ?? '', token = process.env[`${vars}_TOKEN`] ?? '';
  // Medium work: low asks before its merge, and none merges nothing.
  for (const [level, asks] of [['none', false], ['low', true], ['medium', false], ['high', false], ['full', false]] as const) {
    for (const round of [1, 2, 3, 4]) test(`${round} ${name}: at autonomy ${level} the watcher ${level === 'none' ? 'leaves the merge of a green pull request to its owner' : `merges a pull request${name === 'gitlab' ? ' and one behind its base' : ', one behind its base and one that needs an approval'}`}`, { skip: url && token ? false : `no instance given: set ${vars}_HOST and ${vars}_TOKEN (docs/providers/index.md)` }, async () => {
      const { env } = ISSUE_PROVIDERS[name]!;
      process.env[env.host] = url;
      process.env[env.token(url)] = token;
      const project = await HOSTS[name]!({ url, token }), { repo } = project, forge = project.forge!;
      try {
        const { repository: on, issues } = hosted({ repository: name, issues: name });
        writeFileSync(join(root, '.gitconfig'), `[user]\n\tname = t\n\temail = t@example.invalid\n[commit]\n\tgpgsign = false\n[http "${url}/"]\n\textraHeader = Authorization: Basic ${Buffer.from(`${on.login()}:${token}`).toString('base64')}\n`);
        // Reviews start at high, so this medium work needs no verdict.
        writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ flow: { gates: { review: 'high' } }, providers: { repository: name, issues: name }, repos: { [repo]: { workMode: 'active', autonomy: { level } } }, ...(name === 'gitlab' ? { trustedAuthors: [on.login()] } : {}) }));
        const lines: string[] = [];
        const judged = new Set<string>();
        // One poll once the host settled pull request n, which the watcher's wait of 3 minutes for a green head gives it time for: whether
        // it merges cleanly, and on Forgejo the merge base it compares from. The flow run judges each head the watcher pushes, and the
        // owner approves what the level asks.
        const poll = async (n: number, runId: string) => {
          const settled = () => {
            const { headRefOid, mergeStateStatus } = on.pullRequest(repo, n), main = on.branchTip(repo, 'main');
            return mergeStateStatus === 'CLEAN' && (on.compareStatus(repo, main, headRefOid, true) !== 'ahead' || on.comparedFiles(repo, main, headRefOid) !== null) ? headRefOid : null;
          };
          let head = settled();
          // GitLab checks in a background job whether it merges, which the other suites on the same host hold up.
          for (let left = name === 'gitlab' ? 360 : 60; head === null; left--) { assert.ok(left > 0, `${repo}#${n} did not settle: ${on.pullRequest(repo, n).mergeStateStatus}`); await sleep(500); head = settled(); }
          if (!judged.has(head)) record(runId, `head-judged-${head}`, 'head-judged', head);
          judged.add(head);
          const m = memory(), from = lines.length, log = console.log;
          m.green.set(`${repo}#${n}`, { head, since: 0 });
          console.log = (line: unknown) => lines.push(String(line));
          try { await cycle(m); } finally { console.log = log; }
          if (asks && lines.slice(from).some((l) => l.includes(`${repo}#${n}: not merged, labelled cl:needs-human: merge at medium risk asks you first`))) gateCommand(['approve', `${repo}#${n}`]);
          // The host dates labels and comments in whole seconds, by which the watcher tells its own label from a person's.
          if (asks) await sleep(1000);
        };
        const merged = async (n: number, runId: string) => {
          for (let left = 6; on.pullRequest(repo, n).state !== 'MERGED'; left--) {
            assert.ok(left > 0, `${repo}#${n} did not merge:\n${lines.join('\n')}`);
            await poll(n, runId);
          }
        };
        // Opens a pull request of branch, which a flow run of medium risk built, and gives both.
        const open = (branch: string, issue: number): [number, string] => {
          const n = numberOf(on.createPullRequest(repo, branch, 'main', `Add ${branch}`, `${on.closingLine(repo, issue)}\n\n${RISK}`)), runId = `flow-${round}-${name}-${level}-${branch}`;
          appendEvent(runId, { event: 'run.started', repo, template: 'builtin/implement-review', risk: 'medium', issue: null, pr: null, branch, taskKeys: [] });
          record(runId, 'start.json', 'run-start', JSON.stringify({ clone: root, base: on.branchTip(repo, 'main'), review: { gates: FLOW.gates, recheckShare: FLOW.recheckShare, sensitivePaths: [] } }));
          appendEvent(runId, { event: 'pr.pushed', pr: n, headSha: on.branchTip(repo, branch) });
          return [n, runId];
        };
        const issueOf = (title: string) => numberOf(issues.create(repo, title, [], ''));
        const closed = async (issue: number) => {
          for (let left = 60; issues.view(repo, issue).state !== 'CLOSED'; left--) { assert.ok(left > 0, `${repo}#${issue} did not close`); await sleep(500); }
        };

        const plainIssue = issueOf('Plain'), behindIssue = issueOf('Behind'), approvedIssue = issueOf('Approved');
        for (const branch of ['plain', 'behind']) await forge.commit(branch, { [`${branch}.txt`]: 'one\n' });
        const [plain, plainRun] = open('plain', plainIssue);
        if (level === 'none') {
          await poll(plain, plainRun);
          assert.ok(lines.some((l) => l.includes(`${repo}#${plain}: wait: nothing merges by itself here`)), lines.join('\n'));
          assert.equal(on.pullRequest(repo, plain).state, 'OPEN');
          return;
        }
        await merged(plain, plainRun);
        await closed(plainIssue);

        // main moved by the merge above, so this head is one commit behind it.
        const [behind, behindRun] = open('behind', behindIssue);
        const old = on.pullRequest(repo, behind).headRefOid;
        assert.equal(on.compareStatus(repo, on.branchTip(repo, 'main'), old, true), 'diverged');
        // A host without a test merge gets the base merged into the head first.
        const updates = on.testMerge(repo, behind).merge === null;
        await merged(behind, behindRun);
        if (updates) assert.notEqual(on.pullRequest(repo, behind).headRefOid, old);
        await closed(behindIssue);

        assert.deepEqual(on.treeFiles(repo, 'main').sort(), ['README.md', 'behind.txt', 'plain.txt']);
        if (!forge.requireApproval) return;

        await forge.commit('approved', { 'approved.txt': 'one\n' });
        await forge.requireApproval();
        const [approved, approvedRun] = open('approved', approvedIssue);
        // The host refuses the merge, which the watcher then leaves to the owner until the approval is there.
        for (let i = 0; i < 4; i++) await poll(approved, approvedRun);
        assert.ok(lines.some((l) => l.includes(`${repo}#${approved}: `) && /rules of main.*approvals/.test(l)), lines.join('\n'));
        const { state: before, headRefOid } = on.pullRequest(repo, approved);
        assert.equal(before, 'OPEN');
        await forge.review(approved, headRefOid, 'approved', 'Good');
        await merged(approved, approvedRun);
        await closed(approvedIssue);
        assert.deepEqual(on.treeFiles(repo, 'main').sort(), ['README.md', 'approved.txt', 'behind.txt', 'plain.txt']);
      } finally { await project.remove(); }
    });
  }
}
