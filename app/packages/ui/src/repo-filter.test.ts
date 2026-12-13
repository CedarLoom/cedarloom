import { describe, expect, it } from 'vitest';
import { inScope, optionsFor, scopeOf, searchOf, withOrgs } from './repo-filter.ts';

describe('the repository filter', () => {
  it('keeps everything while empty, else the chosen organizations narrowed by the chosen repositories', () => {
    const refs = ['acme/app#3', 'acme/site', 'beta/api#1', 'beta', 'gamma/web'];
    const kept = (orgs: string[], repos: string[]) => refs.filter((ref) => inScope({ orgs, repos }, ref));
    expect(kept([], [])).toEqual(refs);
    expect(kept(['acme', 'beta'], [])).toEqual(['acme/app#3', 'acme/site', 'beta/api#1', 'beta']);
    expect(kept(['acme', 'beta'], ['acme/app'])).toEqual(['acme/app#3', 'beta']);
    expect(kept([], ['gamma/web'])).toEqual(['beta', 'gamma/web']);
  });

  it('drops the chosen repositories outside newly chosen organizations', () => {
    expect(withOrgs({ orgs: [], repos: ['acme/app', 'beta/api'] }, ['beta'])).toEqual({
      orgs: ['beta'],
      repos: ['beta/api'],
    });
    expect(withOrgs({ orgs: ['beta'], repos: ['beta/api'] }, [])).toEqual({ orgs: [], repos: ['beta/api'] });
  });

  it('reads the address without names GitHub cannot have and writes it without empty lists', () => {
    expect(scopeOf({ org: 'acme,-x,acme,2024', repo: 'acme/app,nope' })).toEqual({
      orgs: ['acme', '2024'],
      repos: ['acme/app'],
    });
    expect(scopeOf({ org: 2024 })).toEqual({ orgs: ['2024'], repos: [] });
    expect(scopeOf({ repo: ['acme/app'] })).toEqual({ orgs: [], repos: [] });
    expect(searchOf({ orgs: ['acme', 'beta'], repos: [] })).toEqual({ org: 'acme,beta', repo: undefined });
  });

  it('offers the counted values of the data and keeps a chosen one it lacks at zero', () => {
    const refs = ['acme/app#1', 'acme/app#2', 'acme/site', 'beta/api', 'beta', ''];
    expect(optionsFor(refs, { orgs: [], repos: [] })).toEqual({
      orgs: [
        { value: 'acme', count: 3 },
        { value: 'beta', count: 1 },
      ],
      repos: [
        { value: 'acme/app', count: 2 },
        { value: 'acme/site', count: 1 },
        { value: 'beta/api', count: 1 },
      ],
    });
    expect(optionsFor(refs, { orgs: ['acme'], repos: ['acme/gone'] }).repos).toEqual([
      { value: 'acme/app', count: 2 },
      { value: 'acme/gone', count: 0 },
      { value: 'acme/site', count: 1 },
    ]);
  });
});
