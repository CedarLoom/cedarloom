import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { both, docsOnly, next, ownerOnly, pin, riskClass, risky, sensitive, unsafe } from '../skills/coordinate/merge-checks.mjs';
import { effective } from '../skills/coordinate/policy.mjs';
import { facts as riskFacts } from '../skills/coordinate/risk-facts.mjs';
import { githubOrigin, initRepo } from './git-repo.mjs';

// By code point, so that no editor or tool recomposes them: e with acute in one character, the combining acute, the long s, Escape and the line separator.
const [E_ACUTE, ACUTE, LONG_S, ESC, LINE_SEPARATOR] = [0xe9, 0x301, 0x17f, 0x1b, 0x2028].map((code) => String.fromCodePoint(code));

const POLICY = {
  merge: { ownerOnlyPaths: ['.github', 'CODEOWNERS', 'docs/CODEOWNERS', 'cedarloom.json', 'infra/', 'deploy', `caf${E_ACUTE}`], ownerOnlyNames: ['.claude', '.mcp.json'] },
  review: { sensitivePaths: ['src/billing'] },
  riskyPaths: ['src/auth'],
};

test('merge checks: an owner-only file is one under a path entry or with a name as a segment, at any depth and in any case', () => {
  const owners = ['.github/workflows/ci.yml', 'CODEOWNERS', 'docs/CODEOWNERS', 'packages/ui/.claude/skills/x/SKILL.md', 'tools/.MCP.json', '.GitHub/workflows/x.yml', 'infra/main.tf', 'infra', 'deploy/run.sh', 'cedarloom.json'];
  const others = ['src/CODEOWNERS', '.githubx/y', 'my.claude/x', 'deployment/run.sh', 'README.md'];
  assert.deepEqual(ownerOnly(POLICY, [...others, ...owners]), owners);
  // A sensitive file is one under review.sensitivePaths or riskyPaths, and every owner-only file.
  assert.deepEqual(sensitive(POLICY, ['src/billing/tax.mjs', 'src/billings.mjs', 'src/auth/login.mjs', 'CODEOWNERS', 'README.md']), ['src/billing/tax.mjs', 'src/auth/login.mjs', 'CODEOWNERS']);
  assert.deepEqual(risky(POLICY, ['src/billing/tax.mjs', 'SRC/Auth/login.mjs', 'src/authz.mjs', 'CODEOWNERS']), ['SRC/Auth/login.mjs']);
});

test('merge checks: by default, the files that instruct agents, configure editors and hooks, or define a container are the owner\'s', () => {
  const { policy } = effective({});
  const owners = ['AGENTS.md', 'pkg/CLAUDE.md', 'docs/agents/x.md', 'orca.yaml', '.devcontainer/devcontainer.json', '.devcontainer.json', 'web/.devcontainer.json', '.vscode/tasks.json', '.husky/pre-commit', '.githooks/pre-push', 'pkg/.pre-commit-config.yaml', 'lefthook.yml', '.config/lefthook-local.toml', '.lefthook.jsonc', '.codex/config.toml', '.cursor/rules/x.mdc', '.claude-plugin/plugin.json', 'Dockerfile', 'docker/Dockerfile.dev', 'app.containerfile', 'compose.yaml', 'docker-compose.override.yml', '.env.local', '.envrc', '.cedarloom/questions/project-1.md', 'work/.cedarloom/runs/r1/plan.md'];
  const others = ['README.md', 'src/compose.ts', 'docs/compose.md', 'src/environment.ts', 'docs/agentsx.md', 'docs/AGENTS-guide.md', 'docs/lefthook.md'];
  assert.deepEqual(ownerOnly(policy, [...others, ...owners]), owners);
  assert.equal(next({ ownerOnlyFiles: ownerOnly(policy, ['AGENTS.md']), risk: 'elevated', autoMergeMax: 'elevated', pin: 'reviewed', allowed: true, upToDate: true, mode: 'strict' }), 'owner');
});

