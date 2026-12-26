import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { labelCall } from '../lib/labels.mts';
import { parsePlan } from '../skills/backlog/scripts/backlog.mts';
import { fakeCli } from './fake-cli.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const REFINE = join(ROOT, 'skills/refine/scripts/refine.mts');
const BACKLOG = join(ROOT, 'skills/backlog/scripts/backlog.mts');
const REPO_LABELS = [{ name: 'bug' }, { name: 'cl:risk:medium' }, { name: 'cl:risk:high' }, { name: 'cl:risk:critical' }];
const REFUSED = 'Run them in this order. If one is refused, stop there, give the user that exact command and each one after it, and go on with the other work. Write the label no other way.';

const dir = mkdtempSync(join(tmpdir(), 'skills-labels-'));
after(() => rmSync(dir, { recursive: true, force: true }));
let files = 0;
const file = (text) => {
  const path = join(dir, `${++files}.txt`);
  writeFileSync(path, typeof text === 'string' ? text : JSON.stringify(text));
  return path;
};
const body = (risk) => file(`**Goal:** Ship it.\n\n**Done when:**\n- It works. Check: \`npm test\`\n\n**Risk:** ${risk} (a reason)\n\n**Size:** S\n`);
const run = (args, { script = REFINE, pathEnv = '', active = '' } = {}) => {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: dir, env: { ...process.env, CEDARLOOM_ACTIVE: active, PATH: pathEnv }, encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL', windowsHide: true });
  return { status: r.status, lines: r.stdout.trimEnd().split('\n'), stderr: r.stderr };
};
// The risk label of an issue that carries `labels`, as standalone refine prints it.
const label = (risk, labels, { repo = REPO_LABELS, issue = 'o/r#7', more = [], ...options } = {}) =>
  run(['risk-label', body(risk), '--ticket', file({ labels }), '--repo-labels', file(repo), '--issue', issue, '--tracker', 'gh', ...more], options);

test('each class sets its own label', () => {
  for (const risk of ['medium', 'high', 'critical']) {
    assert.deepEqual(label(risk, [{ name: 'bug' }]), {
      status: 0,
      lines: [`risk label: cl:risk:${risk}`, `run: gh issue edit 7 -R o/r --add-label cl:risk:${risk}`, REFUSED],
      stderr: '',
    });
  }
  assert.deepEqual(label('high', [{ name: 'bug' }], { script: BACKLOG }), label('high', [{ name: 'bug' }]), 'backlog prints the same');
  assert.deepEqual(label('critical', [{ name: 'CL:Risk:Critical' }]).lines, ['risk label: CL:Risk:Critical (already set)']);
  assert.deepEqual(run(['risk-label', body('high'), '--repo-labels', file(REPO_LABELS)]).lines, ['risk label: cl:risk:high'], 'a ticket not created yet');
});

test('a higher class replaces every lower label: added first, removed in a command of its own, so a refused write is reported alone', () => {
  assert.deepEqual(label('critical', [{ name: 'cl:risk:medium' }, { name: 'cl:risk:high' }]).lines, [
    'risk label: cl:risk:critical, replaces cl:risk:medium, cl:risk:high',
    'run: gh issue edit 7 -R o/r --add-label cl:risk:critical',
    'run: gh issue edit 7 -R o/r --remove-label cl:risk:medium --remove-label cl:risk:high',
    REFUSED,
  ]);
});

