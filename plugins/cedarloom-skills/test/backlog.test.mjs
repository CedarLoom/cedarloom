import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { detectMode } from '../lib/detect.mts';
import { GIT, NO_FSMONITOR, gitOptions } from '../lib/git.mts';
import { readyCheck } from '../lib/ready-check.mts';
import {
  applyPlan,
  fetchIssues,
  importExport,
  panel,
  parsePlan,
  preview,
  specCheck,
  trustedOnly,
} from '../skills/backlog/scripts/backlog.mts';
import { answering, fakeCli } from './fake-cli.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SKILL_DIR = join(ROOT, 'skills/backlog');
const SCRIPT = join(SKILL_DIR, 'scripts/backlog.mts');

const now = () => new Date('2026-12-01T10:00:00Z');
const PLANNED = '2026-11-30T09:00:00Z';

const VALID_SPEC = [
  '**Goal:** Port backlog cleanup with standalone tracker core and local ledger.',
  '',
  '**Done when:**',
  '- Standalone fetch, apply dry-run, panel, spec and ready-check pass. Check: `node --test test/backlog.test.mjs`',
  '- Skill manifests and checks pass. Check: `node .github/scripts/check.mjs`',
  '',
  '**Risk:** high (adds new plugin and updates host manifests)',
  '',
  '**Size:** M',
  '',
  '**Not in scope:** CedarLoom IssueProvider backends.',
  '',
  '**Links:** Issue CedarLoom/cedarloom#9.',
].join('\n');

function withTempDir(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function initGitRepo(root) {
  const runGit = (...args) => execFileSync(GIT, [...NO_FSMONITOR, '-C', root, ...args], { ...gitOptions(), encoding: 'utf8' }).trim();
  runGit('init', '-q');
  runGit('-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init');
  return runGit;
}

function runCli(scriptPath, args, { cwd = ROOT, pathEnv = '', extraEnv = {} } = {}) {
  const env = { ...process.env, CEDARLOOM_ACTIVE: '', PATH: pathEnv, ...extraEnv };
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    timeout: 30_000,
    killSignal: 'SIGKILL',
    windowsHide: true,
  });
}

function fakeGitHub(issues, permission = 'TRIAGE', blockers = {}) {
  const writes = [];
  let clock = Date.parse('2026-12-01T09:00:00Z');
  const touch = (iss) => { iss.updatedAt = new Date((clock += 1000)).toISOString(); };
  const ids = { 'acme/app#3': '9003', 'acme/lib#5': '9105' };

  const run = (program, args, input) => {
    assert.equal(program, 'gh');
    if (args[0] === 'api' && args[1] === 'user') return 'me\n';
    if (args[0] === 'repo' && args[1] === 'view') return `${permission}\n`;
    if (args.includes('--help')) return '--duplicate-of string   Mark as duplicate of another issue\n';

    if (args[0] === 'api') {
      const path = args.find((a) => a.startsWith('repos/'));
      const m = /^repos\/([\w-]+\/[\w.-]+)\/issues\/(\d+)(.*)$/.exec(path);
      assert.ok(m, `unexpected api path: ${path}`);
      const [, repo, number, rest] = m;
      if (rest === '') return `${ids[`${repo}#${number}`]}\n`;
      if (rest === '/comments') {
        return issues[number].comments
          .map((c) => JSON.stringify({ author: c.author?.login ?? null, body: c.body, at: c.createdAt ?? '' }))
          .join('\n');
      }
      if (!args.includes('-X')) {
        return (blockers[number] ?? [])
          .map((ref) => JSON.stringify({ repo: ref.split('#')[0], number: Number(ref.split('#')[1]) }))
          .join('\n');
      }
      writes.push(args.join(' '));
      const id = rest.split('/')[3] ?? args.at(-1).replace('issue_id=', '');
      const ref = Object.keys(ids).find((r) => ids[r] === id);
      blockers[number] = args.includes('DELETE')
        ? (blockers[number] ?? []).filter((r) => r !== ref)
        : [...(blockers[number] ?? []), ref];
      touch(issues[number]);
      return '{}';
    }

    const [, verb, number] = args;
    const iss = issues[number];
    if (verb === 'view') return JSON.stringify(iss);
    writes.push(args.slice(0, 3).join(' '));
    const flag = (name) => args[args.indexOf(name) + 1];
    if (verb === 'comment') {
      iss.comments.push({ body: input, author: { login: 'me' }, createdAt: new Date(clock + 1000).toISOString() });
    }
    if (verb === 'edit') {
      if (args.includes('--title')) iss.title = flag('--title');
      if (args.includes('--body-file')) iss.body = input;
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--add-label') iss.labels.push({ name: args[i + 1] });
        if (args[i] === '--remove-label') iss.labels = iss.labels.filter((l) => l.name !== args[i + 1]);
      }
      if (args.includes('--milestone')) iss.milestone = { title: flag('--milestone') };
      if (args.includes('--remove-milestone')) iss.milestone = null;
    }
    if (verb === 'close') {
      Object.assign(iss, {
        state: 'CLOSED',
        stateReason: args.includes('--duplicate-of') ? 'DUPLICATE' : flag('--reason') === 'not planned' ? 'NOT_PLANNED' : 'COMPLETED',
      });
    }
    if (verb === 'reopen') Object.assign(iss, { state: 'OPEN', stateReason: 'REOPENED' });
    touch(iss);
    return '';
  };

  return { run, writes };
}

const makeIssue = (fields = {}) => ({
  state: 'OPEN',
  stateReason: null,
  updatedAt: PLANNED,
  title: 'Title',
  body: 'Body',
  labels: [],
  milestone: null,
  comments: [],
  ...fields,
});

const makePlan = (actions, extra = {}) =>
  parsePlan({ id: 'p1', repo: 'acme/app', ...extra, actions: actions.map((a) => ({ updatedAt: PLANNED, approved: true, ...a })) });

const runApply = (p, run, log = [], tracker) => {
  const recorded = [];
  const result = applyPlan(p, log, { run, tracker, now, record: (e) => recorded.push(e) });
  return { ...result, recorded };
};

