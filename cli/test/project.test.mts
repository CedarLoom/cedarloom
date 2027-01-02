import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noRules } from '@cedarloom/contracts/tracker';
import { fakeHost, fakeHostRules, type HostData, hostAnswer, setup } from './fixtures.mts';

test('cli: project prints each setting of a watched repository with the layer it comes from and the key that sets it there', () => {
  const { home, cli } = setup(JSON.stringify({
    maxWorkers: 4, autonomy: { level: 'full' },
    owners: { acme: { workMode: 'off', priority: 'low' } }, repos: { 'Acme/site': { flow: { default: 'builtin/implement' }, workMode: 'maintain', maxWorkers: 'auto', areas: { web: { paths: ['web/**'], maxWorkers: 1 } }, try: [['pnpm', 'dev']] } },
  }));
  fakeHost<HostData>(home, hostAnswer, { owned: {}, files: { 'acme/site/cedarloom.json': '{ "autonomy": { "actions": { "merge": { "upTo": "high" } } } }' } });
  const project = (repo: string) => cli.env({ PATH: '/usr/bin:/bin' })('project', repo, '--json');
  const out = project('acme/site');
  assert.equal(out.status, 0, out.stderr);
  const entry = ['repos', 'Acme/site'];
  const { acts: _acts, ...printed } = JSON.parse(out.stdout);
  assert.deepEqual(printed, { repo: 'acme/site', settings: {
    workMode: { value: 'maintain', layer: 'local', key: [...entry, 'workMode'] },
    whoseWork: { value: 'all', layer: 'default', key: [...entry, 'whoseWork'] },
    priority: { value: 'low', layer: 'owner', key: [...entry, 'priority'] },
    // Set at the top level, and changed for this repository in its entry.
    'autonomy.level': { value: 'full', layer: 'user', key: [...entry, 'autonomy', 'level'] },
    'autonomy.approvePlans': { value: 'never', layer: 'default', key: [...entry, 'autonomy', 'approvePlans'] },
    'autonomy.actions.merge': { value: 'high', layer: 'project', key: [...entry, 'autonomy', 'actions', 'merge'] },
    session: { value: 'plain', layer: 'default', key: [...entry, 'session'] },
    // The entry's own, though the default is the same.
    maxWorkers: { value: 'auto', layer: 'local', key: [...entry, 'maxWorkers'] },
    maxOpenPullRequests: { value: 20, layer: 'default', key: [...entry, 'maxOpenPullRequests'] },
    maxTokensPerWeek: { value: false, layer: 'default', key: [...entry, 'maxTokensPerWeek'] },
    areas: { value: { web: { paths: ['web/**'], maxWorkers: 1 } }, layer: 'local', key: [...entry, 'areas'] },
    try: { value: [['pnpm', 'dev']], layer: 'local', key: [...entry, 'try'] },
    'flow.default': { value: 'builtin/implement', layer: 'local', key: [...entry, 'flow', 'default'] },
    'flow.select': { value: [], layer: 'default', key: [...entry, 'flow', 'select'] },
  } });
  const unwatched = project('o/r');
  assert.equal(unwatched.status, 1);
  assert.match(unwatched.stderr, /o\/r: not watched/);
});

test('cli: project says per risk class what happens alone, for each work mode and autonomy level', () => {
  const repos = { 'o/off': { workMode: 'off' }, 'o/maintain': { workMode: 'maintain' }, ...Object.fromEntries(['none', 'low', 'medium', 'high', 'full'].map((level) => [`o/${level}`, { workMode: 'active', autonomy: { level } }])) };
  const { home, cli } = setup(JSON.stringify({ autonomy: { level: 'full' }, repos: { ...repos, 'o/high': { workMode: 'active', autonomy: { level: 'high' }, flow: { select: [{ when: { risk: ['high', 'critical'] }, template: 'builtin/implement-review' }] } }, 'o/reviews': { workMode: 'active', flow: { select: [{ when: { risk: ['low', 'medium'] }, template: 'builtin/implement-review', step: 'reviews' }] } } } }));
  fakeHost<HostData>(home, hostAnswer, { owned: {}, files: {} });
  const project = (...args: string[]) => cli.env({ PATH: '/usr/bin:/bin' })('project', ...args);
  type Row = { start: { auto: boolean }; review: { model: string | null }; merge: { auto: boolean } };
  const acts = (repo: string) => {
    const out = project(repo, '--json');
    assert.equal(out.status, 0, out.stderr);
    const { holds, rows } = JSON.parse(out.stdout).acts as { holds: { code: string; value: string }[]; rows: Row[] };
    // Low, medium, high and critical, a letter each: y where it happens without the owner.
    const by = (of: (row: Row) => boolean) => rows.map((row) => (of(row) ? 'y' : '-')).join('');
    return [holds.map(({ code, value }) => `${code} ${value}`).join(), by((r) => r.start.auto), by((r) => r.review.model !== null), by((r) => r.merge.auto)];
  };
  assert.deepEqual(Object.keys(repos).map((repo) => [repo, ...acts(repo)]), [
    ['o/off', 'mode off', '----', '----', '----'],
    ['o/maintain', 'mode maintain', '----', '----', 'yyyy'],
    ['o/none', '', 'yyyy', '----', '----'],
    ['o/low', '', 'yyyy', '----', 'y---'],
    ['o/medium', '', 'yyyy', '----', 'yy--'],
    ['o/high', '', 'yyyy', '--yy', 'yyy-'],
    ['o/full', '', 'yyyy', '----', 'yyyy'],
  ]);
  // A rule that enters a flow past its build names no builder.
  const built = (repo: string) => (JSON.parse(project(repo, '--json').stdout).acts.rows as { build: { model: string | null } }[]).map((r) => (r.build.model === null ? '-' : 'y')).join('');
  assert.deepEqual([built('o/high'), built('o/reviews')], ['yyyy', '--yy']);
  const text = project('o/maintain').stdout;
  assert.match(text, /^work mode maintain: a ready ticket does not start by itself$/m);
  assert.match(text, /^low +by you +claude \S+ +nobody +CedarLoom$/m);
});