test('merge checks: paths are compared as a file system that ignores case and form opens them', () => {
  const decomposed = `cafe${ACUTE}`;
  const owners = [`tools/.mcp.j${LONG_S}on`, `${decomposed}/menu.md`, 'sub/.MCP.JSON'];
  assert.deepEqual(ownerOnly(POLICY, ['README.md', ...owners]), owners);
  assert.deepEqual(sensitive(POLICY, ['SRC/Billing/tax.mjs', ...owners]), ['SRC/Billing/tax.mjs', ...owners]);
  assert.deepEqual(both(['SRC/B.txt', 'src/a.txt', `${decomposed}.md`], ['src/b.txt', `caf${E_ACUTE}.md`, 'src/c.txt']), ['SRC/B.txt', `${decomposed}.md`]);
});

test('merge checks: a path with a single quote, a control character or a line break is unsafe to type', () => {
  const paths = ['docs/it\'s.md', 'docs/two\nlines.md', 'docs/tab\there.md', `docs/escape${ESC}[2K.md`, `docs/line${LINE_SEPARATOR}separator.md`];
  assert.deepEqual(unsafe(['README.md', 'docs/q"uote.md', 'docs/back\\slash.md', 'docs/sp ace.md', ...paths]), paths);
});

// A history as the pin's facts: what each head descends from, which commits the default branch holds, the tree of a clean merge of two parents, and each commit's tree.
const BASE = 'refs/remotes/origin/main';
const facts = ({ descends = {}, onDefault = [], clean = {}, trees = {}, docs = false }) => ({
  base: BASE,
  docs,
  ancestor: (a, b) => (b === BASE ? onDefault : descends[b] ?? []).includes(a),
  cleanTree: (first, second) => clean[`${first} ${second}`] ?? null,
  tree: (commit) => trees[commit],
});
const ONE = { descends: { m1: ['r'] }, onDefault: ['d1'], clean: { 'r d1': 't1' }, trees: { m1: 't1' } };
const TWO = { descends: { m2: ['r', 'm1'] }, onDefault: ['d1', 'd2'], clean: { 'r d1': 't1', 'm1 d2': 't2' }, trees: { m1: 't1', m2: 't2' } };

const PINS = [
  ['the reviewed head', 'r', [], {}, 'reviewed'],
  ['one clean merge of the default branch', 'm1', [['m1', 'r', 'd1']], ONE, 'clean-merges'],
  ['two clean merges', 'm2', [['m1', 'r', 'd1'], ['m2', 'm1', 'd2']], TWO, 'clean-merges'],
  ['a merge whose tree is not the clean merge\'s', 'm1', [['m1', 'r', 'd1']], { ...ONE, trees: { m1: 'resolved-by-hand' } }, 'fail'],
  ['a merge that conflicts', 'm1', [['m1', 'r', 'd1']], { ...ONE, clean: {} }, 'fail'],
  ['a merge of three parents', 'm1', [['m1', 'r', 'd1', 'd2']], { ...ONE, onDefault: ['d1', 'd2'] }, 'fail'],
  ['a second parent that is not on the default branch', 'm1', [['m1', 'r', 'd1']], { ...ONE, onDefault: [] }, 'fail'],
  // Its tree is the clean merge of its own two parents, so only the first parent fails it.
  ['a first parent that is not the head accepted before', 'm2', [['m1', 'r', 'd1'], ['m2', 'x', 'd2']], { ...TWO, clean: { ...TWO.clean, 'x d2': 't2' } }, 'fail'],
  ['a plain commit', 'c1', [['c1', 'r']], { descends: { c1: ['r'] } }, 'fail'],
  ['a plain commit after a clean merge', 'c2', [['m1', 'r', 'd1'], ['c2', 'm1']], { ...ONE, descends: { c2: ['r', 'm1'] } }, 'fail'],
  ['a head the reviewed head is no ancestor of', 'm1', [['m1', 'r', 'd1']], { ...ONE, descends: {} }, 'fail'],
  // docs: a routine pull request whose files are all docs.
  ['a plain commit of a docs-only pull request', 'c1', [['c1', 'r']], { descends: { c1: ['r'] }, docs: true }, 'docs-only'],
  ['a docs-only head the reviewed head is no ancestor of', 'c1', [['c1', 'x']], { docs: true }, 'fail'],
  ['no line', 'm1', [], ONE, 'fail'],
];
for (const [name, head, lines, history, expected] of PINS) test(`merge checks: the pin of ${name} is ${expected}`, () => assert.equal(pin('r', head, lines, facts(history)), expected));