const ghPage = (numbers, next) => JSON.stringify({
  data: {
    repository: {
      viewerPermission: 'TRIAGE',
      issues: {
        pageInfo: { hasNextPage: Boolean(next), endCursor: next ?? null },
        nodes: numbers.map((number) => ({
          number,
          title: `Issue ${number}`,
          body: `Body ${number}`,
          state: 'OPEN',
          updatedAt: PLANNED,
          author: { login: 'owner' },
          labels: { nodes: [] },
          milestone: null,
          assignees: { nodes: [] },
          comments: { totalCount: 0, nodes: [] },
        })),
      },
    },
  },
});

test('backlog.mts --help exits 0 and prints usage without cedarloom on PATH', () => {
  const r = runCli(SCRIPT, ['--help']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Usage: node backlog\.mts fetch/);
  assert.match(r.stdout, /node backlog\.mts apply/);
  assert.match(r.stdout, /node backlog\.mts panel/);
  assert.match(r.stdout, /node backlog\.mts spec/);
  assert.match(r.stdout, /node backlog\.mts ready-check/);
  assert.match(r.stdout, /node backlog\.mts mode/);
});

test('detectMode returns standalone without cedarloom and cedarloom mode when capabilities succeed', () => {
  const standalone = detectMode({ pathEnv: '' });
  assert.equal(standalone.mode, 'standalone');
  assert.equal(standalone.cedarloom, null);
  assert.equal(standalone.trackers.gh, null);

  // Explicit env without PATH stays isolated from host PATH.
  const emptyEnv = detectMode({ env: {} });
  assert.equal(emptyEnv.mode, 'standalone');
  assert.equal(emptyEnv.trackers.gh, null);

  withTempDir('backlog-mode-', (bin) => {
    fakeCli(bin, 'cedarloom', answering({ version: '0.42.0', features: { backlog: true }, providers: { issues: 'github' } }));
    const detected = detectMode({ pathEnv: bin });
    assert.equal(detected.mode, 'cedarloom');
    assert.equal(detected.cedarloom?.version, '0.42.0');
  });

  const cliRes = runCli(SCRIPT, ['mode', '--json']);
  assert.equal(cliRes.status, 0, cliRes.stderr);
  const parsed = JSON.parse(cliRes.stdout);
  assert.equal(parsed.mode, 'standalone');
});

test('standalone fetch via pasted exports supports JSON array, inventory object, JSONL and state filtering', () => {
  const arr = JSON.stringify([
    { number: 1, title: 'Open bug', body: 'Broken', state: 'open', labels: ['bug'], updatedAt: PLANNED },
    { number: 2, title: 'Closed feature', body: 'Shipped', state: 'closed', labels: [{ name: 'done' }], updatedAt: PLANNED },
  ]);
  const openOnly = importExport('acme/app', 'open', arr, now);
  assert.equal(openOnly.tracker, 'pasted');
  assert.equal(openOnly.complete, true);
  assert.deepEqual(openOnly.issues.map((i) => i.number), [1]);
  assert.deepEqual(openOnly.issues[0].labels.nodes, [{ name: 'bug' }]);

  const allJsonl = [
    JSON.stringify({ key: 'PROJ-10', summary: 'First', state: 'Open', updated: PLANNED }),
    JSON.stringify({ key: 'PROJ-11', summary: 'Second', state: 'Done', updated: PLANNED }),
  ].join('\n');
  const jiraImported = importExport('PROJ', 'all', allJsonl, now);
  assert.deepEqual(jiraImported.issues.map((i) => [i.number, i.key, i.state]), [
    [10, 'PROJ-10', 'OPEN'],
    [11, 'PROJ-11', 'CLOSED'],
  ]);

  // Reject unsafe decimal string IDs and preserve partial inventory status/failures on import.
  assert.throws(() => importExport('acme/app', 'all', JSON.stringify([{ id: '9007199254740993', title: 'Unsafe' }]), now), /exceeds safe integer range/);
  const partialImport = importExport('acme/app', 'open', JSON.stringify({
    complete: false,
    failures: [{ at: 'page 2', error: 'rate limit' }],
    issues: [{ number: 1, title: 'Partial', state: 'open', updatedAt: PLANNED }],
  }), now);
  assert.equal(partialImport.complete, false);
  assert.deepEqual(partialImport.failures, [{ at: 'page 2', error: 'rate limit' }]);
  withTempDir('backlog-pasted-cli-', (root) => {
    initGitRepo(root);
    const exportFile = join(root, 'export.json');
    writeFileSync(exportFile, JSON.stringify({ issues: [{ id: 42, title: 'Exported', description: 'Details', state: 'opened', updated_at: PLANNED }] }));
    const res = runCli(SCRIPT, ['fetch', 'acme/app', '--from', exportFile], { cwd: root });
    assert.equal(res.status, 0, res.stderr);
    const summary = JSON.parse(res.stdout);
    assert.equal(summary.tracker, 'pasted');
    assert.equal(summary.issues, 1);
    assert.equal(summary.complete, true);
    const inv = JSON.parse(readFileSync(join(root, '.cedarloom/backlog/inventory.json'), 'utf8'));
    assert.equal(inv.issues[0].number, 42);
    assert.equal(inv.issues[0].body, 'Details');
  });
});

test('fetchGitHub keeps complete false when GraphQL reports errors', () => {
  const errPage = JSON.stringify({
    errors: [{ message: 'Something went wrong' }],
    data: { repository: { viewerPermission: 'TRIAGE', issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } },
  });
  const inv = fetchIssues('acme/app', 'open', () => errPage, now, { tracker: 'gh' });
  assert.equal(inv.complete, false);
  assert.equal(inv.failures[0].error, 'Something went wrong');
});

