import { expect, it } from 'vitest';
import { modelOffers, withModelAt } from './model-choice.ts';

const inherited = { low: 'standard', medium: 'standard', high: 'standard', critical: 'frontier' };

it('a model for one risk keeps what the others run, and a risk that runs what applies anyway is not written', () => {
  expect(withModelAt(undefined, inherited, 'low', 'fast')).toEqual({ low: 'fast' });
  expect(withModelAt('frontier', inherited, 'low', 'fast')).toEqual({
    low: 'fast',
    medium: 'frontier',
    high: 'frontier',
    critical: 'frontier',
  });
  expect(withModelAt({ '//': 'why', low: 'fast', high: 'fast' }, inherited, 'low', 'standard')).toEqual({
    '//': 'why',
    high: 'fast',
  });
  expect(withModelAt({ low: 'fast' }, inherited, 'low', 'standard')).toBeNull();
});

it('a model of a model server is offered only to build at low and medium risk', () => {
  const served = { agent: 'opencode', model: 'gpu/open-1', effort: null };
  const value = [{ agent: 'opencode', model: 'gpu/open-1' }];
  const offers = (role: 'build' | 'verify', risk: 'medium' | 'high' | null) =>
    modelOffers(role, [served], ['gpu'], risk);
  expect(offers('build', 'medium')).toEqual(['fast', 'standard', 'frontier', value]);
  expect(offers('build', 'high')).toEqual(['fast', 'standard', 'frontier']);
  expect(offers('build', null)).toEqual(['fast', 'standard', 'frontier']);
  expect(offers('verify', 'medium')).toEqual(['fast', 'standard', 'frontier']);
});