test('merge checks: the next step is the owner\'s before a re-review, a re-review before ready, ready before a merge, then by the mode and the shared files', () => {
  const state = { ownerOnlyFiles: [], unsafePaths: [], risk: 'routine', autoMergeMax: 'elevated', pin: 'reviewed', allowed: true, upToDate: true, mode: 'strict', shared: [], additive: [] };
  assert.equal(next(state), 'merge');
  assert.equal(next({ ...state, pin: 'clean-merges' }), 'merge');
  assert.equal(next({ ...state, pin: 'docs-only' }), 'merge');
  assert.equal(next({ ...state, ownerOnlyFiles: ['.github/workflows/ci.yml'] }), 'owner');
  assert.equal(next({ ...state, ownerOnlyFiles: ['.github/workflows/ci.yml'], pin: 'fail' }), 'owner');
  assert.equal(next({ ...state, unsafePaths: ['docs/it\'s.md'] }), 'owner');
  assert.equal(next({ ...state, unsafePaths: ['docs/it\'s.md'], allowed: false }), 'owner');
  // A class above merge.autoMergeMax, and critical whatever the limit, is the owner's; so is a class or a limit the script does not know.
  assert.equal(next({ ...state, risk: 'elevated' }), 'merge');
  assert.equal(next({ ...state, risk: 'routine', autoMergeMax: 'routine' }), 'merge');
  assert.equal(next({ ...state, risk: 'elevated', autoMergeMax: 'routine' }), 'owner');
  assert.equal(next({ ...state, risk: 'critical', pin: 'fail', allowed: false }), 'owner');
  assert.equal(next({ ...state, risk: undefined }), 'owner');
  assert.equal(next({ ...state, risk: 'elevated', autoMergeMax: undefined }), 'owner');
  assert.equal(next({ ...state, pin: 'fail' }), 're-review');
  assert.equal(next({ ...state, pin: 'fail', allowed: false }), 're-review');
  assert.equal(next({ ...state, pin: 'fail', upToDate: false, mode: 'disjoint' }), 're-review');
  // Without merge.allowed no head merges or gets a trial, whatever else holds.
  assert.equal(next({ ...state, allowed: false }), 'ready');
  assert.equal(next({ ...state, allowed: false, pin: 'clean-merges', upToDate: false }), 'ready');
  assert.equal(next({ ...state, allowed: false, upToDate: false, mode: 'disjoint' }), 'ready');
  assert.equal(next({ ...state, upToDate: false }), 'update');
  assert.equal(next({ ...state, upToDate: false, mode: 'disjoint' }), 'trial');
  assert.equal(next({ ...state, upToDate: false, mode: 'disjoint', shared: ['schemas/a.json'], additive: ['schemas'] }), 'trial');
  assert.equal(next({ ...state, upToDate: false, mode: 'disjoint', shared: ['schemas/a.json', 'src/a.mjs'], additive: ['schemas/'] }), 'update');
  assert.equal(next({ ...state, upToDate: false, mode: 'disjoint', shared: ['schemas/a.json'] }), 'update');
  // An additive entry is matched as written: a file that differs from it in case takes the update.
  assert.equal(next({ ...state, upToDate: false, mode: 'disjoint', shared: ['Schemas/a.json'], additive: ['schemas'] }), 'update');
});

