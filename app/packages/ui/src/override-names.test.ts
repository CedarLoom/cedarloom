import { describe, expect, it } from 'vitest';
import { askedName, candidateName, partsOf, textName, textsName } from './override-names.ts';

const grades = {
  claude: { frontier: ['opus'], standard: ['sonnet'] },
  codex: { frontier: ['gpt-6.2-sol'] },
};

describe('override names', () => {
  it('reads a text as kind, scope and value', () => {
    expect(partsOf('model:build:frontier')).toEqual({ kind: 'model', scope: 'build', value: 'frontier' });
    expect(partsOf('model:build:opencode/x:free')).toEqual({ kind: 'model', scope: 'build', value: 'opencode/x:free' });
    expect(partsOf('model:opencode/x:free')).toEqual({ kind: 'model', scope: 'task', value: 'opencode/x:free' });
    expect(partsOf('vendor:codex')).toEqual({ kind: 'vendor', scope: 'task', value: 'codex' });
  });

  it('names a grade with the first model of each active agent, an effort and a vendor', () => {
    expect(textName('model:build:frontier', grades)).toBe('Build: Frontier (Claude Opus, Codex GPT 6.2 Sol)');
    expect(textName('effort:review:max', grades)).toBe('Review effort: Max');
    expect(textName('vendor:verify:codex', grades)).toBe('Verify vendor: Codex');
    expect(textName('effort:xhigh', grades)).toBe('All steps effort: Extra high');
  });

  it('names a grade with the models of the vendor its step picks', () => {
    const texts = ['vendor:build:codex', 'model:build:frontier', 'effort:build:high'];
    expect(textsName(texts, grades)).toBe(
      'Build vendor: Codex, Build: Frontier (Codex GPT 6.2 Sol), Build effort: High',
    );
  });

  it('names a grade alone while the grade table is not read', () => {
    expect(textName('model:standard', {})).toBe('All steps: Standard');
  });

  it('names what a run recorded: a label by its kind, a candidate by its model and effort', () => {
    expect(askedName('cl:effort:review:max', {})).toBe('Review effort: Max');
    expect(askedName('model:build:fast', {})).toBe('Build: Fast');
    expect(askedName('cl:odd:value', {})).toBe('cl:odd:value');
    expect(candidateName({ agent: 'claude', model: 'opus', effort: 'high' })).toBe('Claude Opus, High');
  });
});