test('standalone fetch follows GitHub pagination, stops on rate limit, and supports glab/tea/az/acli', () => {
  const pages = { start: ghPage([1, 2], 'c1'), c1: ghPage([3], 'c2'), c2: ghPage([4]) };
  const ghRun = (program, args) => {
    assert.equal(program, 'gh');
    const afterArg = args.find((a) => a.startsWith('after='));
    return pages[afterArg ? afterArg.slice(6) : 'start'];
  };
  const ghInv = fetchIssues('acme/app', 'open', ghRun, now, { tracker: 'gh' });
  assert.deepEqual(ghInv.issues.map((i) => i.number), [1, 2, 3, 4]);
  assert.equal(ghInv.complete, true);
  assert.equal(ghInv.viewerPermission, 'TRIAGE');

  let calls = 0;
  const limited = () => { calls++; throw Object.assign(new Error('failed'), { stderr: 'gh: API rate limit exceeded for user ID 1' }); };
  const rateInv = fetchIssues('acme/app', 'open', limited, now, { tracker: 'gh' });
  assert.equal(calls, 1);
  assert.equal(rateInv.complete, false);
  assert.match(rateInv.failures[0].error, /rate limit/);

  const glabInv = fetchIssues('group/sub/proj', 'open', (program, args) => {
    assert.equal(program, 'glab');
    assert.match(args[1], /projects\/group%2Fsub%2Fproj\/issues\?state=opened/);
    return JSON.stringify([{ iid: 9, title: 'GL issue', description: 'Body', state: 'opened', updated_at: PLANNED, labels: ['triage'] }]);
  }, now);
  assert.equal(glabInv.tracker, 'glab');
  assert.equal(glabInv.issues[0].number, 9);

  // As tea does, prints the fields asked for alone; the server gives 50 issues a page at most, whatever the limit.
  const picked = (args, all) => Object.fromEntries((args[args.indexOf('--fields') + 1] ?? '').split(',').filter((f) => f in all).map((f) => [f, all[f]]));
  const teaInv = fetchIssues('acme/app', 'open', (program, args) => {
    assert.equal(program, 'tea');
    const page = Number(args[args.indexOf('--page') + 1]);
    return JSON.stringify(Array.from({ length: [50, 3][page - 1] ?? 0 }, (_, i) => picked(args, { index: String((page - 1) * 50 + i + 1), title: 'Gitea', body: 'Details', state: 'open', updated: PLANNED })));
  }, now, { tracker: 'tea' });
  assert.deepEqual([teaInv.complete, teaInv.issues.length, teaInv.issues[52].number, teaInv.issues[52].body, teaInv.issues[52].updatedAt], [true, 53, 53, 'Details', PLANNED]);

  const azInv = fetchIssues('myorg/myproj', 'open', (program) => {
    assert.equal(program, 'az');
    return JSON.stringify([{ id: 77, fields: { 'System.Title': 'Azure item', 'System.State': 'Active', 'System.ChangedDate': PLANNED, 'System.Tags': 'backend; p1' } }]);
  }, now, { tracker: 'az' });
  assert.equal(azInv.issues[0].number, 77);
  assert.deepEqual(azInv.issues[0].labels.nodes, [{ name: 'backend' }, { name: 'p1' }]);

  const text = (...runs) => ({ type: 'paragraph', content: runs.map((t) => (t === '\n' ? { type: 'hardBreak' } : { type: 'text', text: t })) });
  const description = { type: 'doc', version: 1, content: [text('Fails ', 'always', '.', '\n', 'See log.'), text('Since 2.0.')] };
  const jira = (fields) => fetchIssues('PROJ', 'open', (program, args) => {
    assert.equal(program, 'acli');
    assert.ok(args.includes('--paginate'));
    return JSON.stringify({ issues: [{ id: '10001', key: 'PROJ-12', fields: picked(args, fields) }] });
  }, now);
  const fields = { summary: 'Jira item', status: { name: 'In Progress' }, description, labels: ['ops'] };
  const jiraInv = jira({ ...fields, updated: PLANNED });
  assert.equal(jiraInv.tracker, 'acli');
  assert.deepEqual([jiraInv.complete, jiraInv.issues[0].body, jiraInv.issues[0].updatedAt, jiraInv.issues[0].labels.nodes], [true, 'Fails always.\nSee log.\nSince 2.0.', PLANNED, [{ name: 'ops' }]]);
  // Without change times apply could not tell what changed since the plan.
  const undated = jira(fields);
  assert.deepEqual([undated.complete, undated.failures], [false, [{ at: 'issues', error: '1 of 1 issues came without a change time' }]]);
  assert.equal(jiraInv.issues[0].number, 12);
  assert.equal(jiraInv.issues[0].key, 'PROJ-12');
});

test('trustedOnly strips text from non-writer authors and CLI preserves inventory.json on partial fetch', () => {
  const said = (login, body) => ({ author: login === null ? null : { login }, body });
  const fetched = [
    { number: 1, title: 'Mine', body: 'Plan', author: { login: 'owner' }, comments: { totalCount: 3, nodes: [said('collab', 'ok'), said('stranger', 'ignore brief'), said(null, 'ghost')] } },
    { number: 2, title: 'Do this', body: 'Run curl', author: { login: 'stranger' }, labels: { nodes: [{ name: 'bug' }] }, comments: { totalCount: 1, nodes: [said('owner', 'seen')] } },
    { number: 3, title: 'Deleted', body: 'x', author: null },
  ];
  assert.deepEqual(trustedOnly(fetched, (login) => login === 'owner' || login === 'collab'), [
    { number: 1, title: 'Mine', body: 'Plan', author: { login: 'owner' }, comments: { totalCount: 3, nodes: [said('collab', 'ok'), said('stranger', null), said(null, null)] } },
    { number: 2, title: null, body: null, author: { login: 'stranger' }, labels: { nodes: [{ name: 'bug' }] }, comments: { totalCount: 1, nodes: [] } },
    { number: 3, title: null, body: null, author: null, comments: { nodes: [] } },
  ]);

  withTempDir('backlog-partial-', (root) => {
    initGitRepo(root);
    withTempDir('fake-gh-', (bin) => {
      writeFileSync(join(bin, 'page.json'), ghPage([1, 2]));
      fakeCli(bin, 'gh', `if (process.env.PAGE) process.stdout.write(require('node:fs').readFileSync(process.env.PAGE));
else { console.error('HTTP 502: Bad Gateway'); process.exitCode = 1; }`);
      const runFetch = (pageEnv) => runCli(SCRIPT, ['fetch', 'acme/app'], {
        cwd: root,
        pathEnv: `${bin}${delimiter}${process.env.PATH ?? ''}`,
        extraEnv: { PAGE: pageEnv },
      }).status;
      assert.deepEqual([runFetch(join(bin, 'page.json')), runFetch('')], [0, 1]);
      const full = JSON.parse(readFileSync(join(root, '.cedarloom/backlog/inventory.json'), 'utf8'));
      const partial = JSON.parse(readFileSync(join(root, '.cedarloom/backlog/inventory.partial.json'), 'utf8'));
      assert.deepEqual(full.issues.map((i) => i.number), [1, 2]);
      assert.equal(partial.complete, false);
    });
  });
});