test('a lower class is proposed to the user and never set', () => {
  assert.deepEqual(label('medium', [{ name: 'cl:risk:critical' }]).lines, [
    'risk label: cl:risk:critical (already set)',
    'propose only: the Risk line says medium, below the label. Only the user lowers it to cl:risk:medium.',
    'user: gh issue edit 7 -R o/r --add-label cl:risk:medium',
    'user: gh issue edit 7 -R o/r --remove-label cl:risk:critical',
  ]);
  const only = label('medium', [{ name: 'cl:risk:critical' }], { repo: [{ name: 'cl:risk:critical' }] }).lines;
  assert.deepEqual(only.slice(1), ['propose only: the Risk line says medium, below the label. Only the user lowers it, and the repository has no label cl:risk:medium.']);
  const azure = run(['risk-label', body('medium'), '--ticket', file({ rev: 4, fields: { 'System.Tags': 'cl:risk:critical; cl:risk:high; ops' } }), '--repo-labels', file(REPO_LABELS), '--issue', 'org/proj#7', '--tracker', 'az']).lines;
  assert.equal(azure.at(-1), '  with [{"op":"test","path":"/rev","value":4},{"op":"replace","path":"/fields/System.Tags","value":"ops; cl:risk:medium"}]');
  const unread = run(['risk-label', body('medium'), '--ticket', file({ labels: ['cl:risk:critical'] })]).lines;
  assert.match(unread[1], /and the labels of the repository were not read/);
  const both = label('medium', [{ name: 'cl:risk:high' }, { name: 'cl:risk:medium' }]).lines;
  assert.equal(both[0], 'risk label: cl:risk:high (already set), replaces cl:risk:medium');
  assert.equal(both[1], 'run: gh issue edit 7 -R o/r --remove-label cl:risk:medium');
});

test('a label of a former class keeps its level and is replaced by the label of that level', () => {
  assert.deepEqual(label('medium', [{ name: 'cl:risk:elevated' }]).lines.slice(0, 3), [
    'risk label: cl:risk:high, replaces cl:risk:elevated',
    'run: gh issue edit 7 -R o/r --add-label cl:risk:high',
    'run: gh issue edit 7 -R o/r --remove-label cl:risk:elevated',
  ]);
  assert.equal(label('medium', [{ name: 'cl:risk:routine' }]).lines[0], 'risk label: cl:risk:medium, replaces cl:risk:routine');
  const check = run(['ready-check', body('high'), '--ticket', file({ labels: ['cl:risk:routine'] })]);
  assert.equal(check.stderr, 'warning: risk label: cl:risk:routine is lower than the Risk line (high)\n');
});

test('without CedarLoom, a repository without the label, or one not read, keeps the Risk line alone', () => {
  const none = label('critical', [{ name: 'cl:risk:medium' }], { repo: [{ name: 'bug' }, { name: 'cl:risk:medium' }] });
  assert.deepEqual(none, { status: 0, lines: ['risk label: none set, the issue keeps cl:risk:medium: the repository has no label cl:risk:critical'], stderr: '' });
  assert.deepEqual(run(['risk-label', body('medium')]).lines, ['risk label: none set, the Risk line stands alone: the labels of the repository were not read (--repo-labels)']);
});

test('a ticket whose labels cannot be read is refused, not taken as one without labels', () => {
  const noLabels = run(['risk-label', body('medium'), '--ticket', file({ key: 'P-1', fields: { summary: 'x' } }), '--issue', 'P-1', '--tracker', 'acli']);
  assert.equal(noLabels.status, 2);
  assert.match(noLabels.stderr, /holds no labels field/);
  const unread = run(['risk-label', body('medium'), '--issue', 'o/r#7']);
  assert.equal(unread.status, 2);
  assert.match(unread.stderr, /--issue needs --ticket/);
  for (const list of [[{ number: 7 }], [], { issues: [] }]) assert.equal(run(['ready-check', body('medium'), '--ticket', file(list)]).status, 2);
  const untold = run(['risk-label', body('medium'), '--ticket', file({ labels: [] }), '--issue', 'group/project#7']);
  assert.equal(untold.status, 2);
  assert.match(untold.stderr, /needs --tracker/, 'no guess at the host');
  assert.equal(label('medium', [], { issue: 'o/r#7;id' }).status, 2);
  const nameless = run(['risk-label', body('medium'), '--ticket', file({ labels: [] }), '--repo-labels', file(REPO_LABELS), '--issue', 'g/p#7', '--tracker', 'glab']);
  assert.deepEqual([nameless.status, /holds no id of the label/.test(nameless.stderr)], [2, true], 'a GitLab label is attached by id, since a name creates one that is gone');
});

