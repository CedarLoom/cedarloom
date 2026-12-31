import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { holding } from '@cedarloom/config/guard-names';
import { BadInput, numberFromUrl, parseBlockerRef, parseIssueFile, parseRef, runIssue } from '../src/tracker/issue.mts';

const CALL = fileURLToPath(new URL('../src/call.mts', import.meta.url));
const GUARD = fileURLToPath(new URL('../../../plugins/cedarloom/hooks/guard/guard.mts', import.meta.url));

test('issue cli: parseRef and parseBlockerRef accept all provider reference shapes and refuse invalid refs', () => {
  assert.deepEqual(parseRef('acme/site#42'), { repo: 'acme/site', number: 42, keyForm: false });
  assert.deepEqual(parseRef('group/sub/project#7'), { repo: 'group/sub/project', number: 7, keyForm: false });
  assert.deepEqual(parseRef('org/proj/repo#99'), { repo: 'org/proj/repo', number: 99, keyForm: false });
  assert.deepEqual(parseRef('ENG-15'), { repo: 'ENG', number: 15, keyForm: true });
  assert.deepEqual(parseRef('PROJ_1-3'), { repo: 'PROJ_1', number: 3, keyForm: true });
  assert.deepEqual(parseBlockerRef('10', 'ENG', true), { repo: 'ENG', number: 10, keyForm: true });
  assert.deepEqual(parseBlockerRef('other/repo#8', 'acme/site', false), { repo: 'other/repo', number: 8, keyForm: false });
  for (const bad of ['', 'acme/site', 'acme/site#0', 'acme/site#-1', '../evil#1', 'acme/site.git#5', '123-4', 'a/b/..#2']) {
    assert.throws(() => parseRef(bad), BadInput, bad);
  }
});

test('issue cli: numberFromUrl extracts issue numbers across all 7 provider URL formats', () => {
  assert.equal(numberFromUrl('https://github.com/acme/site/issues/43', 'acme/site'), 43);
  assert.equal(numberFromUrl('https://gitlab.com/group/sub/project/-/issues/44', 'group/sub/project'), 44);
  assert.equal(numberFromUrl('https://git.example/acme/site/issues/45', 'acme/site'), 45);
  assert.equal(numberFromUrl('https://dev.azure.com/org/proj/_workitems/edit/46', 'org/proj/repo'), 46);
  assert.equal(numberFromUrl('https://acme.atlassian.net/browse/PROJ-47', 'PROJ'), 47);
  assert.equal(numberFromUrl('https://linear.app/eng-1/issue/ENG-48/fix-auth-timeout', 'ENG'), 48);
  assert.equal(numberFromUrl('not-a-url', 'acme/site'), null);
});