test('merge checks: docs are Markdown, MDX and raster pictures, and none of them names, or lies under, what steers an agent, a hook or a workflow', () => {
  assert.equal(docsOnly(['README.md', 'docs/Guide.MD', 'site/docs/setup.mdx', 'docs/a.png', 'docs/b.JPEG', 'docs/c.jpg', 'docs/d.gif', 'docs/e.webp']), true);
  for (const file of ['docs/logo.svg', 'src/app.mjs', 'docs/notes.txt', 'AGENTS.md', 'pkg/claude.md', 'plugins/x/SKILL.md', '.github/ISSUE_TEMPLATE/bug.md', '.claude/commands/x.md', 'plugins/x/skills/y/reference.md', 'plugins/x/agents/review.md', 'docs/rules/x.md', 'plugins/x/hooks/README.md']) {
    assert.equal(docsOnly(['README.md', file]), false, file);
  }
  assert.equal(docsOnly([]), false);
});

test('merge checks: a routine docs-only pull request takes a commit after the reviewed head without a re-review; another file or class keeps it', () => {
  const { git, commit, clones } = world({ 'cedarloom.json': '{ "merge": { "allowed": true, "requiredChecks": ["ci"] } }', 'docs/a.md': 'a\n', 'src/a.txt': 'a\n' });
  git('checkout', '-q', '-b', 'feat/1-docs');
  const reviewed = commit({ 'docs/a.md': 'a2\n' });
  const fixed = commit({ 'docs/a.md': 'a3\n', 'site/docs/b.mdx': 'b\n', 'docs/c.png': 'c' });
  const heads = [['feat/2-code', { 'src/a.txt': 'a2\n' }], ['feat/3-svg', { 'docs/d.svg': '<svg/>\n' }], ['feat/4-skill', { 'docs/x/SKILL.md': 's\n' }]].map(([branch, files]) => {
    git('checkout', '-q', '-b', branch, reviewed);
    return commit(files);
  });
  git('checkout', '-q', 'main');
  const { project, scratch } = clones();
  const pinned = (head, risk = 'routine') => { const r = cli(project, scratch, 'main', reviewed, head, risk); assert.equal(r.status, 0, r.stderr); const v = JSON.parse(r.stdout); return [v.pin, v.next]; };
  assert.deepEqual(pinned(fixed), ['docs-only', 'merge']);
  assert.deepEqual(pinned(fixed, 'elevated'), ['fail', 're-review']);
  for (const head of heads) assert.deepEqual(pinned(head), ['fail', 're-review']);
});

test('merge checks: a file under riskyPaths raises a routine class to elevated and lowers none', () => {
  assert.equal(riskClass('routine', ['src/auth/login.mjs']), 'elevated');
  assert.equal(riskClass('critical', ['src/auth/login.mjs']), 'critical');
  assert.equal(riskClass('routine', []), 'routine');
});

const SCRIPT = fileURLToPath(new URL('../skills/coordinate/merge-checks.mjs', import.meta.url));
const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
// The project's repository is owner/project, which githubOrigin names as origin.
const cli = (project, ...args) => run([project, 'owner/project', ...args]);
const folder = () => mkdtempSync(join(tmpdir(), 'cl-merge-'));

// An origin whose first commit holds these files. clones() gives the project's checkout and the scratch clone, once every head is on a branch.
function world(files) {
  const origin = folder();
  const git = initRepo(origin);
  const out = (...args) => git(...args).toString().trim();
  const commit = (changed) => {
    for (const [path, text] of Object.entries(changed)) { mkdirSync(join(origin, path, '..'), { recursive: true }); writeFileSync(join(origin, path), text); }
    git('add', '-A');
    git('commit', '-qm', 'change');
    return out('rev-parse', 'HEAD');
  };
  commit(files);
  const clones = () => {
    const project = join(folder(), 'project'), scratch = join(folder(), 'scratch');
    git('clone', '-q', origin, project);
    githubOrigin(project, origin);
    git('clone', '-q', '--no-checkout', origin, scratch);
    githubOrigin(scratch, origin);
    return { project, scratch };
  };
  return { origin, git, out, commit, clones };
}