test('each tracker gets its own command, with the full list where a write replaces it', () => {
  const lines = (issue, tracker, ticket) =>
    run(['risk-label', body('critical'), '--ticket', file(ticket), '--repo-labels', file(REPO_LABELS.map((entry, i) => ({ id: 40 + i, ...entry }))), '--issue', issue, ...(tracker ? ['--tracker', tracker] : [])]).lines.filter((l) => l.startsWith('run: '));
  const names = ['cl:risk:medium', "it's"];
  assert.deepEqual(lines('g/s/p#7', 'glab', { labels: names }), [
    `run: glab api graphql -f 'query=mutation { updateIssue(input: { projectPath: "g/s/p", iid: "7", addLabelIds: ["43"] }) { errors issue { labels { nodes { title } } } } }'`,
    'run: glab issue update 7 --repo g/s/p --unlabel cl:risk:medium',
  ]);
  assert.deepEqual(lines('o/r#7', 'tea', { labels: names }), [
    'run: tea issues edit 7 --repo o/r --add-labels cl:risk:critical',
    'run: tea issues edit 7 --repo o/r --remove-labels cl:risk:medium',
  ]);
  assert.deepEqual(lines('o/r#7', 'fj', { labels: names }), [
    "run: fj issue edit 'o/r#7' labels --add cl:risk:critical",
    "run: fj issue edit 'o/r#7' labels --rm cl:risk:medium",
  ]);
  for (const [fields, op, value] of [[{ 'System.Tags': "cl:risk:medium; it's" }, 'replace', "it's; cl:risk:critical"], [{ 'System.Title': 'no tags' }, 'add', 'cl:risk:critical']]) {
    const [line, ...more] = lines('org/proj#7', 'az', { rev: 4, fields });
    assert.equal(more.length, 0);
    const [, path] = /^run: az devops invoke --area wit --resource workItems --route-parameters project=proj id=7 --org https:\/\/dev\.azure\.com\/org --http-method PATCH --media-type application\/json-patch\+json --api-version 7\.1 --in-file '?(.+?\.run\.json)'? --output json$/.exec(line);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), [{ op: 'test', path: '/rev', value: 4 }, { op, path: '/fields/System.Tags', value }], 'refused at any other revision');
  }
  assert.deepEqual(lines('org/proj#7', 'az', { fields: { 'System.Title': 'read without rev' } }), []);
  assert.deepEqual(lines('PROJ-7', 'acli', { fields: { labels: ['ops', 'cl:risk:medium'] } }), [
    "run: acli jira workitem edit --key PROJ-7 --labels 'ops,cl:risk:critical'",
    'run: acli jira workitem edit --key PROJ-7 --remove-labels cl:risk:medium',
  ]);
  assert.deepEqual(labelCall('acli', 'PROJ', '7', ['a'], []).args.slice(-2), ['--labels', '<merged with live labels: +a>']);
});

test('with CedarLoom active the prefix and the command are its own', () => {
  fakeCli(dir, 'cedarloom', `console.log(process.argv[2] === 'config' ? '{"labels":{"risk":"acme:class"}}' : '{"version":"1.0.0","features":{}}');`);
  const args = ['risk-label', body('critical'), '--ticket', file({ labels: ['acme:class:high'] }), '--issue'];
  const listed = ['--repo-labels', file([{ name: 'acme:class:critical' }])];
  assert.deepEqual(run([...args, 'o/r#7', ...listed], { pathEnv: dir }).lines.slice(0, 3), [
    'risk label: acme:class:critical, replaces acme:class:high',
    "run: cedarloom issue edit 'o/r#7' --add-label acme:class:critical",
    "run: cedarloom issue edit 'o/r#7' --remove-label acme:class:high",
  ]);
  assert.match(run([...args, 'PROJ-7', '--tracker', 'acli'], { pathEnv: dir }).stderr, /leave out --tracker/);
  assert.equal(run([...args, 'PROJ-7'], { pathEnv: dir }).lines[1], 'run: cedarloom issue edit PROJ-7 --add-label acme:class:critical');
  assert.match(run([...args, 'o/r#7'], { pathEnv: dir }).lines[0], /not read/, 'only Jira and Linear go without the list');
  assert.equal(run([...args, 'o/r#7', '--repo-labels', file(REPO_LABELS)], { pathEnv: dir }).lines[0], 'risk label: none set, the issue keeps acme:class:high: the repository has no label acme:class:critical');
});