test('issue cli: runIssue enforces guard rules, owner labels, split parent check and terminal-safe view', () => {
  const calls = [];
  const makeProvider = (name, existing = { labels: [{ name: 'bug' }], body: 'Line 1\rLine 2' }) => () => ({
    name,
    issues: {
      view: (repo, n) => { calls.push(['view', repo, n]); return { state: 'OPEN', stateReason: null, title: 'T', body: existing.body, labels: existing.labels, milestone: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }; },
      comments: (repo, n) => { calls.push(['comments', repo, n]); return []; },
      blockers: (repo, n) => { calls.push(['blockers', repo, n]); return [{ repo: 'ENG', number: 2, state: 'OPEN', stateReason: null }]; },
      edit: (...args) => { calls.push(['edit', ...args]); },
      create: (repo, title, labels, body) => { calls.push(['create', repo, title, labels, body]); return `https://linear.app/acme/issue/${repo}-${100 + calls.length}/slug`; },
      id: (repo, n) => {
        calls.push(['id', repo, n]);
        if (n === 999) throw new Error('HTTP 404: Not Found');
        return `uuid-${repo}-${n}`;
      },
      addBlocker: (...args) => { calls.push(['addBlocker', ...args]); },
      removeBlocker: (...args) => { calls.push(['removeBlocker', ...args]); },
    },
  });

  const owners = { removalOk: ['cl:removal-ok'], planAccepted: ['cl:plan-accepted'], uncapped: ['cl:uncapped'], hooksOk: ['cl:hooks-ok'] };
  const guarded = { guard: true, passes: () => false, owners };
  const linear = makeProvider('linear');
  const dir = mkdtempSync(join(tmpdir(), 'issue-cli-'));
  try {
    // Owner-only labels refused even with whitespace or Azure semicolon separator.
    for (const badLabel of ['cl:removal-ok', ' cl:removal-ok ', 'cl:plan-accepted', 'cl:uncapped', 'bug; cl:removal-ok', 'a,b']) {
      assert.throws(() => runIssue(['edit', 'ENG-5', '--add-label', badLabel], { provider: linear, guardPolicy: guarded }), BadInput, badLabel);
    }
    assert.throws(() => runIssue(['edit', 'ENG-5', '--body', 'a', '--body-file', 'b'], { provider: linear, guardPolicy: guarded }), BadInput);
    assert.throws(() => runIssue(['edit', 'ENG-5'], { provider: linear, guardPolicy: guarded }), BadInput);
    assert.throws(() => runIssue(['block', 'ENG-5', 'ENG-5'], { provider: linear, guardPolicy: guarded }), BadInput);
    assert.throws(() => runIssue(['block', 'ENG-5', '5'], { provider: linear, guardPolicy: guarded }), BadInput);

    // Without the old text kept by the tracker, a body edit needs autonomy.actions.removals, and is then recorded.
    const jira = makeProvider('jira');
    assert.throws(() => runIssue(['edit', 'ENG-5', '--body', 'Updated'], { provider: jira, guardPolicy: guarded }), BadInput);
    assert.equal(calls.length, 0);
    const removed = [];
    assert.equal(runIssue(['edit', 'ENG-5', '--body', 'Updated'], { provider: jira, guardPolicy: { ...guarded, passes: (action) => action === 'removals', removed: (...args) => removed.push(args) }, print: () => {} }), 0);
    assert.deepEqual(removed.map(([repo, number]) => [repo, number]), [['ENG', 5]]);

    // With it, the edit passes and what changes is recorded.
    const critical = '**Done when:**\n- A. Check: `a`\n- B. Check: `b`\n\n**Risk:** critical\n';
    for (const [name, ref] of [['github', 'acme/site#1'], ['gitea', 'acme/site#1'], ['forgejo', 'acme/site#1'], ['linear', 'ENG-1']]) {
      const edited = [];
      const policy = { ...guarded, edited: (...args) => edited.push(args) };
      const provider = makeProvider(name, { labels: [], body: critical });
      assert.equal(runIssue(['edit', ref, '--body', '**Done when:**\n- A. Check: `a`\n\n**Risk:** critical\n'], { provider, guardPolicy: policy, print: () => {} }), 0, name);
      assert.equal(edited.length, 1, name);
      assert.match(edited[0][2], /Done when items gone: "B\."$/, name);
    }

    // The line that marks another service's text stays, on every tracker and with removals passed.
    for (const [name, ref] of [['github', 'acme/site#1'], ['gitlab', 'acme/site#1'], ['jira', 'ENG-1']]) {
      const provider = makeProvider(name, { labels: [], body: 'Old\n\n<!-- cedarloom: outside -->' }), before = calls.length;
      const edit = (body) => runIssue(['edit', ref, '--body', body], { provider, guardPolicy: { ...guarded, passes: (action) => action === 'removals' }, print: () => {} });
      assert.throws(() => edit('New'), /\[outside-line\]$/, name);
      assert.equal(calls.slice(before).some(([call]) => call === 'edit'), false, name);
      assert.equal(edit('New\n\n<!-- cedarloom: outside -->'), 0, name);
    }

    // GitLab quick actions refused on both edit (even with autonomy.actions.removals passing for owner labels) and split.
    const gitlab = makeProvider('gitlab');
    assert.throws(() => runIssue(['edit', 'acme/app#1', '--body', 'Hello\n/label ~"cl:plan-accepted"'], { provider: gitlab, guardPolicy: { guard: true, passes: (action) => action === 'removals', owners } }), BadInput);
    const glDraft = join(dir, 'gl.md');
    writeFileSync(glDraft, '# Split\n\n/duplicate #2\n');
    assert.throws(() => runIssue(['split', 'acme/app#1', glDraft], { provider: gitlab, guardPolicy: guarded }), BadInput);

    // Split validates drafts and parent existence before creating any issue.
    const good = join(dir, 'part1.md');
    const bad = join(dir, 'part2.md');
    writeFileSync(good, '# First split\n\nBody one\n');
    writeFileSync(bad, '\n\nNo title here\n');
    const beforeBadSplit = calls.length;
    assert.throws(() => runIssue(['split', 'ENG-5', good, bad], { provider: linear, guardPolicy: guarded }), BadInput);
    assert.equal(calls.length, beforeBadSplit);

    const beforeMissingParent = calls.length;
    assert.throws(() => runIssue(['split', 'ENG-999', good], { provider: linear, guardPolicy: guarded }), /HTTP 404/);
    assert.deepEqual(calls.slice(beforeMissingParent), [['id', 'ENG', 999]]);

    assert.deepEqual(parseIssueFile('# Title\r\n\r\nLine 1\r\n', 'x.md'), { title: 'Title', body: 'Line 1' });

    // Plain-text view uses keyForm for blockers and strips standalone CR from body.
    const plainOut = [];
    assert.equal(runIssue(['view', 'ENG-5'], { provider: linear, guardPolicy: guarded, print: (line) => plainOut.push(line) }), 0);
    assert.match(plainOut[0], /blockers: ENG-2 \(OPEN\)/);
    assert.equal(plainOut[0].includes('\r'), false);

    // A format character and a line separator of the body are \u escapes in JSON; the plain view leaves out the one and breaks the line at the other.
    const seen = [];
    for (const flags of [['--json'], []]) runIssue(['view', 'o/r#5', ...flags], { provider: makeProvider('github', { labels: [], body: 'a\u200bb\u{e0041}\u2028c' }), guardPolicy: guarded, print: (line) => seen.push(line) });
    assert.match(seen[0], /"body": "a\\u200bb\\udb40\\udc41\\u2028c"/);
    assert.match(seen[1], /\nab\nc$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('issue cli: a guard rule the config switches off or lets pass does not hold here, and one that asks and each other one do', () => {
  const home = mkdtempSync(join(tmpdir(), 'issue-cli-rules-')), edits = [];
  mkdirSync(join(home, 'cedarloom'));
  const set = (fields, ...ids) => writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), JSON.stringify({ guard: { rules: Object.fromEntries(ids.map((id) => [id, fields])) } }));
  const off = (...ids) => set({ enabled: false }, ...ids);
  const env = { ...process.env, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home };
  const issue = { state: 'OPEN', stateReason: null, title: 'T', body: 'Body', labels: [], milestone: null, createdAt: '', updatedAt: '' };
  const edit = (name, ...args) => runIssue(['edit', 'o/r#5', ...args], { provider: () => ({ name, session: 'cl:session', issues: { view: () => issue, edit: (...call) => { edits.push(call.slice(0, 2)); } } }), env, cwd: home, print: () => {} });
  try {
    off('cedarloom-owner-label', 'jira-body');
    assert.equal(edit('github', '--add-label', 'cl:uncapped'), 0);
    assert.equal(edit('jira', '--body', 'New'), 0);
    assert.equal(edits.length, 2);
    assert.throws(() => edit('github', '--add-label', 'cl:ready-for-agent'), /\[cedarloom-ready\]/);
    assert.throws(() => edit('azure', '--body', 'New'), /\[azure-body\]/);
    assert.equal(edits.length, 2);
    off('cedarloom-ready');
    assert.equal(edit('github', '--add-label', 'cl:ready-for-agent'), 0);
    set({ action: 'allow' }, 'cedarloom-owner-label');
    assert.equal(edit('github', '--add-label', 'cl:uncapped'), 0);
    set({ action: 'ask' }, 'cedarloom-owner-label');
    assert.throws(() => edit('github', '--add-label', 'cl:uncapped'), /\[cedarloom-owner-label\]/);
  } finally {
    holding(() => true);
    rmSync(home, { recursive: true, force: true });
  }
});

test('issue cli: with the guard off in the user config, beside a lock the checks hold unless the locked settings switch it off too', () => {
  const home = mkdtempSync(join(tmpdir(), 'issue-cli-lock-')), lock = join(home, 'guard.json');
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), '{"features":{"guard":false}}');
  const env = { ...process.env, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home };
  const issue = { state: 'OPEN', stateReason: null, title: 'T', body: 'Body', labels: [], milestone: null, createdAt: '', updatedAt: '' };
  const edit = (more, ...args) => runIssue(['edit', 'o/r#5', ...(args.length ? args : ['--body', '/merge'])], { provider: () => ({ name: 'gitlab', session: 'cl:session', issues: { view: () => issue, edit: () => {} } }), env, cwd: home, print: () => {}, ...more });
  try {
    assert.equal(edit({}), 0);
    for (const settings of [null, '{}', '{"features":{"guard":true}}', '{"features":{"guard":false},"other":1}']) {
      if (settings !== null) writeFileSync(lock, settings);
      assert.throws(() => edit({ lock }), /refused by guard/, String(settings));
    }
    writeFileSync(lock, '{"features":{"guard":false}}');
    assert.equal(edit({ lock }), 0);
    // With the user config refused no name of a label is known, so the ready label's check refuses each while another rule is off.
    writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), '{"nokey":1}');
    writeFileSync(lock, '{"guard":{"rules":{"cedarloom-owner-label":{"enabled":false}}}}');
    assert.throws(() => edit({ lock }, '--add-label', 'cl:ready-for-agent'), /\[cedarloom-ready\]/);
  } finally {
    holding(() => true);
    rmSync(home, { recursive: true, force: true });
  }
});

