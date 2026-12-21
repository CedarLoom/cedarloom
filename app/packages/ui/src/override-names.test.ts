import { describe, expect, it } from 'vitest';
import { askedName, candidateName, effortFits, gradesOf, partsOf, textName, textsName } from './override-names.ts';

describe('override names', () => {
  it('reads a text as kind, scope and value', () => {
    expect(partsOf('model:build:frontier')).toEqual({ kind: 'model', scope: 'build', value: 'frontier' });
    expect(partsOf('model:build:opencode/x:free')).toEqual({ kind: 'model', scope: 'build', value: 'opencode/x:free' });
    expect(partsOf('model:opencode/x:free')).toEqual({ kind: 'model', scope: 'task', value: 'opencode/x:free' });
    expect(partsOf('vendor:codex')).toEqual({ kind: 'vendor', scope: 'task', value: 'codex' });
  });

  it('names a grade by the models the catalogue lists, so another catalogue names it otherwise', () => {
    const opus = { claude: { frontier: ['opus'] } };
    const haiku = { claude: { frontier: ['haiku'] } };
    expect(textName('model:build:frontier', opus)).toContain('Opus');
    expect(textName('model:build:frontier', haiku)).toContain('Haiku');
    expect(textName('model:build:frontier', haiku)).not.toContain('Opus');
    expect(textName('model:build:frontier', {})).not.toContain('Opus');
  });

  it('names a grade by the vendor its step picks, else by every active agent', () => {
    const both = { claude: { frontier: ['opus'] }, codex: { frontier: ['gpt-6.2-sol'] } };
    const all = textName('model:build:frontier', both);
    expect(all).toContain('Opus');
    expect(all).toContain('Sol');
    const picked = textsName(['vendor:build:codex', 'model:build:frontier'], both);
    expect(picked).toContain('Sol');
    expect(picked).not.toContain('Opus');
    // A step without a vendor of its own takes the task's.
    expect(textsName(['vendor:codex', 'model:build:frontier'], both)).not.toContain('Opus');
  });

  it('names an effort by its level and a candidate by its model and effort', () => {
    expect(textName('effort:review:max', {})).not.toBe(textName('effort:review:high', {}));
    expect(candidateName({ agent: 'claude', model: 'opus', effort: 'high' })).toContain('Opus');
    expect(askedName('cl:effort:review:max', {})).not.toBe(askedName('cl:effort:review:high', {}));
    expect(askedName('cl:effort:review:max', {})).not.toContain('cl:');
    expect(askedName('cl:odd:value', {})).toBe('cl:odd:value');
  });

  it('takes the grade table of the issue it names, ignoring case, from tasks of other repositories', () => {
    const byIssue = {
      'acme/app#1': { claude: { frontier: ['opus'] } },
      'acme/site#2': { claude: { frontier: ['haiku'] } },
    };
    expect(textName('model:frontier', gradesOf(byIssue, 'ACME/site#2'))).toContain('Haiku');
    expect(textName('model:frontier', gradesOf(byIssue, 'acme/app#1'))).toContain('Opus');
    expect(gradesOf(byIssue, 'acme/other#3')).toEqual({});
  });
});

describe('efforts by vendor', () => {
  it('offers an effort only where it is valid for the vendor picked, or alone without one', () => {
    const efforts = {
      'effort:build:max': { alone: true, vendors: ['claude'] },
      'effort:build:high': { alone: false, vendors: ['codex'] },
    };
    expect(effortFits(efforts, 'build', 'max', 'claude')).toBe(true);
    expect(effortFits(efforts, 'build', 'max', 'codex')).toBe(false);
    expect(effortFits(efforts, 'build', 'high', null)).toBe(false);
    expect(effortFits(efforts, 'build', 'high', 'codex')).toBe(true);
    expect(effortFits(efforts, 'review', 'max', 'codex')).toBe(true);
  });
});
