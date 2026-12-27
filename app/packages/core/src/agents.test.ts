import { describe, expect, it } from 'vitest';
import { addCandidate, agentScopeRefusal, removeCandidate, reorderCandidates, roleAllowedInProject } from './agents.ts';
import { choiceValid, formsOf, switchedChoice, type ModelChoice } from './model-choice.ts';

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

describe('a model choice in another form', () => {
  const opus = { agent: 'claude', model: 'opus', effort: 'high' };
  const start = { grade: 'standard' as const, candidates: [opus] };
  const single: ModelChoice = { form: 'models', candidates: [opus] };

  it('starts each class with the one value, and one value with the critical class one', () => {
    const classes = switchedChoice('build', single, 'classes', start);
    expect(classes).toEqual({
      form: 'classes',
      classes: { low: single, medium: single, high: single, critical: single },
    });
    expect(switchedChoice('build', classes, 'models', start)).toEqual(single);
    expect(switchedChoice('build', classes, 'grade', start)).toEqual({
      form: 'grade',
      grade: 'standard',
      effort: null,
    });
    expect(switchedChoice('fableFallback', { form: 'wait' }, 'models', start)).toEqual(single);
    expect(formsOf('fableFallback')).toEqual(['wait', 'models']);
    expect(formsOf('review', true)).toEqual(['reviewers', 'grade']);
  });

  it('is not saved while it sets nothing or names no model', () => {
    const unset = { form: 'unset' as const };
    expect(choiceValid({ form: 'classes', classes: { low: unset, medium: unset, high: unset, critical: unset } })).toBe(
      false,
    );
    expect(choiceValid({ form: 'models', candidates: [{ ...opus, model: ' ' }] })).toBe(false);
    expect(choiceValid({ form: 'reviewers', reviewers: [{ kept: 'codex review' }] })).toBe(true);
  });
});
