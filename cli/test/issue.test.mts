import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { CLI, filing, setup } from './fixtures.mts';

test('cli: issue new files a ready body with the first line as its title and prints its link, and an unready one prints its failures and files nothing', () => {
  const { home, cli, writes } = filing();
  const file = join(home, 'issue.md');
  writeFileSync(file, '# feat: widgets list\r\n\r\n**Goal:** Widgets.\r\n\r\n**Done when:**\r\n- It lists. Check: `node --test test/list.test.mjs`\r\n\r\n**Size:** S\r\n');
  const filed = cli('issue', 'new', 'acme/site', file);
  assert.equal(filed.status, 0, filed.stderr);
  assert.equal(filed.stdout, 'https://github.com/acme/site/issues/41\n');
  const created = [['create', ['acme/site', 'feat: widgets list', [], '**Goal:** Widgets.\n\n**Done when:**\n- It lists. Check: `node --test test/list.test.mjs`\n\n**Size:** S']]];
  assert.deepEqual(writes(), created);
  writeFileSync(file, 'feat: widgets\n\n**Goal:** Widgets.\n\n**Size:** XL\n');
  const refused = cli('issue', 'new', 'acme/site', file);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /size: XL, not S, M or L/);
  assert.match(refused.stderr, /done: 0 items, not 1 to 6/);
  assert.deepEqual(writes(), created);
});

test('cli: issue new --idea files the whole text under its shortened first line, and --plan labels it for planning in work mode maintain', () => {
  const { cli, writes } = filing();
  const idea = `Let people sort the widgets list by name, by date and by owner, and remember the choice\r\n\r\nMaybe per user?\n`;
  const body = 'Let people sort the widgets list by name, by date and by owner, and remember the choice\n\nMaybe per user?';
  const created = ['create', ['acme/site', 'Let people sort the widgets list by name, by date and by owner, and remember...', [], body]];
  const rough = cli('issue', 'new', 'acme/site', '--idea', idea);
  assert.equal(rough.status, 0, rough.stderr);
  assert.equal(rough.stdout, 'https://github.com/acme/site/issues/41\n');
  assert.deepEqual(writes(), [created]);
  const planned = cli('issue', 'new', 'acme/site', '--idea', idea, '--plan');
  assert.equal(planned.status, 0, planned.stderr);
  assert.match(planned.stdout, /^https:\/\/github\.com\/acme\/site\/issues\/41\nacme\/site#41: labelled cl:refine\nwatcher: /);
  assert.deepEqual(writes(), [created, created, ['addLabel', ['acme/site', 41, 'cl:refine']]]);
});

test('cli: issue new --idea --plan files nothing where planning cannot start, and names a filed issue whose label failed as unplanned', () => {
  for (const [options, repo, reason] of [
    [{}, 'acme/other', /acme\/other is not watched/],
    [{ refine: false }, 'acme/site', /the default trigger refine is off for acme\/site/],
    [{ entry: { workMode: 'off' } }, 'acme/site', /acme\/site is in work mode off/],
    [{ entry: { path: '/srv/site', watched: false } }, 'acme/site', /acme\/site is not watched/],
  ] as [Parameters<typeof filing>[0], string, RegExp][]) {
    const { cli, writes } = filing(options);
    const refused = cli('issue', 'new', repo, '--idea', 'Sort the widgets', '--plan');
    assert.equal(refused.status, 1, String(reason));
    assert.match(refused.stderr, reason);
    assert.deepEqual(writes(), [], String(reason));
  }
  const { cli } = filing({ filed: 14 });
  const unplanned = cli('issue', 'new', 'acme/site', '--idea', 'Sort the widgets', '--plan');
  assert.equal(unplanned.status, 1);
  assert.equal(unplanned.stdout, 'https://github.com/acme/site/issues/14\n');
  assert.match(unplanned.stderr, /https:\/\/github\.com\/acme\/site\/issues\/14: filed but unplanned/);
});

test('cli: issue new on GitLab refuses a ready body with a quick action the guard keeps from a session, before any request', () => {
  const { home, cli } = setup(JSON.stringify({ providers: { issues: 'gitlab' } }));
  const file = join(home, 'issue.md');
  const filed = (line: string) => {
    writeFileSync(file, `feat: widgets\n\n**Goal:** Widgets.\n\n**Done when:**\n- It lists. Check: \`true\`\n\n**Size:** S\n\n${line}\n`);
    return cli.env({ GITLAB_HOST: 'http://127.0.0.1:1', GITLAB_TOKEN: 'test-token' })('issue', 'new', 'acme/site', file);
  };
  const refused = filed('/label ~"cl:removal-ok"');
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /refused by guard: .*\[gitlab-owner-label\]/);
  // Without one the call reaches the host, which is not there.
  const sent = filed('/label ~bug');
  assert.equal(sent.status, 1);
  assert.doesNotMatch(sent.stderr, /refused by guard/);
});