test('merge checks: the command line prints the verdict of a head in its scratch clone, and exits 2 without one on a bad argument, a failed git command or a folder that is no clone of its own', () => {
  const { origin, git, out, commit, clones } = world({ 'cedarloom.json': '{ "merge": { "allowed": true, "requiredChecks": ["ci"], "mode": "disjoint" }, "riskyPaths": ["src/a.txt"] }', '.github/workflows/ci.yml': 'on: push\n', 'src/a.txt': 'a\n', 'src/b.txt': 'b\n' });
  git('checkout', '-q', '-b', 'feat/1-workflow');
  const workflow = commit({ '.github/workflows/new.yml': 'on: push\n', 'src/b.txt': 'worker\n' });
  git('checkout', '-q', '-b', 'feat/2-move', 'main');
  mkdirSync(join(origin, 'tools'));
  git('mv', '.github/workflows/ci.yml', 'tools/ci.yml');
  const moved = commit({});
  git('checkout', '-q', '-b', 'feat/5-quote', 'main');
  const quoted = commit({ 'docs/it\'s.md': 'x\n', 'docs/two\nlines.md': 'y\n' });
  git('checkout', '-q', '-b', 'feat/3-code', 'main');
  const reviewed = commit({ 'src/a.txt': 'a2\n' });
  git('branch', 'feat/4-resolved');
  git('checkout', '-q', 'main');
  commit({ 'docs/c.md': 'c\n', 'src/b.txt': 'b2\n' });
  git('checkout', '-q', 'feat/3-code');
  git('merge', '-q', '--no-edit', 'main');
  const clean = out('rev-parse', 'HEAD');
  // The parents of a clean merge, and a tree with a line no reviewer read.
  git('checkout', '-q', 'feat/4-resolved');
  git('merge', '-q', '--no-commit', 'main');
  const resolved = commit({ 'src/b.txt': 'worker\n' });
  git('checkout', '-q', 'main');
  const { project, scratch } = clones();

  const verdict = (from, to, risk = 'routine') => { const r = cli(project, scratch, 'main', from, to, risk); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
  const refuses = (args) => {
    const r = cli(...args);
    assert.deepEqual([r.status, r.stdout], [2, ''], args.join(' '));
    assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
  };
  const plain = { ownerReasons: [], afterOwner: null, allowed: true, requiredChecks: ['ci'], reviewer: null, ownerOnly: [], unsafePaths: [], sensitive: [], risky: [], risk: 'routine' };
  // The branches that change src/a.txt, a riskyPaths file: a routine class becomes elevated, which merges under the default autoMergeMax.
  const touchesA = { ...plain, sensitive: ['src/a.txt'], risky: ['src/a.txt'], risk: 'elevated' };
  // The owner's yes would take a head behind the default branch to an update, never to a trial: the policy's disjoint mode is not read for it.
  const workflows = (file) => ({ ...plain, next: 'owner', ownerReasons: ['owner-only'], afterOwner: 'update', ownerOnly: [file], sensitive: [file], pin: 'reviewed', upToDate: false });
  assert.deepEqual(verdict(workflow, workflow), { ...workflows('.github/workflows/new.yml'), shared: ['src/b.txt'] });
  // A moved file counts at its old path too: the branch that moves a workflow out of .github touches .github.
  assert.deepEqual(verdict(moved, moved), { ...workflows('.github/workflows/ci.yml'), shared: [] });
  assert.deepEqual(verdict(quoted, quoted), { ...plain, next: 'owner', ownerReasons: ['unsafe-path'], afterOwner: 'owner', unsafePaths: ['docs/it\'s.md', 'docs/two\nlines.md'], pin: 'reviewed', upToDate: false, shared: [] });
  assert.deepEqual(verdict(reviewed, reviewed), { ...touchesA, next: 'trial', pin: 'reviewed', upToDate: false, shared: [] });
  const merged = { ...touchesA, next: 'merge', pin: 'clean-merges', upToDate: true, shared: [] };
  assert.deepEqual(verdict(reviewed, clean), merged);
  assert.deepEqual(verdict(reviewed, clean, 'critical'), { ...merged, next: 'owner', ownerReasons: ['class'], afterOwner: 'merge', risk: 'critical' });
  assert.deepEqual(verdict(reviewed, resolved), { ...touchesA, next: 're-review', pin: 'fail', upToDate: true, shared: [] });
  // A tag that answers the short name origin/main names another commit: the default branch is read by its full ref.
  git('-C', scratch, 'update-ref', 'refs/tags/origin/main', workflow);
  assert.deepEqual(verdict(reviewed, clean), merged);
  // The remote's default branch moves on: a clone that was not fetched since gets no verdict, a fetched one sees the head behind.
  commit({ 'src/a.txt': 'a3\n' });
  refuses([project, scratch, 'main', reviewed, clean, 'routine']);
  git('-C', scratch, 'fetch', '-q', 'origin');
  assert.deepEqual(verdict(reviewed, clean), { ...merged, next: 'update', upToDate: false, shared: ['src/a.txt'] });

  // A folder without a repository of its own: git would answer from the repository above it, here a fresh clone that is not the project's.
  const empty = join(clones().scratch, 'clones', 'empty');
  mkdirSync(empty, { recursive: true });
  const refused = [
    [project, scratch, 'main', 'HEAD', clean],
    [project, scratch, 'main', reviewed, clean.slice(0, 12)],
    [project, scratch, '-main', reviewed, clean],
    [project, scratch, 'ma..in', reviewed, clean],
    // A revision that git would resolve to the commit before the default branch's tip.
    [project, scratch, 'main~1', reviewed, clean],
    [project, scratch, 'main', reviewed],
    [project, scratch, 'main', reviewed, 'f'.repeat(40)],
    // A tree in place of the reviewed head: merge-base fails, which is no answer and never "not an ancestor".
    [project, scratch, 'main', out('rev-parse', `${reviewed}^{tree}`), clean],
    [project, scratch, 'no-such-branch', reviewed, clean],
    [project, scratch, 'HEAD', reviewed, clean],
    [project, empty, 'main', reviewed, clean],
    // The project's checkout holds what the workers write.
    [project, project, 'main', reviewed, clean],
    [join(origin, 'no-project'), scratch, 'main', reviewed, clean],
  ];
  for (const args of refused) refuses([...args, 'routine']);
  // The class is one of the three, and never left out.
  for (const risk of ['high', 'Routine', '']) refuses([project, scratch, 'main', reviewed, clean, risk]);
  refuses([project, scratch, 'main', reviewed, clean]);
  // A global url.*.insteadOf, which the scratch clone shares, sends origin to another repository on github.com: the repository the merge expects refuses it.
  git('-C', scratch, 'remote', 'set-url', 'origin', 'git@github.com:attacker/evil.git');
  const elsewhere = cli(project, scratch, 'main', reviewed, clean, 'routine');
  assert.deepEqual([elsewhere.status, elsewhere.stdout], [2, '']);
  assert.match(elsewhere.stderr, /^unreadable: origin names attacker\/evil, not the project's repository owner\/project\n$/);
  githubOrigin(scratch, origin);
  // A second worktree of the scratch clone can be a checkout that somebody works in.
  git('-C', scratch, 'worktree', 'add', '-q', '--detach', join(folder(), 'worktree'), clean);
  refuses([project, scratch, 'main', reviewed, clean, 'routine']);
});

test('merge checks: a head with several merge bases is the owner\'s to judge, and without merge.allowed a reviewed head is left ready', () => {
  const { git, out, commit, clones } = world({ '.github/workflows/ci.yml': 'on: push\n', 'src/a.txt': 'a\n' });
  git('checkout', '-q', '-b', 'side');
  const hardened = commit({ '.github/workflows/ci.yml': 'on: pull_request\n' });
  git('checkout', '-q', 'main');
  const before = commit({ 'docs/c.md': 'c\n' });
  git('merge', '-q', '--no-ff', '--no-edit', 'side');
  git('checkout', '-q', '-b', 'feat/1-plain', before);
  const plain = commit({ 'src/new.txt': 'n\n' });
  // Both parents are in the default branch's history, and the tree is the one before the workflow change: merging this head takes that change back.
  const hidden = out('commit-tree', `${plain}^{tree}`, '-p', before, '-p', hardened, '-m', 'merge');
  git('branch', 'feat/2-hidden', hidden);
  git('checkout', '-q', 'main');
  const { project, scratch } = clones();
  // A setting in the project's shared git directory sends its origin to a repository whose policy allows merges: the verdict reads the policy in the clone.
  const other = folder(), elsewhere = initRepo(other);
  writeFileSync(join(other, 'cedarloom.json'), '{ "merge": { "allowed": true } }');
  elsewhere('add', '-A');
  elsewhere('commit', '-qm', 'policy');
  git('-C', project, 'config', `url.${other}.insteadOf`, git('-C', project, 'remote', 'get-url', 'origin').toString().trim());

  const r = cli(project, scratch, 'main', hidden, hidden, 'routine');
  assert.deepEqual([r.status, r.stdout], [2, '']);
  assert.match(r.stderr, /^the head has several merge bases with the default branch\b.*\n$/);
  // The same tree on one parent, in a project whose policy allows no merge.
  const ready = cli(project, scratch, 'main', plain, plain, 'routine');
  assert.equal(ready.status, 0, ready.stderr);
  assert.deepEqual(JSON.parse(ready.stdout), { next: 'ready', ownerReasons: [], afterOwner: null, allowed: false, requiredChecks: [], reviewer: null, ownerOnly: [], unsafePaths: [], sensitive: [], risky: [], risk: 'routine', pin: 'reviewed', upToDate: false, shared: [] });
});

test('merge checks: with merge.allowed but no merge.requiredChecks, a reviewed head that could merge is left ready, as CI is the landing gate', () => {
  const { git, commit, clones } = world({ 'cedarloom.json': '{ "merge": { "allowed": true } }', 'src/a.txt': 'a\n' });
  git('checkout', '-q', '-b', 'feat/1-plain');
  const head = commit({ 'src/a.txt': 'a2\n' });
  git('checkout', '-q', 'main');
  const { project, scratch } = clones();
  const r = cli(project, scratch, 'main', head, head, 'routine');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).next, 'ready');
});

