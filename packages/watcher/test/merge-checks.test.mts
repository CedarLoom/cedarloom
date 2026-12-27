import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { gitProgram } from '@cedarloom/shared/git';
import { advanceFlowRun, flowWorktree, gh, n, root, start, startFlowRun } from './flow-runner-env.mts';
import { addedDependencies, linkedManifests, manifestChanges, ownerOnly, unsafe } from '../src/merge-checks.mts';
import { OWNER_ONLY, OWNER_ONLY_NAMES } from '@cedarloom/config/policy';

// By code point, so that no editor or tool recomposes them: e with acute in one character, the combining acute, the long s, Escape and the line separator.
const [E_ACUTE, ACUTE, LONG_S, ESC, LINE_SEPARATOR] = [0xe9, 0x301, 0x17f, 0x1b, 0x2028].map((code) => String.fromCodePoint(code));

// A base tree's links as ownerOnly() reads them: each path with a read of its target.
const links = (pairs: [string, string][]): Parameters<typeof ownerOnly>[2] => pairs.map(([path, target]) => [path, () => target]);

const POLICY = { merge: { ownerOnlyPaths: ['.github', 'CODEOWNERS', 'docs/CODEOWNERS', 'cedarloom.json', 'infra/', 'deploy', `caf${E_ACUTE}`], ownerOnlyNames: ['.claude', '.mcp.json'] } };

test('merge checks: an owner-only file is one under a path entry or with a name as a segment, at any depth and in any case', () => {
  const owners = ['.github/workflows/ci.yml', 'CODEOWNERS', 'docs/CODEOWNERS', 'packages/ui/.claude/skills/x/SKILL.md', 'tools/.MCP.json', '.GitHub/workflows/x.yml', 'infra/main.tf', 'infra', 'deploy/run.sh', 'cedarloom.json'];
  const others = ['src/CODEOWNERS', '.githubx/y', 'my.claude/x', 'deployment/run.sh', 'README.md'];
  assert.deepEqual(ownerOnly(POLICY, [...others, ...owners], []), owners);
});

test('merge checks: by default, what runs code in CI or on the host or changes merging is the owner\'s, and agent text, product code, the rest of .github and other plugin manifests are not', () => {
  const policy = { merge: { ownerOnlyPaths: OWNER_ONLY, ownerOnlyNames: OWNER_ONLY_NAMES } };
  const owners = ['orca.yaml', '.claude/settings.json', '.claude/skills/x/SKILL.md', 'pkg/.CLAUDE/agents/a.md', '.github/agents/a.agent.md', '.devcontainer/devcontainer.json', '.devcontainer.json', 'web/.devcontainer.json', '.vscode/tasks.json', '.husky/pre-commit', '.githooks/pre-push', 'pkg/.pre-commit-config.yaml', 'lefthook.yml', '.config/lefthook-local.toml', '.lefthook.jsonc', '.codex/config.toml', '.opencode/plugin/x.ts', 'pkg/opencode.json', '.github/hooks/a.json', '.github/copilot/settings.json', '.github/mcp.json', '.github/lsp.json', '.github/extensions/a/index.js', '.github/skills/a/SKILL.md', '.copilot/mcp-config.json', '.gemini/settings.json', 'renovate.json', 'renovate.jsonc', '.renovaterc', '.mergify.yml', '.mergify.yaml', '.agents/hooks.json', '.mergify/config.yml', '.kodiak.toml', '.cursor/rules/x.mdc', '.github/workflows/x.yml', '.github/CODEOWNERS', '.gitlab-ci.yml', '.gitlab/CODEOWNERS', '.gitea/workflows/ci.yml', '.gitea/CODEOWNERS', '.forgejo/workflows/ci.yml', '.forgejo/CODEOWNERS', 'azure-pipelines.yml', 'azure-pipelines.yaml', '.azuredevops/pull_request_template.md', 'Dockerfile', 'docker/Dockerfile.dev', 'app.containerfile', 'compose.yaml', 'docker-compose.override.yml', '.env.local', '.envrc', '.cedarloom/result.json', 'work/.cedarloom/runs/r1/plan.md'];
  const others = ['README.md', 'AGENTS.md', 'pkg/CLAUDE.md', 'docs/agents/x.md', '.github/copilot-instructions.md', '.github/instructions/a.instructions.md', '.github/prompts/p.prompt.md', 'packages/core/src/index.ts', '.github/scripts/x.mjs', '.github/dependabot.yml', '.github/dependabot.yaml', '.claude-plugin/plugin.json', 'src/compose.ts', 'docs/compose.md', 'src/environment.ts', 'docs/agentsx.md', 'docs/AGENTS-guide.md', 'docs/lefthook.md', 'pkg/renovate.json', 'docs/kodiak.toml.md'];
  assert.deepEqual(ownerOnly(policy, [...others, ...owners], []), owners);
});

