import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addCandidate,
  AgentRoleEdit,
  agentScopeRefusal,
  agentSetupOf,
  ConfigShow,
  formatCandidates,
  removeCandidate,
  reorderCandidates,
  roleAllowedInProject,
} from './agents.ts';

const fixture = (name: string): ConfigShow =>
  ConfigShow.parse(JSON.parse(readFileSync(new URL(`../../use-cases/src/fixtures/${name}`, import.meta.url), 'utf8')));

describe('agents setup mapping', () => {
  it('collects known agents and models per agent from grades and configured candidates', () => {
    const setup = agentSetupOf(fixture('config-show-full.json'));
    expect(setup.repo).toBe('acme/app');
    expect(setup.agents).toEqual(['claude', 'codex', 'antigravity', 'opencode']);
    expect(setup.knownModels['claude']).toEqual(['opus', 'sonnet', 'haiku']);
    expect(setup.knownModels['codex']).toEqual(['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']);
    expect(setup.knownModels['antigravity']).toEqual([
      'gemini-4-neon-high',
      'gemini-4-hydrogen-high',
      'gemini-4-hydrogen-medium',
      'gemini-4-neon-medium',
    ]);
    expect(setup.knownModels['opencode']).toEqual([
      'moonshotai/Kimi-K3.1-Pro',
      'zai-org/GLM-5.3',
      'zai-org/GLM-5.3-Flash',
    ]);
  });
});

describe('agents role order', () => {
  const candidates = [
    { agent: 'claude', model: 'opus', effort: 'high' },
    { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
    { agent: 'antigravity', model: 'gemini-4-neon-high', effort: null },
  ];

  it('reorders candidates and leaves out-of-range moves unchanged', () => {
    expect(reorderCandidates(candidates, 2, 0).map(({ agent }) => agent)).toEqual(['antigravity', 'claude', 'codex']);
    expect(reorderCandidates(candidates, 0, 1).map(({ agent }) => agent)).toEqual(['codex', 'claude', 'antigravity']);
    expect(reorderCandidates(candidates, 0, -1).map(({ agent }) => agent)).toEqual(['claude', 'codex', 'antigravity']);
    expect(reorderCandidates(candidates, 1, 1).map(({ agent }) => agent)).toEqual(['claude', 'codex', 'antigravity']);
  });

  it('adds an unused agent with its first known model, and never removes the last candidate', () => {
    const known = { claude: ['opus'], codex: ['gpt-6.2-sol'], antigravity: ['gemini-4-neon-high'], opencode: [] };
    const added = addCandidate(candidates.slice(0, 1), ['claude', 'codex', 'antigravity', 'opencode'], known);
    expect(added).toEqual([
      { agent: 'claude', model: 'opus', effort: 'high' },
      { agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
    ]);
    const addedAntigravity = addCandidate(added, ['claude', 'codex', 'antigravity'], known);
    expect(addedAntigravity[2]).toEqual({ agent: 'antigravity', model: 'gemini-4-neon-high', effort: null });

    expect(removeCandidate(candidates, 1).map(({ agent }) => agent)).toEqual(['claude', 'antigravity']);
    expect(removeCandidate(candidates.slice(0, 1), 0)).toEqual(candidates.slice(0, 1));
  });

  it('formats candidates for cedarloom config set without null effort keys', () => {
    expect(formatCandidates(candidates)).toEqual([
      { agent: 'claude', model: 'opus', effort: 'high' },
      { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
      { agent: 'antigravity', model: 'gemini-4-neon-high' },
    ]);
  });
});

describe('agents layer pick', () => {
  it('allows user, and local and project with a repository, and refuses unavailable layers', () => {
    const here = 'acme/app';
    expect(agentScopeRefusal(here, 'user', 'models.build')).toBeNull();
    expect(agentScopeRefusal(here, 'local', 'models.build')).toBeNull();
    expect(agentScopeRefusal(here, 'project', 'models.build', roleAllowedInProject('build'))).toBeNull();
    expect(agentScopeRefusal(null, 'local', 'models.build')).toEqual({
      code: 'config.scope',
      params: { key: 'models.build', scope: 'local', reason: 'no_repo', layer: null },
    });
    expect(agentScopeRefusal(null, 'project', 'models.build')).toEqual({
      code: 'config.scope',
      params: { key: 'models.build', scope: 'project', reason: 'no_repo', layer: null },
    });
    expect(agentScopeRefusal(here, 'project', 'models.judge', roleAllowedInProject('judge'))).toEqual({
      code: 'config.scope',
      params: { key: 'models.judge', scope: 'project', reason: 'schema', layer: null },
    });
  });
});

describe('agents role edit', () => {
  it('validates role edit payloads', () => {
    expect(
      AgentRoleEdit.safeParse({
        role: 'build',
        scope: 'user',
        candidates: [{ agent: 'claude', model: 'opus', effort: 'high' }],
      }).success,
    ).toBe(true);
    expect(AgentRoleEdit.safeParse({ role: 'build', scope: 'user', candidates: [] }).success).toBe(false);
  });
});