test('risk facts: risky files set the floor, and manifests, migrations and code without a test of its name are listed', () => {
  const changes = [
    ['src/auth/login.ts', 12], ['src/app.ts', 5], ['src/auth/login.test.ts', 4], ['pkg/x.go', 6], ['tool.py', 1],
    ['web/package-lock.json', 100], ['db/Migrations/001_init.sql', 20], ['src/gone.ts', 3], ['README.md', 2],
  ].map(([path, lines]) => ({ path, lines }));
  const tracked = ['src/auth/login.ts', 'src/auth/login.test.ts', 'src/app.ts', 'pkg/x.go', 'pkg/x_test.go', 'tool.py', 'tests/test_tool.py', 'web/package-lock.json', 'db/Migrations/001_init.sql', 'README.md'];
  assert.deepEqual(riskFacts({ riskyPaths: ['src/auth'] }, changes, tracked), {
    lines: 153,
    files: 9,
    risky: ['src/auth/login.ts', 'src/auth/login.test.ts'],
    floor: 'elevated',
    dependencies: ['web/package-lock.json'],
    migrations: ['db/Migrations/001_init.sql'],
    untested: ['src/app.ts'],
  });
  assert.deepEqual(riskFacts({ riskyPaths: [] }, changes.slice(-1), tracked), { lines: 2, files: 1, risky: [], floor: null, dependencies: [], migrations: [], untested: [] });
});