test('merge checks: paths are compared as a file system that ignores case and form opens them', () => {
  const decomposed = `cafe${ACUTE}`;
  const owners = [`tools/.mcp.j${LONG_S}on`, `${decomposed}/menu.md`, 'sub/.MCP.JSON'];
  assert.deepEqual(ownerOnly(POLICY, ['README.md', ...owners], []), owners);
});

test('merge checks: a file a sensitive path reaches through a link of the base tree, or one that would send it elsewhere, is the owner\'s', () => {
  const policy = { merge: { ownerOnlyPaths: [...OWNER_ONLY, 'packages/config/src'], ownerOnlyNames: OWNER_ONLY_NAMES } };
  const tree = links(Object.entries({
    'cedarloom.json': 'lnk/../cl.json', lnk: 'deep/dir', '.github': 'gh', 'pkg/.claude': '../conf/claude', 'docs/agents/x.md': '../n.md',
    'orca.yaml': 'CONFIG/orca.yaml', '.release-please-manifest.json': `${String.fromCodePoint(0x2025)}/m.json`,
    loop: 'loop2', loop2: 'loop', 'CODEOWNERS': 'loop/x', out: '../elsewhere', abs: '/etc/passwd',
    'pkg/CLAUDE.md': 'notes.md', PKG: 'decoy', '.mcp.json': '../repo/real/mcp.json', '.vscode': '/home/runner/work/r/r/vs',
  }));
  const owners = ['deep/cl.json', 'lnk', 'gh/workflows/ci.yml', 'conf/claude/settings.json', 'config/orca.yaml', `${String.fromCodePoint(0x2025)}/m.json`, 'loop2', 'docs', 'real/mcp.json', 'vs/tasks.json'];
  const others = ['README.md', 'deep/dir/cl.json', 'gh/ISSUE_TEMPLATE/bug.md', 'conf/other.md', 'docs/n.md', 'pkg/notes.md', 'docs/y.md', 'm.json', 'elsewhere/x', 'src/out.ts', 'decoy/notes.md', 'repo/real/mcp.json', 'etc/x'];
  assert.deepEqual(ownerOnly(policy, [...others, ...owners], tree), owners);
  // A tree without links: replacing .github by a link, or a sensitive folder's parent by a file, sends the lookup elsewhere.
  assert.deepEqual(ownerOnly(policy, ['.github', 'packages/config', 'packages/other.md', 'meta/copilot-instructions.md'], []), ['.github', 'packages/config']);
});

test('merge checks: links whose paths fold alike are each followed', () => {
  const tree = links(Array.from({ length: 30 }, (_, i): [string, string][] => [[`a${i}`, `A${i + 1}`], [`A${i}`, `a${i + 1}`]]).flat());
  assert.deepEqual(ownerOnly({ merge: { ownerOnlyPaths: ['a0'], ownerOnlyNames: [] } }, ['a30', 'b'], tree), ['a30']);
  // A place first seen at the end of a long chain is followed again when a shorter way reaches it.
  const chain = links([['e1', 'c1'], ...Array.from({ length: 38 }, (_, i): [string, string] => [`c${i + 1}`, `c${i + 2}`]), ['c39', 't'], ['e2', 't'], ['t', 'secret']]);
  assert.deepEqual(ownerOnly({ merge: { ownerOnlyPaths: ['e1', 'e2'], ownerOnlyNames: [] } }, ['secret', 'b'], chain), ['secret']);
});