test('call: a comment on a GitLab issue, as cedarloom answer posts it, is refused with a quick action the guard keeps from a session', () => {
  const home = mkdtempSync(join(tmpdir(), 'issue-call-'));
  mkdirSync(join(home, 'cedarloom'));
  writeFileSync(join(home, 'cedarloom', 'cedarloom.json'), '{"providers":{"issues":"gitlab"}}');
  const comment = (body) => {
    const r = spawnSync(process.execPath, [CALL, 'issues', 'comment'], { cwd: home, encoding: 'utf8', input: JSON.stringify([{ repo: 'o/r', args: ['o/r', 5, body] }]), env: { ...process.env, XDG_CONFIG_HOME: home, XDG_STATE_HOME: home, GITLAB_HOST: 'http://127.0.0.1:1', GITLAB_TOKEN: 'test-token' } });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout)[0].error;
  };
  try {
    assert.match(comment('A\n\n/merge'), /refused by guard: .*\[gitlab-merge\]/);
    assert.doesNotMatch(comment('A. go ahead'), /refused by guard/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('issue cli: the ready label passes where autonomy.actions.ready answers other than ask at the issue\'s class', () => {
  const issues = { 5: ['cl:risk:medium'], 6: ['cl:risk:critical'] };
  const provider = () => ({ name: 'github', issues: { view: (repo, n) => ({ state: 'OPEN', stateReason: null, title: 'T', body: '**Done when:**\n- A. Check: `a`\n\n**Risk:** critical\n', labels: (issues[n] ?? []).map((name) => ({ name })), milestone: null, createdAt: '', updatedAt: '' }), edit: () => {}, create: () => 'https://github.com/o/r/issues/9', id: () => 'id' } });
  const owners = { removalOk: [], planAccepted: [], uncapped: [], hooksOk: [], ready: ['cl:ready-for-agent'], model: [], effort: [], vendor: [], risk: ['cl:risk'] };
  const seen = [];
  const policy = { guard: true, passes: () => false, owners, ready: (thing, risk) => { seen.push([thing, risk]); return { answer: risk === 'critical' ? 'ask' : 'notify', level: 'critical' }; } };
  const state = mkdtempSync(join(tmpdir(), 'issue-cli-ready-'));
  const env = { ...process.env, XDG_STATE_HOME: state };
  try {
    const recorded = () => { try { return readFileSync(join(state, 'cedarloom', 'watcher', 'choices.jsonl'), 'utf8').split('\n').filter(Boolean).length; } catch { return 0; } };
    assert.equal(runIssue(['edit', 'o/r#5', '--add-label', 'cl:ready-for-agent'], { provider, guardPolicy: policy, env, print: () => {} }), 0);
    assert.deepEqual(seen, [[{ repo: 'o/r', label: ['cl:risk:medium'] }, 'medium']]);
    assert.equal(recorded(), 1);
    // The labels of one call are judged together.
    for (const labels of [['cl:ready-for-agent', 'cl:risk:critical'], ['cl:risk:critical', 'cl:ready-for-agent']]) assert.throws(() => runIssue(['edit', 'o/r#5', ...labels.flatMap((l) => ['--add-label', l])], { provider, guardPolicy: policy, env }), /refused by guard: the ready label needs autonomy\.actions\.ready/);
    // A pass is recorded once, after the command's other checks: a refused body edit leaves none.
    assert.throws(() => runIssue(['edit', 'o/r#5', '--add-label', 'cl:ready-for-agent', '--body', 'x'], { provider: () => ({ ...provider(), name: 'jira' }), guardPolicy: policy, env }), BadInput);
    assert.equal(recorded(), 1);
    assert.throws(() => runIssue(['edit', 'o/r#6', '--add-label', 'cl:ready-for-agent'], { provider, guardPolicy: policy, env }), /refused by guard: the ready label needs autonomy\.actions\.ready/);
    assert.throws(() => runIssue(['edit', 'o/r#7', '--add-label', 'cl:ready-for-agent'], { provider, guardPolicy: policy, env }), /refused by guard/);
    const file = join(state, 'a.md');
    writeFileSync(file, '# Part\n\nBody\n');
    assert.throws(() => runIssue(['split', 'o/r#5', file, '--label', 'cl:ready-for-agent'], { provider, guardPolicy: policy, env }), /refused by guard/);
    // Without a ready policy the label asks.
    assert.throws(() => runIssue(['edit', 'o/r#5', '--add-label', 'cl:ready-for-agent'], { provider, guardPolicy: { ...policy, ready: undefined }, env }), /refused by guard/);
    assert.equal(runIssue(['edit', 'o/r#5', '--add-label', 'bug'], { provider, guardPolicy: { ...policy, ready: undefined }, env, print: () => {} }), 0);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});

test('guard: PreToolUse refuses owner-only labels on cedarloom issue edit and split', () => {
  const runGuard = (command) => {
    const out = spawnSync(process.execPath, [GUARD], {
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: process.cwd() }),
      encoding: 'utf8',
    });
    assert.equal(out.status, 0, out.stderr);
    return out.stdout.trim() ? JSON.parse(out.stdout) : {};
  };
  const deniedEdit = runGuard('cedarloom issue edit acme/site#1 --add-label " cl:removal-ok "');
  assert.equal(deniedEdit.hookSpecificOutput?.permissionDecision, 'deny');
  const deniedSplit = runGuard('cedarloom issue split acme/site#1 a.md --label "bug;cl:plan-accepted"');
  assert.equal(deniedSplit.hookSpecificOutput?.permissionDecision, 'deny');
  const allowedEdit = runGuard('cedarloom issue edit acme/site#1 --add-label bug');
  assert.equal(allowedEdit.hookSpecificOutput?.permissionDecision, undefined);
  // A risk label: a session adds one and removes none.
  for (const command of ['cedarloom issue edit acme/site#1 --remove-label CL:Risk:Critical']) assert.equal(runGuard(command).hookSpecificOutput?.permissionDecision, 'deny', command);
  for (const command of ['cedarloom issue edit acme/site#1 --add-label cl:risk:medium', 'cedarloom issue edit acme/site#1 --remove-label bug']) assert.equal(runGuard(command).hookSpecificOutput?.permissionDecision, undefined, command);
});

// A tracker of issues in memory: each issue its labels and comments in post order, a comment's time the one the test sets.
const tracker = (issues) => {
  let clock = '2026-12-01T10:00:00Z';
  const comments = (_repo, n) => issues[n].comments;
  return {
    at: (time) => { clock = time; },
    provider: () => ({
      name: 'gitea',
      session: 'cl:session',
      claims: (post) => post.author === 'me',
      issues: {
        view: (_repo, n) => ({ state: 'OPEN', stateReason: null, title: 'T', body: '', labels: issues[n].labels.map((name) => ({ name })), milestone: null, createdAt: clock, updatedAt: clock }),
        comments,
        events: (_repo, n) => issues[n].labeledAt === undefined ? [] : [{ event: 'labeled', label: 'cl:session', actor: null, at: issues[n].labeledAt }],
        list: (_repo, filter) => Object.entries(issues).filter(([, i]) => i.labels.includes(filter.label)).map(([number]) => ({ number: Number(number) })),
        addLabel: (_repo, n, name) => { issues[n].labels.push(name); issues[n].labeledAt = clock; },
        removeLabel: (_repo, n, name) => { issues[n].labels = issues[n].labels.filter((l) => l !== name); },
        comment: (_repo, n, body) => { issues[n].comments.push({ author: 'me', body, at: clock }); return 'link'; },
      },
    }),
  };
};
const guardless = { guard: false, passes: () => false, owners: null };

test('issue cli: claim heartbeat sets the label and the owner comment, and a second claim posts a newer one', () => {
  const issues = { 7: { labels: [], comments: [] } };
  const t = tracker(issues);
  const run = (args, time) => runIssue(args, { provider: t.provider, guardPolicy: guardless, print: () => {}, now: () => new Date(time) });
  t.at('2026-12-01T10:00:00Z');
  run(['claim', 'acme/site#7', '--owner', 'alice'], '2026-12-01T10:00:00Z');
  assert.deepEqual(issues[7].labels, ['cl:session']);
  assert.equal(issues[7].comments.length, 1);
  assert.match(issues[7].comments[0].body, /^CedarLoom claim by `alice` at 2026-12-01T10:00:00\.000Z\./);
  t.at('2026-12-01T11:00:00Z');
  run(['claim', 'acme/site#7', '--owner', 'alice'], '2026-12-01T11:00:00Z');
  assert.deepEqual(issues[7].labels, ['cl:session']);
  assert.equal(issues[7].comments.length, 2);
  assert.equal(issues[7].comments[1].at, '2026-12-01T11:00:00Z');
  assert.match(issues[7].comments[1].body, /at 2026-12-01T11:00:00\.000Z\./);
  // Another owner, and a claim the watcher holds with no owner comment, are refused.
  assert.throws(() => run(['claim', 'acme/site#7', '--owner', 'bob'], '2026-12-01T11:05:00Z'), BadInput);
  issues[8] = { labels: ['cl:session'], labeledAt: '2026-12-01T09:00:00Z', comments: [] };
  assert.throws(() => run(['claim', 'acme/site#8', '--owner', 'alice'], '2026-12-01T11:05:00Z'), BadInput);
  assert.throws(() => run(['claim', 'acme/site#7', '--owner', 'a`b'], '2026-12-01T11:05:00Z'), BadInput);
});

test('issue cli: claim release by owner removes the label from that owner\'s claims only', () => {
  const issues = { 1: { labels: [], comments: [] }, 2: { labels: [], comments: [] }, 3: { labels: ['cl:session'], labeledAt: '2026-12-01T09:00:00Z', comments: [] } };
  const t = tracker(issues);
  const run = (args) => runIssue(args, { provider: t.provider, guardPolicy: guardless, print: () => {}, now: () => new Date('2026-12-01T10:00:00Z') });
  run(['claim', 'acme/site#1', '--owner', 'alice']);
  run(['claim', 'acme/site#2', '--owner', 'bob']);
  run(['claim', 'release', '--owner', 'alice', '--repo', 'acme/site']);
  assert.deepEqual(issues[1].labels, []);
  assert.deepEqual(issues[2].labels, ['cl:session']);
  assert.deepEqual(issues[3].labels, ['cl:session']);
  // Alice's released claim does not own the issue once the watcher labels it again, nor does a comment of an outsider.
  t.at('2026-12-01T12:00:00Z');
  issues[1].labels.push('cl:session');
  issues[1].labeledAt = '2026-12-01T12:00:00Z';
  assert.throws(() => run(['claim', 'acme/site#1', '--owner', 'alice']), BadInput);
  run(['claim', 'release', '--owner', 'alice', '--repo', 'acme/site']);
  assert.deepEqual(issues[1].labels, ['cl:session']);
  issues[3].comments.push({ body: issues[2].comments[0].body.replace('bob', 'alice'), at: '2026-12-01T09:30:00Z', author: 'outsider' });
  run(['claim', 'release', '--owner', 'alice', '--repo', 'acme/site']);
  assert.deepEqual(issues[3].labels, ['cl:session']);
});