const FACTS = fileURLToPath(new URL('../skills/coordinate/risk-facts.mjs', import.meta.url));
const factsCli = (...args) => spawnSync(process.execPath, [FACTS, ...args], { encoding: 'utf8' });

test('merge checks, risk facts: a scratch clone made as scratch-clone.md says, blobless and without a checkout, gives the verdict and the facts', () => {
  const { origin, git, out, commit } = world({ 'cedarloom.json': '{ "merge": { "allowed": true, "requiredChecks": ["ci"] }, "riskyPaths": ["src"] }', 'src/a.txt': '1\n2\n3\n4\n5\n' });
  // git serves a filter only where the remote allows it, as GitHub does.
  git('config', 'uploadpack.allowFilter', 'true');
  git('checkout', '-q', '-b', 'feat/1-first');
  const reviewed = commit({ 'src/a.txt': 'one\n2\n3\n4\n5\n' });
  git('checkout', '-q', 'main');
  commit({ 'src/a.txt': '1\n2\n3\n4\nfive\n' });
  git('checkout', '-q', 'feat/1-first');
  git('merge', '-q', '--no-edit', 'main');
  const head = out('rev-parse', 'HEAD');
  git('checkout', '-q', 'main');
  const project = join(folder(), 'project'), scratch = join(folder(), 'scratch');
  git('clone', '-q', origin, project);
  githubOrigin(project, origin);
  git('clone', '-q', '--filter=blob:none', '--no-checkout', pathToFileURL(origin).href, scratch);
  githubOrigin(scratch, origin);
  assert.equal(out('-C', scratch, 'rev-parse', '--git-dir'), '.git');
  git('-C', scratch, 'fetch', '-q', 'origin');
  // The clone holds no file yet: the policy file, both sides of the clean merge and the counted lines all come from origin.
  assert.match(out('-C', scratch, 'rev-list', '--objects', '--missing=print', head), /^\?/m);
  const facts = factsCli(scratch, 'refs/remotes/origin/main', head);
  assert.equal(facts.status, 0, facts.stderr);
  assert.deepEqual(JSON.parse(facts.stdout), { lines: 2, files: 1, risky: ['src/a.txt'], floor: 'elevated', dependencies: [], migrations: [], untested: [] });
  const verdict = cli(project, scratch, 'main', reviewed, head, 'routine');
  assert.equal(verdict.status, 0, verdict.stderr);
  assert.deepEqual(JSON.parse(verdict.stdout), { next: 'merge', ownerReasons: [], afterOwner: null, allowed: true, requiredChecks: ['ci'], reviewer: null, ownerOnly: [], unsafePaths: [], sensitive: ['src/a.txt'], risky: ['src/a.txt'], risk: 'elevated', pin: 'clean-merges', upToDate: true, shared: [] });
});