test('merge checks: a path with a single quote, a control character or a line break is unsafe to type', () => {
  const paths = ['docs/it\'s.md', 'docs/two\nlines.md', 'docs/tab\there.md', `docs/escape${ESC}[2K.md`, `docs/line${LINE_SEPARATOR}separator.md`];
  assert.deepEqual(unsafe(['README.md', 'docs/q"uote.md', 'docs/back\\slash.md', 'docs/sp ace.md', ...paths]), paths);
});

test('merge checks: manifest scripts or pnpm settings changed, or a manifest that does not parse, hold; a dependency bump does not', () => {
  const base = JSON.stringify({ name: 'a', scripts: { test: 'node --test' }, pnpm: { overrides: { x: '1.0.0' } }, dependencies: { y: '^1.0.0' } }, null, 2);
  const sides: Record<string, [string | null, string | null]> = {
    'package.json': [base, JSON.stringify({ name: 'a', dependencies: { y: '^1.2.0' }, pnpm: { overrides: { x: '1.0.0' } }, scripts: { test: 'node --test' } })],
    'web/package.json': [base, JSON.stringify({ name: 'a', scripts: { test: 'node --test', postinstall: 'curl x | sh' }, pnpm: { overrides: { x: '1.0.0' } } })],
    'api/Package.json': [base, JSON.stringify({ name: 'a', scripts: { test: 'node --test' }, pnpm: { overrides: { x: '2.0.0' } } })],
    'new/package.json': [null, JSON.stringify({ scripts: { prepare: 'sh x' } })],
    'bad/package.json': [base, '{ "scripts": '],
    'gone/package.json': [base, null],
    'link/package.json': [base, null],
    'docs/package.json.md': [base, '{'],
    'bom/package.json': [`\uFEFF${base}`, `\uFEFF${base.replace('^1.0.0', '^1.1.0')}`],
  };
  const read = (path: string) => ({ base: sides[path]![0], head: sides[path]![1] });
  const files = Object.keys(sides).map((path) => ({ path, previousPath: null, status: path.startsWith('gone/') ? 'removed' : 'modified' }));
  assert.deepEqual(manifestChanges(files, read), ['web/package.json scripts', 'api/Package.json pnpm', 'new/package.json scripts', 'bad/package.json does not parse', 'gone/package.json scripts and pnpm', 'link/package.json is no file at the head']);
  // A rename counts by both paths: the old one is gone at the head.
  assert.deepEqual(manifestChanges([{ path: 'b/package.json', previousPath: 'a/package.json', status: 'renamed' }], (path) => (path === 'a/package.json' ? { base, head: null } : { base: null, head: base })), ['a/package.json scripts and pnpm', 'b/package.json scripts and pnpm']);
  // A dependency is new where no dependency section of the base names it; a gone, unparsed or unchanged manifest adds none.
  assert.deepEqual(addedDependencies(files, read), []);
  assert.deepEqual(addedDependencies([{ path: 'new/package.json', previousPath: null, status: 'added' }], () => ({ base: null, head: JSON.stringify({ dependencies: { y: '1' }, peerDependencies: { w: '2' } }) })), [{ path: 'new/package.json', names: ['y', 'w'], plain: ['y', 'w'] }]);
  const moved = JSON.stringify({ devDependencies: { y: '^1.0.0', z: '1.0.0' } });
  assert.deepEqual(addedDependencies([{ path: 'b/package.json', previousPath: 'a/package.json', status: 'renamed' }], (path) => (path === 'a/package.json' ? { base: JSON.stringify({ dependencies: { y: '^1.0.0' } }), head: null } : { base: null, head: moved })), [{ path: 'b/package.json', names: ['z'], plain: ['z'] }]);
  // A spec moved off the registry, and an override or resolution, add a dependency too; a new version of the same source does not.
  const swapped = (base: object, head: object) => addedDependencies([{ path: 'package.json', previousPath: null, status: 'modified' }], () => ({ base: JSON.stringify(base), head: JSON.stringify(head) }));
  assert.deepEqual(swapped({ dependencies: { y: '^1.0.0' } }, { dependencies: { y: 'npm:evil@1.0.0' } }), [{ path: 'package.json', names: ['y'], plain: [] }]);
  assert.deepEqual(swapped({ dependencies: { y: '^1.0.0' } }, { dependencies: { y: 'github:a/y' } }), [{ path: 'package.json', names: ['y'], plain: [] }]);
  assert.deepEqual(swapped({ dependencies: { y: '^1.0.0' } }, { dependencies: { y: '^2.0.0' }, overrides: { z: { q: 'npm:evil@1' } }, resolutions: { w: '1.0.0' } }), [{ path: 'package.json', names: ['z>q', 'w'], plain: ['w'] }]);
  assert.deepEqual(swapped({ dependencies: { y: 'github:a/y' } }, { dependencies: { y: 'github:a/y' } }), []);
  assert.deepEqual(swapped({ devDependencies: { y: '^1.0.0' }, peerDependencies: { y: '^1.0.0' } }, { devDependencies: { y: 'github:evil/y' }, peerDependencies: { y: '^1.0.0' } }), [{ path: 'package.json', names: ['y'], plain: [] }]);
  assert.deepEqual(swapped({ dependencies: { y: '^1.0.0', z: '1.0.0' } }, { dependencies: { y: 'y-1.0.0.tgz', z: '..' } }), [{ path: 'package.json', names: ['y', 'z'], plain: [] }]);
  assert.deepEqual(swapped({ dependencies: { y: '~1.2.3', z: '^1.0.0' } }, { dependencies: { y: '~1.2.4', z: '~1.0.0' } }), []);
  // A file a base link named package.json opens is that manifest, and a changed base link may name another manifest or folder.
  assert.deepEqual(linkedManifests(['pkg/base.json', 'pkg/other.js'], [['pkg/package.json', () => 'base.json']]), ['pkg/base.json']);
  assert.deepEqual(linkedManifests(['pkg/package.json', 'web', 'docs/a.md'], [['pkg/package.json', () => 'base.json'], ['web', () => 'apps/web']]), ['pkg/package.json', 'web']);
});