test("cli: project --branch-rules names each rule in which CedarLoom's own differs from the host's", () => {
  const { home, cli } = setup(JSON.stringify({
    repos: { 'o/r': { branchRules: { signedCommits: true, linearHistory: false, approvals: 2, requiredChecks: ['test'] }, workMode: 'maintain' }, 'o/part': { branchRules: { signedCommits: true, approvals: 2 }, workMode: 'maintain' }, 'o/free': { workMode: 'maintain' } },
  }));
  fakeHost<HostData>(home, hostAnswer, {});
  fakeHostRules(home, {
    // The host has no signedCommits, has the linearHistory turned off here, asks for one approval less, and requires the same check.
    'o/r': { branch: 'main', pages: { rules: 'https://github.com/o/r/settings/rules' }, changed: null, rules: { ...noRules(), queue: { kind: 'queue', method: 'squash', groupSize: 5, timeoutMinutes: 60 }, upToDate: true, pathLimits: { ...noRules().pathLimits, paths: ['secret/**'] }, linearHistory: true, approvals: 1, requiredChecks: ['test'], codeOwners: true, bypassable: ['codeOwners'], other: ['workflows'] }, learned: { resolvedThreads: true } },
    'o/part': { branch: 'main', changed: null, rules: { ...noRules(), approvals: 1, unread: ['classic branch protection'] }, learned: {} },
    'o/free': { why: 'gh: Upgrade to GitHub Pro or make this repository public to enable this feature. (HTTP 403)' },
  });
  const project = (...args: string[]) => cli.env({ PATH: '/usr/bin:/bin' })('project', ...args);
  const out = project('o/r', '--branch-rules', '--json');
  assert.equal(out.status, 0, out.stderr);
  const { rules, ...rest } = JSON.parse(out.stdout).branchRules;
  assert.deepEqual(rest, { branch: 'main', page: 'https://github.com/o/r/settings/rules', queue: { kind: 'queue', method: 'squash', groupSize: 5, timeoutMinutes: 60 }, unread: [], other: ['workflows'], changed: null });
  assert.equal(rules.length, 13);
  assert.deepEqual(rules.filter((r: { differs: boolean }) => r.differs), [
    { name: 'signedCommits', support: 'native', host: false, off: false, added: true, learned: null, inForce: true, differs: true, notes: [] },
    { name: 'linearHistory', support: 'native', host: true, off: true, added: null, learned: null, inForce: false, differs: true, notes: [] },
    { name: 'approvals', support: 'native', host: 1, off: false, added: 2, learned: null, inForce: 2, differs: true, notes: [] },
    { name: 'resolvedThreads', support: 'native', host: false, off: false, added: null, learned: true, inForce: true, differs: true, notes: [] },
  ]);
  // Of the rules in force, those the watcher does not judge on a pull request, or reads in part, say so.
  assert.deepEqual(rules.filter((r: { notes: string[] }) => r.notes.length).map((r: { name: string }) => r.name), ['mergeMethods', 'upToDate', 'codeOwners', 'pathLimits']);
  // With a source unread, a rule not found may be there; one found is compared.
  const part = JSON.parse(project('o/part', '--branch-rules', '--json').stdout).branchRules.rules;
  assert.deepEqual(part.filter((r: { name: string }) => ['signedCommits', 'approvals'].includes(r.name)).map((r: { differs: boolean | null }) => r.differs), [null, true]);
  const text = project('o/r', '--branch-rules').stdout;
  assert.match(text, /^approvals +host 1; added 2; in force 2 \(differs\)$/m);
  assert.match(text, /^codeOwners +host on; in force on \[this login can always bypass the host's rule, in whole or in part\]$/m);
  // A plan without branch rules, and no repository.
  const free = project('o/free', '--branch-rules');
  assert.deepEqual([free.status, project('--branch-rules').status], [1, 2]);
  assert.match(free.stderr, /o\/free: this GitHub plan has no branch rules for a private repository/);
});