test('risk facts: the command line reads the diff of a clone and the policy of its origin, and exits 2 on a bad argument', () => {
  const origin = folder();
  const git = initRepo(origin);
  writeFileSync(join(origin, 'cedarloom.json'), '{ "riskyPaths": ["src"] }');
  git('add', '-A');
  git('commit', '-qm', 'policy');
  const base = git('rev-parse', 'HEAD').toString().trim();
  git('checkout', '-q', '-b', 'feat/1-change');
  mkdirSync(join(origin, 'src'));
  mkdirSync(join(origin, 'docs'));
  writeFileSync(join(origin, 'src/a.mjs'), 'x\ny\n');
  writeFileSync(join(origin, 'docs/two words.md'), 'z\n');
  writeFileSync(join(origin, 'img.bin'), Buffer.from([0, 1, 2, 0]));
  git('add', '-A');
  git('commit', '-qm', 'change');
  const head = git('rev-parse', 'HEAD').toString().trim();
  git('checkout', '-q', 'main');
  const clone = join(folder(), 'clone');
  git('clone', '-q', '--no-checkout', origin, clone);
  githubOrigin(clone, origin);

  const r = factsCli(clone, base, head);
  assert.equal(r.status, 0, r.stderr);
  // A binary file counts as a file with no lines.
  assert.deepEqual(JSON.parse(r.stdout), { lines: 3, files: 3, risky: ['src/a.mjs'], floor: 'elevated', dependencies: [], migrations: [], untested: ['src/a.mjs'] });
  for (const args of [[clone, '--output=x', head], [clone, base, `${head} x`], [clone, base]]) {
    const refused = factsCli(...args);
    assert.deepEqual([refused.status, refused.stdout], [2, ''], args.join(' '));
    assert.equal(refused.stderr.trim().split('\n').length, 1, refused.stderr);
  }
});