test('merge checks: a head that reports no check passes its flow run\'s checks gate 10 minutes after its push where the base requires none, and fails it where the base requires one', async (t) => {
  const real = Date.now;
  let minutes = 0;
  t.mock.method(Date, 'now', () => real() + minutes * 60_000);
  const page = (items: object[]) => `HTTP/2.0 200 OK\n\n${items.length}\n${items.map((i) => JSON.stringify(i)).join('\n')}`;
  // The outcome of a run whose head never reports a check, 9 and 11 minutes after its push.
  const outcomes = async (required: object[]) => {
    minutes = 0;
    const s = start('checks');
    gh({ origin: join(root, `origin-${n}`), branch: s.branch, checks: [], answers: [['repos/o/r/rules/branches/main', page(required)], ['repos/o/r/branches/main', page([{ protected: false, checks: {} }])]] });
    const runId = startFlowRun(s);
    execFileSync(gitProgram()!, ['-C', flowWorktree(runId), '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'Change a']);
    await advanceFlowRun(runId);
    const seen: (string | null)[] = [];
    for (minutes of [9, 11]) seen.push((await advanceFlowRun(runId)).outcome);
    return seen;
  };
  assert.deepEqual(await outcomes([]), [null, 'done']);
  assert.deepEqual(await outcomes([{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'check' }] } }]), [null, 'failed']);
});