test('where the CedarLoom config cannot be read, the text is still checked and no label command is printed', () => {
  const bin = join(dir, 'broken');
  fakeCli(bin, 'cedarloom', `if (process.argv[2] === 'config') process.exit(1); console.log('{"version":"1.0.0","features":{}}');`);
  const ticket = file({ labels: [] });
  const check = run(['ready-check', body('high'), '--ticket', ticket], { pathEnv: bin });
  assert.equal(check.status, 0);
  assert.match(check.stderr, /^warning: risk label: not checked, cedarloom config show --json failed/);
  const write = run(['risk-label', body('high'), '--ticket', ticket, '--issue', 'PROJ-7'], { pathEnv: bin });
  assert.deepEqual([write.status, write.lines], [2, ['']]);
  const args = ['risk-label', body('high'), '--ticket', ticket, '--repo-labels', file(REPO_LABELS), '--issue', 'PROJ-7'];
  assert.match(run([...args, '--tracker', 'acli'], { active: '1' }).stderr, /CedarLoom is active, but cedarloom capabilities --json failed/);
  assert.match(run(args).stderr, /needs --tracker/, 'KEY-n may be Jira or Linear');
});

test('ready-check with the ticket warns of a missing or lower risk label and stays a check of the text', () => {
  const check = (labels) => run(['ready-check', body('high'), '--ticket', file({ labels })]);
  assert.deepEqual([check([]).status, check([]).stderr], [0, 'warning: risk label: none, the Risk line asks for cl:risk:high\n']);
  assert.equal(check(['cl:risk:medium']).stderr, 'warning: risk label: cl:risk:medium is lower than the Risk line (high)\n');
  for (const carried of ['cl:risk:high', 'cl:risk:critical']) assert.equal(check([carried]).stderr, '');
});

test('a backlog plan refuses a risk label, which the session writes itself', () => {
  const plan = (action) => ({ id: 'p1', repo: 'o/r', actions: [{ id: 'a1', issue: 7, updatedAt: '2026-12-01T09:00:00Z', ...action }] });
  for (const action of [{ kind: 'labels', add: ['cl:risk:critical'] }, { kind: 'labels', remove: ['CL:risk:medium'] }, { kind: 'defer', label: 'cl:risk:medium' }, { kind: 'labels', add: ['cl:risk:medium '] }, { kind: 'labels', remove: ['cl:risk:elevated'] }, { kind: 'labels', remove: ['cl:risk:routine'] }, { kind: 'labels', add: ['"cl:risk:medium"'] }, { kind: 'labels', add: ['x; cl:risk:medium'] }, { kind: 'labels', add: ['bug'], remove: ['cl:risk:critical\nx'] }]) {
    assert.throws(() => parsePlan(plan(action)), /a plan carries no risk label/);
  }
  assert.throws(() => parsePlan(plan({ kind: 'labels', add: ['acme:medium'] }), undefined, 'acme:'), /a plan carries no risk label/);
  for (const name of ['acme;risk:critical', '"acme;risk:critical"']) {
    assert.throws(() => parsePlan(plan({ kind: 'defer', label: name }), undefined, 'acme;risk:'), /a plan carries no risk label/);
  }
  assert.equal(parsePlan(plan({ kind: 'labels', add: ['bug'] })).actions.length, 1);
});