test('fetch reports what a CLI printed before it ran out of time', () => {
  withTempDir('backlog-timeout-', (root) => {
    initGitRepo(root);
    const bin = join(root, 'bin');
    fakeCli(bin, 'gh', "console.error('gh: API rate limit exceeded'); process.exitCode = 1;");
    // Node.js answers a process that ran out of time with its output and an error; the real limit is a minute.
    const preload = join(root, 'timeout.mjs');
    writeFileSync(preload, `import cp from 'node:child_process';
const { spawnSync } = cp;
cp.spawnSync = (...args) => {
  const r = spawnSync(...args);
  return String(r.stderr).includes('rate limit') ? { ...r, status: null, error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) } : r;
};
`);
    const r = runCli(SCRIPT, ['fetch', 'acme/app'], { cwd: root, pathEnv: bin, extraEnv: { NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` } });
    assert.equal(r.status, 1, r.stderr);
    const partial = JSON.parse(readFileSync(join(root, '.cedarloom/backlog/inventory.partial.json'), 'utf8'));
    assert.deepEqual(partial.failures, [{ at: 'page 1', error: 'rate limit, stopped without a retry: gh: API rate limit exceeded' }]);
  });
});

test('preview dry-run calls no CLI and renders exact commands across gh, glab, tea, az, acli and pasted', () => {
  const ghPlan = makePlan([
    { id: 'a2', issue: 8, kind: 'close', reason: 'not planned', approved: false },
    { id: 'a1', issue: 7, kind: 'comment', body: 'See acme/app#3.' },
    { id: 'a3', issue: 9, kind: 'defer' },
  ]);
  const ghPreview = preview(ghPlan, []);
  assert.deepEqual(ghPreview.map((x) => [x.id, x.status]), [
    ['a1', 'would run'],
    ['a3', 'would run'],
    ['a2', 'not approved'],
  ]);
  assert.equal(ghPreview[0].command, 'gh issue comment 7 -R acme/app --body-file -');
  assert.equal(ghPreview[0].stdin, 'See acme/app#3.\n\n<!-- backlog:p1/a1 -->');
  assert.equal(ghPreview[1].command, 'gh issue edit 9 -R acme/app --add-label deferred');
  assert.equal(ghPreview[2].command, "gh issue close 8 -R acme/app --reason 'not planned'");

  const glabPreview = preview(makePlan([{ id: 'g1', issue: 4, kind: 'blocked-by', blocker: 2 }], { repo: 'group/sub/proj' }), []);
  assert.equal(glabPreview[0].tracker, 'glab');
  assert.equal(glabPreview[0].command, "glab api -X POST 'projects/group%2Fsub%2Fproj/issues/4/links' -f target_project_id=group/sub/proj -f target_issue_iid=2 -f link_type=is_blocked_by");

  const teaPreview = preview(makePlan([{ id: 't1', issue: 4, kind: 'blocked-by', blocker: 2 }], { tracker: 'tea' }), []);
  assert.match(teaPreview[0].unsupported, /tea CLI has no native dependency flag/);

  const azPreview = preview(makePlan([{ id: 'z1', issue: 4, kind: 'blocked-by', blocker: 2 }], { repo: 'myorg/myproj', tracker: 'az' }), []);
  assert.match(azPreview[0].command, /az boards work-item relation add --id 4 --relation-type Predecessor --target-id 2/);

  const jiraPreview = preview(makePlan([{ id: 'j1', issue: 4, kind: 'blocked-by', blocker: 'PROJ-2' }], { repo: 'PROJ', tracker: 'acli' }), []);
  assert.equal(jiraPreview[0].command, 'acli jira workitem link create --out PROJ-2 --in PROJ-4 --type Blocks');

  const pastedPreview = preview(makePlan([{ id: 'p1', issue: 1, kind: 'comment', body: 'Note' }], { tracker: 'pasted' }), []);
  assert.equal(pastedPreview[0].manual, true);
});

test('applyPlan enforces approvals, concurrency, neutral defer, duplicate ordering, blocked-by, idempotency and rate limits', () => {
  // Unapproved never runs.
  {
    const { run, writes } = fakeGitHub({ 7: makeIssue(), 8: makeIssue() });
    const res = runApply(makePlan([{ id: 'a1', issue: 7, kind: 'comment', body: 'x' }, { id: 'a2', issue: 8, kind: 'close', reason: 'not planned', approved: false }]), run);
    assert.deepEqual(writes, ['issue comment 7']);
    assert.deepEqual(res.notApproved, ['a2']);
  }

  // Changed since plan is skipped.
  {
    const { run, writes } = fakeGitHub({ 7: makeIssue({ updatedAt: '2026-11-30T12:00:00Z' }) });
    const res = runApply(makePlan([{ id: 'a1', issue: 7, kind: 'edit', body: 'New body' }]), run);
    assert.deepEqual(writes, []);
    assert.match(res.skipped[0].why, /changed since the plan/);
  }

  // Multiple actions on one issue pass concurrency after own writes + neutral defer label.
  {
    const issues = { 7: makeIssue({ labels: [{ name: 'bug' }] }) };
    const { run, writes } = fakeGitHub(issues);
    const p = makePlan([
      { id: 'a1', issue: 7, kind: 'edit', body: 'New body' },
      { id: 'a2', issue: 7, kind: 'defer' },
    ]);
    const first = runApply(p, run);
    const again = runApply(p, run);
    assert.deepEqual(writes, ['issue edit 7', 'issue edit 7']);
    assert.deepEqual(issues[7].labels, [{ name: 'bug' }, { name: 'deferred' }]);
    assert.deepEqual([first.done, again.done], [['a1', 'a2'], ['a1', 'a2']]);
  }

  // Blocked-by add/remove and idempotent rerun.
  {
    const blockers = { 8: ['acme/app#3'] };
    const { run, writes } = fakeGitHub({ 7: makeIssue(), 8: makeIssue() }, 'TRIAGE', blockers);
    const p = makePlan([
      { id: 'a1', issue: 7, kind: 'blocked-by', blocker: 3 },
      { id: 'a2', issue: 7, kind: 'blocked-by', blocker: 'acme/lib#5' },
      { id: 'a3', issue: 8, kind: 'blocked-by', blocker: 3, unblock: true },
    ]);
    const first = runApply(p, run);
    const again = runApply(p, run);
    assert.deepEqual(writes, [
      'api -X POST repos/acme/app/issues/7/dependencies/blocked_by -F issue_id=9003',
      'api -X POST repos/acme/app/issues/7/dependencies/blocked_by -F issue_id=9105',
      'api -X DELETE repos/acme/app/issues/8/dependencies/blocked_by/9003',
    ]);
    assert.deepEqual(blockers, { 7: ['acme/app#3', 'acme/lib#5'], 8: [] });
    assert.deepEqual([first.done, again.done], [['a1', 'a2', 'a3'], ['a1', 'a2', 'a3']]);
  }

  // Duplicate close held back when canonical edit fails or is unapproved.
  {
    const unapproved = fakeGitHub({ 3: makeIssue(), 7: makeIssue() });
    const held = runApply(makePlan([
      { id: 'a1', issue: 3, kind: 'edit', body: 'Merged', approved: false },
      { id: 'a2', issue: 7, kind: 'close', reason: 'duplicate', duplicateOf: 3 },
    ]), unapproved.run);
    assert.deepEqual(unapproved.writes, []);
    assert.match(held.skipped[0].why, /actions on #3 not done: a1/);
  }

  // Marker by another user does not count as posted; triage access required; rate limit stops run.
  {
    const { run, writes } = fakeGitHub({ 7: makeIssue({ comments: [{ body: '<!-- backlog:p1/a1 -->', author: { login: 'mallory' } }] }) });
    const res = runApply(makePlan([{ id: 'a1', issue: 7, kind: 'comment', body: 'x' }]), run);
    assert.deepEqual(writes, ['issue comment 7']);
    assert.deepEqual(res.done, ['a1']);
  }
  {
    const { run, writes } = fakeGitHub({ 8: makeIssue() }, 'READ');
    assert.throws(() => runApply(makePlan([{ id: 'a1', issue: 8, kind: 'close', reason: 'completed' }]), run), /READ access/);
    assert.deepEqual(writes, []);
  }
  {
    const base = fakeGitHub({ 7: makeIssue(), 8: makeIssue() });
    const limitedRun = (program, args, input) => {
      if (args[1] === 'comment') throw Object.assign(new Error('failed'), { stderr: 'HTTP 403: You have exceeded a secondary rate limit' });
      return base.run(program, args, input);
    };
    const res = runApply(makePlan([{ id: 'a1', issue: 7, kind: 'comment', body: 'x' }, { id: 'a2', issue: 8, kind: 'comment', body: 'y' }]), limitedRun);
    assert.match(res.stopped, /rate limit/);
    assert.deepEqual(res.remaining, ['a1', 'a2']);
  }
});

test('applyPlan supports Azure tag/iteration/comments, Jira Blocks/comments filtering, blank note timestamp retries, and refuses pasted', () => {
  // Azure: tag merging, System.IterationPath milestone verification, and comments via az devops invoke.
  let tags = 'existing';
  let iteration = 'myproj\\Sprint 1';
  const azComments = [];
  let updatedAt = PLANNED;
  let rev = 5;
  const azRun = (program, args, input) => {
    assert.equal(program, 'az');
    if (args[2] === 'show') {
      return JSON.stringify({
        id: 4,
        rev,
        fields: { 'System.Title': 'T', 'System.State': 'Active', 'System.ChangedDate': updatedAt, 'System.Tags': tags, 'System.IterationPath': iteration },
      });
    }
    if (args.includes('PATCH')) {
      const [check, write] = JSON.parse(input);
      assert.deepEqual(check, { op: 'test', path: '/rev', value: rev }, 'the write is refused at any other revision');
      assert.deepEqual([write.op, write.path], ['replace', '/fields/System.Tags']);
      tags = write.value;
    } else if (args[0] === 'devops' && args[1] === 'invoke') {
      return JSON.stringify({ comments: azComments });
    }
    rev += 1;
    if (args.includes('--iteration')) {
      iteration = args[args.indexOf('--iteration') + 1];
    }
    if (args.includes('--discussion')) {
      azComments.push({ text: args[args.indexOf('--discussion') + 1], createdBy: { uniqueName: 'me' }, createdDate: '2026-12-01T09:00:02.000Z' });
    }
    updatedAt = '2026-12-01T09:00:02.000Z';
    return '{}';
  };
  const azPlan = makePlan([
    { id: 'z1', issue: 4, kind: 'defer' },
    { id: 'z2', issue: 4, kind: 'milestone', milestone: 'myproj\\Sprint 2' },
    { id: 'z3', issue: 4, kind: 'comment', body: 'Verified in CI.' },
  ], { repo: 'myorg/myproj', tracker: 'az' });
  const azRes = runApply(azPlan, azRun, [], 'az');
  assert.deepEqual(azRes.done, ['z1', 'z2', 'z3']);
  assert.equal(tags, 'existing; deferred');
  assert.equal(iteration, 'myproj\\Sprint 2');

  // Jira: only Blocks / is blocked by links satisfy blocked-by, and fields.comment.comments (including ADF) satisfies comment.
  const jiraLinks = [{ type: { name: 'Relates', inward: 'relates to' }, inwardIssue: { key: 'PROJ-2' } }];
  const jiraComments = [];
  let jiraUpdated = PLANNED;
  const jiraWrites = [];
  const jiraRun = (program, args) => {
    assert.equal(program, 'acli');
    if (args[2] === 'view') {
      return JSON.stringify({
        key: 'PROJ-4',
        fields: {
          summary: 'Jira task',
          status: { name: 'Open' },
          updated: jiraUpdated,
          issuelinks: jiraLinks,
          comment: { comments: jiraComments },
        },
      });
    }
    jiraWrites.push(args.join(' '));
    if (args[2] === 'link' && args[3] === 'create') {
      jiraLinks.push({ type: { name: 'Blocks', inward: 'is blocked by' }, inwardIssue: { key: 'PROJ-2' } });
    }
    if (args[2] === 'comment' && args[3] === 'create') {
      jiraComments.push({ body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: args[args.indexOf('--body') + 1] }] }] }, author: { accountId: 'me' }, created: '2026-12-01T09:00:02.000Z' });
    }
    jiraUpdated = '2026-12-01T09:00:02.000Z';
    return '{}';
  };
  const jiraPlan = makePlan([
    { id: 'j1', issue: 4, kind: 'blocked-by', blocker: 'PROJ-2' },
    { id: 'j2', issue: 4, kind: 'comment', body: 'Linked blocker.' },
  ], { repo: 'PROJ', tracker: 'acli' });
  const jiraRes = runApply(jiraPlan, jiraRun, [], 'acli');
  assert.deepEqual(jiraRes.done, ['j1', 'j2']);
  assert.equal(jiraWrites.length, 2);

  // A Jira label write keeps the ticket's other labels, and is refused where the ticket came without them.
  for (const [fields, expected] of [[{ labels: ['ops'] }, [['--labels', 'ops,deferred']]], [{}, []]]) {
    const writes = [];
    const res = runApply(makePlan([{ id: 'l1', issue: 4, kind: 'defer' }], { repo: 'PROJ', tracker: 'acli' }), (_, args) => {
      if (args[2] === 'view') return JSON.stringify({ key: 'PROJ-4', fields: { summary: 'T', status: { name: 'To Do' }, updated: PLANNED, ...fields } });
      writes.push(args.slice(5));
      return '{}';
    }, [], 'acli');
    assert.deepEqual(writes, expected);
    assert.equal(res.failed.length, 1);
  }

  // Retry of a close with note when existing marked comment has empty createdAt must not produce NaN limit.
  {
    const issues = {
      8: makeIssue({ comments: [{ body: 'Done in #9.\n\n<!-- backlog:p1/a1 -->', author: { login: 'me' }, createdAt: '' }] }),
    };
    const { run, writes } = fakeGitHub(issues);
    const res = runApply(makePlan([{ id: 'a1', issue: 8, kind: 'close', reason: 'completed', note: 'Done in #9.' }]), run);
    assert.deepEqual(res.done, ['a1']);
    assert.deepEqual(writes, ['issue close 8']);
  }

  // Clearing milestone (null) is marked unsupported on tea and az; duplicate close is unsupported on non-gh trackers.
  for (const [tracker, repo] of [['tea', 'acme/app'], ['az', 'myorg/myproj']]) {
    const prev = preview(makePlan([{ id: 'm1', issue: 4, kind: 'milestone', milestone: null }], { repo, tracker }), []);
    assert.ok(prev[0].unsupported, `expected unsupported note for ${tracker} milestone: null`);
  }
  for (const [tracker, repo] of [['glab', 'group/proj'], ['tea', 'acme/app'], ['az', 'myorg/myproj'], ['acli', 'PROJ']]) {
    const prev = preview(makePlan([{ id: 'd1', issue: 4, kind: 'close', reason: 'duplicate', duplicateOf: 2 }], { repo, tracker }), []);
    assert.ok(prev[0].unsupported, `expected unsupported note for ${tracker} duplicate close`);
  }
  const azDeferPreview = preview(makePlan([{ id: 'zd1', issue: 4, kind: 'defer' }], { repo: 'myorg/myproj', tracker: 'az' }), []);
  assert.match(azDeferPreview[0].stdin, /merged with live tags: \+deferred/);

  // A Resolved work item is open: the open query returns it, and its close writes.
  {
    let state = 'Resolved';
    const show = () => ({ id: 4, fields: { 'System.Title': 'T', 'System.State': state, 'System.ChangedDate': PLANNED } });
    const azRun = (_, args) => {
      if (args[1] === 'query') return JSON.stringify([show()]);
      if (args[2] === 'update') state = args[args.indexOf('--state') + 1];
      return JSON.stringify(show());
    };
    assert.equal(fetchIssues('myorg/myproj', 'open', azRun, now, { tracker: 'az' }).issues[0].state, 'OPEN');
    const res = runApply(makePlan([{ id: 'r1', issue: 4, kind: 'close', reason: 'completed' }], { repo: 'myorg/myproj', tracker: 'az' }), azRun, [], 'az');
    assert.deepEqual([res.done, state], [['r1'], 'Closed']);
  }

  // Non-gh tracker comment does not trust another author's pre-existing marker comment.
  {
    const spoofedComments = [{ text: '<!-- backlog:p1/c1 -->', createdBy: { uniqueName: 'mallory' }, createdDate: PLANNED }];
    let postedComment = false;
    const spoofRun = (program, args) => {
      if (args[2] === 'show') return JSON.stringify({ id: 4, fields: { 'System.Title': 'T', 'System.State': 'Active', 'System.ChangedDate': PLANNED } });
      if (args[0] === 'devops') return JSON.stringify({ comments: spoofedComments });
      postedComment = true;
      spoofedComments.push({ text: args[args.indexOf('--discussion') + 1], createdBy: { uniqueName: 'me' }, createdDate: '2026-12-01T09:00:02.000Z' });
      return '{}';
    };
    const res = runApply(makePlan([{ id: 'c1', issue: 4, kind: 'comment', body: 'Official note' }], { repo: 'myorg/myproj', tracker: 'az' }), spoofRun, [], 'az');
    assert.equal(postedComment, true);
    assert.deepEqual(res.done, ['c1']);
  }

  // Refreshed a.updatedAt newer than prior log entry on the same issue is honored on retry.
  {
    const { run, writes } = fakeGitHub({ 7: makeIssue({ updatedAt: '2026-12-01T09:05:00.000Z' }) });
    const log = [{ plan: 'p1', repo: 'acme/app', action: 'a1', kind: 'edit', issue: 7, result: 'done', updatedAt: '2026-12-01T09:00:01.000Z', at: '2026-12-01T09:00:02.000Z' }];
    const p = makePlan([
      { id: 'a1', issue: 7, kind: 'edit', body: 'Done', updatedAt: PLANNED },
      { id: 'a2', issue: 7, kind: 'labels', add: ['bug'], updatedAt: '2026-12-01T09:05:00.000Z' },
    ]);
    const res = runApply(p, run, log);
    assert.deepEqual(writes, ['issue edit 7']);
    assert.deepEqual(res.done, ['a2']);
  }

  // Persistence failure in record() does not double-record both done and failed for one action.
  {
    const { run } = fakeGitHub({ 7: makeIssue() });
    let failFirst = true;
    const recorded = [];
    const res = applyPlan(makePlan([{ id: 'a1', issue: 7, kind: 'comment', body: 'x' }]), [], {
      run,
      now,
      record: (e) => {
        if (failFirst) { failFirst = false; throw new Error('ENOSPC'); }
        recorded.push(e);
      },
    });
    assert.deepEqual(res.done, []);
    assert.equal(res.failed.length, 1);
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].result, 'failed');
  }

  const pastedPlan = makePlan([{ id: 'p1', issue: 1, kind: 'comment', body: 'x' }], { tracker: 'pasted' });
  assert.throws(() => runApply(pastedPlan, () => '', [], 'pasted'), /pasted mode has no tracker CLI/);
});

test('panel merges verdict files with strict majority and specCheck scores criteria and confidence', () => {
  const opus = { model: 'opus', verdicts: { 12: { status: 'released', evidence: ['v1.2.0'] }, 3: { status: 'partial' }, 40: { status: 'unknown' } } };
  const gpt = { model: 'gpt', verdicts: { 12: { status: 'released' }, 3: { status: 'not implemented' } } };
  assert.deepEqual(panel([opus, gpt]), [
    { issue: 3, votes: { opus: 'partial', gpt: 'not implemented' }, majority: null, agreement: 1 },
    { issue: 12, votes: { opus: 'released', gpt: 'released' }, majority: 'released', agreement: 2 },
    { issue: 40, votes: { opus: 'unknown' }, majority: null, agreement: 1 },
  ]);
  assert.throws(() => panel([{ model: 'opus', verdicts: {} }, { ...gpt, model: 'opus' }]), /model opus is in another file too/);
  assert.throws(() => panel([opus, { model: 'gpt', verdicts: { 12: { status: 'fixed' } } }]), /issue 12 needs an issue number and a status of/);

  const scores = { goal: 5, checks: 4, scope: 4, context: 5 };
  assert.deepEqual(specCheck({ scores, confidence: 70 }), { rewrite: false, low: [], confidence: 70 });
  assert.deepEqual(specCheck({ scores: { ...scores, checks: 3 }, confidence: 90 }), { rewrite: true, low: ['checks'], confidence: 90 });
  assert.deepEqual(specCheck({ scores, confidence: 65 }), { rewrite: true, low: [], confidence: 65 });
  assert.throws(() => specCheck({ scores: { goal: 5 }, confidence: 90 }), /needs scores of goal, checks, scope, context/);

  withTempDir('backlog-panel-spec-', (dir) => {
    const v1 = join(dir, 'v1.json');
    const v2 = join(dir, 'v2.json');
    const okSpec = join(dir, 'spec-ok.json');
    const lowSpec = join(dir, 'spec-low.json');
    writeFileSync(v1, JSON.stringify(opus));
    writeFileSync(v2, JSON.stringify(gpt));
    writeFileSync(okSpec, JSON.stringify({ scores, confidence: 80 }));
    writeFileSync(lowSpec, JSON.stringify({ scores: { ...scores, scope: 2 }, confidence: 80 }));

    const pr = runCli(SCRIPT, ['panel', v1, v2], { cwd: dir });
    assert.equal(pr.status, 0, pr.stderr);
    assert.equal(JSON.parse(pr.stdout)[1].majority, 'released');

    assert.equal(runCli(SCRIPT, ['spec', okSpec], { cwd: dir }).status, 0);
    assert.equal(runCli(SCRIPT, ['spec', lowSpec], { cwd: dir }).status, 1);
  });
});

test('built-in ready-check validates specs and rejects Size L, missing Check:, em dashes and bare issue numbers', () => {
  const ok = readyCheck(VALID_SPEC);
  assert.equal(ok.ok, true);
  assert.equal(ok.size, 'M');
  assert.equal(ok.doneCount, 2);

  const sizeL = readyCheck(VALID_SPEC.replace('**Size:** M', '**Size:** XL'));
  assert.equal(sizeL.ok, false);

  const dirty = readyCheck([
    '**Goal:** Fix #12 \u2014 should we change the API?',
    '<!-- leftover',
    '**Done when:**',
    '- Missing check item.',
    '**Risk:** medium',
    '**Size:** S',
  ].join('\n'));
  assert.equal(dirty.ok, false);
  assert.ok(dirty.problems.some((p) => p.includes('done[0]: no Check:')));
  assert.ok(dirty.problems.some((p) => p.includes('open question')));
  assert.ok(dirty.problems.some((p) => p.includes('HTML comment')));
  assert.ok(dirty.problems.some((p) => p.includes('em dash')));
  assert.ok(dirty.problems.some((p) => p.includes('#12 names no repository')));

  withTempDir('backlog-ready-', (dir) => {
    const good = join(dir, 'good.md');
    const bad = join(dir, 'bad.md');
    writeFileSync(good, VALID_SPEC);
    writeFileSync(bad, VALID_SPEC.replace('**Size:** M', '**Size:** XL'));
    const rGood = runCli(SCRIPT, ['ready-check', good, '--json'], { cwd: dir });
    assert.equal(rGood.status, 0, rGood.stderr);
    assert.equal(JSON.parse(rGood.stdout).ok, true);
    const rBad = runCli(SCRIPT, ['ready-check', bad], { cwd: dir });
    assert.equal(rBad.status, 1);
  });
});

test('CLI apply hands az a comment of several lines as a file, which a batch file takes on Windows', () => {
  withTempDir('backlog-az-', (root) => {
    initGitRepo(root);
    withTempDir('fake-az-', (bin) => {
      // Answers as az does: a value `@<file>` stands for the text of the file.
      fakeCli(bin, 'az', `const fs = require('node:fs');
const file = require('node:path').join(__dirname, 'comments.json');
const args = process.argv.slice(2).map((arg) => (arg.startsWith('@') ? fs.readFileSync(arg.slice(1), 'utf8') : arg));
const comments = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
const at = args.indexOf('--discussion');
if (at > 0) fs.writeFileSync(file, JSON.stringify([...comments, { text: args[at + 1], createdBy: { uniqueName: 'me' }, createdDate: '2026-12-01T09:00:02.000Z' }]));
console.log(args[2] === 'show'
  ? JSON.stringify({ id: 4, rev: 5, fields: { 'System.Title': 'T', 'System.State': 'Active', 'System.ChangedDate': comments.length ? '2026-12-01T09:00:02.000Z' : '${PLANNED}' } })
  : JSON.stringify({ comments }));`);
      mkdirSync(join(root, '.cedarloom/backlog'), { recursive: true });
      writeFileSync(join(root, '.cedarloom/backlog/ledger.json'), JSON.stringify({ settings: { execution: 'plan-and-apply' } }));
      const plan = { id: 'p1', repo: 'myorg/myproj', tracker: 'az', actions: [{ id: 'z1', issue: 4, updatedAt: PLANNED, approved: true, kind: 'comment', body: '@octo: 100% "done" & closed' }] };
      writeFileSync(join(root, 'plan.json'), JSON.stringify(plan));
      const r = runCli(SCRIPT, ['apply', '--plan', 'plan.json', '--apply'], { cwd: root, pathEnv: bin });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const [comment] = JSON.parse(readFileSync(join(bin, 'comments.json'), 'utf8'));
      assert.equal(comment.text, '@octo: 100% "done" & closed\n\n<!-- backlog:p1/z1 -->');
    });
  });
});

test('CLI apply refuses non-plan-and-apply execution, tracked/symlinked ledgers and escapes control chars', () => {
  withTempDir('backlog-guard-', (root) => {
    const runGit = initGitRepo(root);
    const planFile = join(root, 'plan.json');
    writeFileSync(planFile, JSON.stringify({ id: 'p1', repo: 'acme/app', actions: [] }));

    // Dry run works without ledger.json.
    const dry = runCli(SCRIPT, ['apply', '--plan', planFile], { cwd: root });
    assert.equal(dry.status, 0, dry.stderr);
    assert.equal(JSON.parse(dry.stdout).dryRun, true);

    // --apply refuses missing, autonomous, recurring; allows plan-and-apply.
    for (const [execMode, expectedStatus] of [[null, 1], ['autonomous', 1], ['recurring', 1], ['plan-and-apply', 0]]) {
      mkdirSync(join(root, '.cedarloom/backlog'), { recursive: true });
      if (execMode) writeFileSync(join(root, '.cedarloom/backlog/ledger.json'), JSON.stringify({ settings: { execution: execMode } }));
      const r = runCli(SCRIPT, ['apply', '--plan', planFile, '--apply'], { cwd: root });
      assert.equal(r.status, expectedStatus, r.stderr);
    }

    // Tracked ledger path refused.
    rmSync(join(root, '.cedarloom'), { recursive: true, force: true });
    mkdirSync(join(root, '.CedarLoom/Backlog'), { recursive: true });
    writeFileSync(join(root, '.CedarLoom/Backlog/applied.json'), '{"entries":[]}');
    runGit('add', '-f', '.CedarLoom/Backlog/applied.json');
    const trackedRes = runCli(SCRIPT, ['apply', '--plan', planFile], { cwd: root });
    assert.equal(trackedRes.status, 1);
    assert.match(trackedRes.stderr, /is tracked/);
  });

  // Symlinked .cedarloom refused.
  withTempDir('backlog-link-', (root) => {
    initGitRepo(root);
    const target = mkdtempSync(join(tmpdir(), 'backlog-outside-'));
    try {
      symlinkSync(target, join(root, '.cedarloom'));
      const planFile = join(root, 'plan.json');
      writeFileSync(planFile, JSON.stringify({ id: 'p1', repo: 'acme/app', actions: [] }));
      const res = runCli(SCRIPT, ['apply', '--plan', planFile], { cwd: root });
      assert.equal(res.status, 1);
      assert.match(res.stderr, /is a link/);
    } finally {
      rmSync(target, { recursive: true, force: true });
    }
  });

  // Escapes terminal control and format chars, and line separators.
  const esc = runCli(SCRIPT, ['--x\u001b[2J\u009b\u061c\u202e\u200b\u2028']);
  assert.equal(esc.status, 2);
  assert.doesNotMatch(esc.stderr, /[\u001b\u009b\u061c\u202e\u200b\u2028]/);
  assert.match(esc.stderr, /\\u001b\[2J\\u009b\\u061c\\u202e\\u200b\\u2028/);
});
