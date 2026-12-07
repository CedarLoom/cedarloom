import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownerOnly, unsafe } from '../skills/coordinate/merge-checks.mjs';
import { OWNER_ONLY, OWNER_ONLY_NAMES } from '../skills/coordinate/policy.mjs';

// By code point, so that no editor or tool recomposes them: e with acute in one character, the combining acute, the long s, Escape and the line separator.
const [E_ACUTE, ACUTE, LONG_S, ESC, LINE_SEPARATOR] = [0xe9, 0x301, 0x17f, 0x1b, 0x2028].map((code) => String.fromCodePoint(code));

const POLICY = { merge: { ownerOnlyPaths: ['.github', 'CODEOWNERS', 'docs/CODEOWNERS', 'cedarloom.json', 'infra/', 'deploy', `caf${E_ACUTE}`], ownerOnlyNames: ['.claude', '.mcp.json'] } };

test('merge checks: an owner-only file is one under a path entry or with a name as a segment, at any depth and in any case', () => {
  const owners = ['.github/workflows/ci.yml', 'CODEOWNERS', 'docs/CODEOWNERS', 'packages/ui/.claude/skills/x/SKILL.md', 'tools/.MCP.json', '.GitHub/workflows/x.yml', 'infra/main.tf', 'infra', 'deploy/run.sh', 'cedarloom.json'];
  const others = ['src/CODEOWNERS', '.githubx/y', 'my.claude/x', 'deployment/run.sh', 'README.md'];
  assert.deepEqual(ownerOnly(POLICY, [...others, ...owners]), owners);
});

test('merge checks: by default, the files that leak secrets, steer agents or change merging are the owner\'s, and the rest of .github and the plugin manifests are not', () => {
  const policy = { merge: { ownerOnlyPaths: OWNER_ONLY, ownerOnlyNames: OWNER_ONLY_NAMES } };
  const owners = ['AGENTS.md', 'pkg/CLAUDE.md', 'docs/agents/x.md', 'orca.yaml', '.devcontainer/devcontainer.json', '.devcontainer.json', 'web/.devcontainer.json', '.vscode/tasks.json', '.husky/pre-commit', '.githooks/pre-push', 'pkg/.pre-commit-config.yaml', 'lefthook.yml', '.config/lefthook-local.toml', '.lefthook.jsonc', '.codex/config.toml', '.cursor/rules/x.mdc', '.github/workflows/x.yml', '.github/dependabot.yml', '.github/CODEOWNERS', 'plugins/cl-orchestration/skills/coordinate/policy.mjs', 'Dockerfile', 'docker/Dockerfile.dev', 'app.containerfile', 'compose.yaml', 'docker-compose.override.yml', '.env.local', '.envrc', '.cedarloom/result.json', 'work/.cedarloom/runs/r1/plan.md'];
  const others = ['README.md', '.github/scripts/x.mjs', '.claude-plugin/plugin.json', 'src/compose.ts', 'docs/compose.md', 'src/environment.ts', 'docs/agentsx.md', 'docs/AGENTS-guide.md', 'docs/lefthook.md'];
  assert.deepEqual(ownerOnly(policy, [...others, ...owners]), owners);
});

test('merge checks: paths are compared as a file system that ignores case and form opens them', () => {
  const decomposed = `cafe${ACUTE}`;
  const owners = [`tools/.mcp.j${LONG_S}on`, `${decomposed}/menu.md`, 'sub/.MCP.JSON'];
  assert.deepEqual(ownerOnly(POLICY, ['README.md', ...owners]), owners);
});

test('merge checks: a path with a single quote, a control character or a line break is unsafe to type', () => {
  const paths = ['docs/it\'s.md', 'docs/two\nlines.md', 'docs/tab\there.md', `docs/escape${ESC}[2K.md`, `docs/line${LINE_SEPARATOR}separator.md`];
  assert.deepEqual(unsafe(['README.md', 'docs/q"uote.md', 'docs/back\\slash.md', 'docs/sp ace.md', ...paths]), paths);
});