test('cli: kaizen improve, ready-check and issue view, edit, split and block forward their arguments and exit codes', () => {
  const { home, env, cli } = setup(JSON.stringify({ features: { kaizen: false } }));

  const kOff = cli('kaizen', 'improve', 'read');
  assert.equal(kOff.status, 1);
  assert.match(kOff.stderr, /features\.kaizen is off/);

  const git = (dir: string, ...args: string[]) => { const r = spawnSync('git', ['-C', dir, ...args], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  const seed = join(home, 'seed');
  mkdirSync(seed);
  git(seed, 'init', '-q', '-b', 'main');
  writeFileSync(join(seed, 'README.md'), '# Repo\n');
  git(seed, 'add', '-A');
  git(seed, '-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'init');
  const clone = join(home, 'clone');
  git(home, 'clone', '-q', seed, clone);
  const alreadyGreen = join(home, 'green.md');
  writeFileSync(alreadyGreen, '**Goal:** Already done.\n\n**Done when:**\n- Always passes. Check: `true`\n\n**Size:** S\n');
  const redFail = spawnSync(process.execPath, [CLI, 'ready-check', alreadyGreen, '--red-first'], { cwd: clone, env, encoding: 'utf8' });
  assert.equal(redFail.status, 1);
  assert.match(redFail.stderr, /every check already passes/);

  // issue view|edit|split|block via mock gh on PATH (default github IssueProvider).
  const bin = join(home, 'bin');
  const log = join(home, 'gh-calls.jsonl');
  mkdirSync(bin);
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const input = args.includes('-') ? readFileSync(0, 'utf8') : '';
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, input }) + '\\n');
if (args[0] === 'issue' && args[1] === 'view' && args[2] === '12') {
  console.log(JSON.stringify({ state: 'OPEN', stateReason: null, title: 'Bridge issue', body: 'Details', labels: [{ name: 'bug' }], milestone: { title: 'v1' }, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z' }));
} else if (args[0] === 'api' && args[1] === 'repos/acme/site/issues/12/comments') {
  console.log(JSON.stringify({ author: 'alice', association: 'MEMBER', body: 'Looks good', at: '2026-12-02T01:00:00Z', url: 'https://github.com/acme/site/issues/12#issuecomment-1' }));
} else if (args[0] === 'api' && args[1] === 'repos/acme/site/issues/12/dependencies/blocked_by') {
  console.log(JSON.stringify({ repo: 'acme/site', number: 10, state: 'OPEN' }));
} else if (args[0] === 'issue' && args[1] === 'edit') {
  process.exit(0);
} else if (args[0] === 'issue' && args[1] === 'create') {
  const title = args[args.indexOf('--title') + 1];
  const n = title === 'Part 1' ? 51 : 52;
  console.log('https://github.com/acme/site/issues/' + n);
} else if (args[0] === 'api' && /^repos\\/acme\\/site\\/issues\\/(\\d+)$/.test(args[1])) {
  const n = args[1].split('/').pop();
  console.log('10' + n);
} else if (args[0] === 'api' && args[1] === '-X' && (args[2] === 'POST' || args[2] === 'DELETE')) {
  process.exit(0);
} else {
  console.error('unexpected gh call: ' + args.join(' '));
  process.exit(1);
}
`, { mode: 0o755 });
  const ghCli = cli.env({ PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}` });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

  const viewed = ghCli('issue', 'view', 'acme/site#12', '--json');
  assert.equal(viewed.status, 0, viewed.stderr);
  assert.deepEqual(JSON.parse(viewed.stdout), {
    provider: 'github',
    repo: 'acme/site',
    number: 12,
    ref: 'acme/site#12',
    state: 'OPEN',
    stateReason: null,
    title: 'Bridge issue',
    body: 'Details',
    labels: ['bug'],
    milestone: 'v1',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-02T00:00:00Z',
    comments: [{ author: 'alice', association: 'MEMBER', body: 'Looks good', editors: [], at: '2026-12-02T01:00:00Z', url: 'https://github.com/acme/site/issues/12#issuecomment-1' }],
    blockers: [{ repo: 'acme/site', number: 10, state: 'OPEN' }],
  });

  const bodyFile = join(home, 'edit-body.md');
  writeFileSync(bodyFile, 'Updated body');
  const edited = ghCli('issue', 'edit', 'acme/site#12', '--title', 'New title', '--body-file', bodyFile, '--add-label', 'enhancement', '--remove-label', 'bug', '--milestone', 'v2', '--json');
  assert.equal(edited.status, 0, edited.stderr);
  assert.deepEqual(JSON.parse(edited.stdout), { provider: 'github', repo: 'acme/site', number: 12, ref: 'acme/site#12', updated: ['title', 'body', 'addLabels', 'removeLabels', 'milestone'] });
  const editCall = calls().at(-1);
  assert.deepEqual(editCall.args, ['issue', 'edit', '12', '-R', 'acme/site', '--title', 'New title', '--add-label', 'enhancement', '--remove-label', 'bug', '--milestone', 'v2', '--body-file', '-']);
  assert.equal(editCall.input, 'Updated body');

  const beforeRefused = calls().length;
  const refusedLabel = ghCli('issue', 'edit', 'acme/site#12', '--add-label', ' cl:removal-ok ');
  assert.equal(refusedLabel.status, 2);
  assert.match(refusedLabel.stderr, /owner-only label/);
  assert.equal(calls().length, beforeRefused);

  const part1 = join(home, 'part1.md');
  const part2 = join(home, 'part2.md');
  writeFileSync(part1, '# Part 1\n\nBody 1\n');
  writeFileSync(part2, '# Part 2\n\nBody 2\n');
  const split = ghCli('issue', 'split', 'acme/site#12', part1, part2, '--chain', '--block-parent', '--label', 'area:cli', '--json');
  assert.equal(split.status, 0, split.stderr);
  assert.deepEqual(JSON.parse(split.stdout), {
    provider: 'github',
    parent: { repo: 'acme/site', number: 12, ref: 'acme/site#12' },
    created: [
      { repo: 'acme/site', number: 51, ref: 'acme/site#51', title: 'Part 1', url: 'https://github.com/acme/site/issues/51' },
      { repo: 'acme/site', number: 52, ref: 'acme/site#52', title: 'Part 2', url: 'https://github.com/acme/site/issues/52' },
    ],
    blockedBy: [
      { repo: 'acme/site', number: 52, blocker: 'acme/site#51' },
      { repo: 'acme/site', number: 12, blocker: 'acme/site#51' },
      { repo: 'acme/site', number: 12, blocker: 'acme/site#52' },
    ],
  });

  const blocked = ghCli('issue', 'block', 'acme/site#12', 'acme/site#10', '--json');
  assert.equal(blocked.status, 0, blocked.stderr);
  assert.deepEqual(JSON.parse(blocked.stdout), {
    provider: 'github',
    repo: 'acme/site',
    number: 12,
    ref: 'acme/site#12',
    blocker: { repo: 'acme/site', number: 10, ref: 'acme/site#10', id: '1010' },
    removed: false,
  });
  assert.deepEqual(calls().at(-1).args, ['api', '-X', 'POST', 'repos/acme/site/issues/12/dependencies/blocked_by', '-F', 'issue_id=1010']);

  const unblocked = ghCli('issue', 'block', 'acme/site#12', '10', '--remove', '--json');
  assert.equal(unblocked.status, 0, unblocked.stderr);
  assert.equal(JSON.parse(unblocked.stdout).removed, true);
  assert.deepEqual(calls().at(-1).args, ['api', '-X', 'DELETE', 'repos/acme/site/issues/12/dependencies/blocked_by/1010']);

});

test('cli: skill bridges route issue commands through a configured non-GitHub IssueProvider', async () => {
  const requests: { method: string | undefined; url: string | undefined; body: unknown }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null });
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'GET' && req.url === '/api/v1/repos/acme/app/issues/7') {
        res.end(JSON.stringify({ id: 700, number: 7, title: 'Gitea task', body: 'From Gitea', state: 'open', labels: [{ id: 1, name: 'triaged' }], milestone: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-02T00:00:00Z' }));
      } else if (req.method === 'GET' && req.url?.startsWith('/api/v1/repos/acme/app/issues/7/comments')) {
        res.end(JSON.stringify([]));
      } else if (req.method === 'GET' && req.url?.startsWith('/api/v1/repos/acme/app/issues/7/dependencies')) {
        res.end(JSON.stringify([]));
      } else if (req.method === 'GET' && req.url === '/api/v1/repos/acme/app/issues/5') {
        res.end(JSON.stringify({ id: 500, number: 5, title: 'Blocker', body: '', state: 'open', labels: [], milestone: null, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }));
      } else if (req.method === 'PATCH' && req.url === '/api/v1/repos/acme/app/issues/7') {
        res.end(JSON.stringify({ id: 700, number: 7 }));
      } else if (req.method === 'POST' && req.url === '/api/v1/repos/acme/app/issues/7/dependencies') {
        res.end(JSON.stringify({ id: 500, number: 5 }));
      } else {
        res.statusCode = 404;
        res.end(JSON.stringify({ message: 'not found' }));
      }
    });
  });
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address() as AddressInfo;
  const { home, env } = setup(JSON.stringify({ providers: { issues: 'gitea' } }));
  const runAsync = (...args: string[]) => new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd: home,
      env: { ...env, PATH: '', GITEA_HOST: `http://127.0.0.1:${port}`, GITEA_TOKEN: 'test-token' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (status) => done({ status, stdout, stderr }));
  });
  try {
    const view = await runAsync('issue', 'view', 'acme/app#7', '--json');
    assert.equal(view.status, 0, view.stderr);
    const doc = JSON.parse(view.stdout);
    assert.equal(doc.provider, 'gitea');
    assert.equal(doc.title, 'Gitea task');
    assert.deepEqual(doc.labels, ['triaged']);

    const edit = await runAsync('issue', 'edit', 'acme/app#7', '--title', 'Renamed', '--json');
    assert.equal(edit.status, 0, edit.stderr);
    assert.equal(JSON.parse(edit.stdout).provider, 'gitea');
    assert.deepEqual(requests.find((r) => r.method === 'PATCH')?.body, { title: 'Renamed' });

    const block = await runAsync('issue', 'block', 'acme/app#7', '5', '--json');
    assert.equal(block.status, 0, block.stderr);
    assert.equal(JSON.parse(block.stdout).blocker.ref, 'acme/app#5');
    assert.deepEqual(requests.find((r) => r.method === 'POST')?.body, { owner: 'acme', repo: 'app', index: 5 });
  } finally {
    await new Promise((done) => server.close(done));
  }
});
