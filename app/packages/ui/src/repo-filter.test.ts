import { describe, expect, it } from 'vitest';
import {
  draftOf,
  hiddenOf,
  inScope,
  measureQuery,
  optionsFor,
  scopeOf,
  searchOf,
  toggleOrg,
  toggleRepo,
} from './repo-filter.ts';

describe('the repository filter', () => {
  it('keeps everything while empty, else the chosen repositories and the chosen organizations they do not narrow', () => {
    const refs = ['acme/app#3', 'acme/site', 'beta/api#1', 'beta', 'gamma/web'];
    const kept = (orgs: string[], repos: string[]) => refs.filter((ref) => inScope({ orgs, repos }, ref));
    expect(kept([], [])).toEqual(refs);
    expect(kept(['acme', 'beta'], [])).toEqual(['acme/app#3', 'acme/site', 'beta/api#1', 'beta']);
    expect(kept(['acme', 'beta'], ['acme/app'])).toEqual(['acme/app#3', 'beta/api#1', 'beta']);
    expect(kept([], ['gamma/web'])).toEqual(['beta', 'gamma/web']);
  });

  it('reads the address without names GitHub cannot have and writes it without empty lists', () => {
    expect(scopeOf({ org: 'acme,-x,acme,2024', repo: 'acme/app,nope' })).toEqual({
      orgs: ['acme', '2024'],
      repos: ['acme/app'],
    });
    expect(scopeOf({ org: 2024 })).toEqual({ orgs: ['2024'], repos: [] });
    expect(scopeOf({ org: 'beta', repo: 'acme/app,beta/api' })).toEqual({
      orgs: ['beta'],
      repos: ['acme/app', 'beta/api'],
    });
    const many = Array.from({ length: 60 }, (_, index) => `acme/r${String(index)}`);
    expect(scopeOf({ repo: many.join(',') }).repos).toEqual(many.slice(0, 50));
    expect(scopeOf({ repo: ['acme/app'] })).toEqual({ orgs: [], repos: [] });
    expect(searchOf({ orgs: ['acme', 'beta'], repos: [] })).toEqual({ org: 'acme,beta', repo: undefined });
  });
});

describe('the filter options', () => {
  it('offers the counted values of the data and keeps a chosen one it lacks at zero', () => {
    const refs = ['acme/app#1', 'acme/app#2', 'acme/site', 'beta/api', 'beta', ''];
    expect(optionsFor({ refs, names: [] }, { orgs: [], repos: [] })).toEqual({
      orgs: [
        { value: 'acme', count: 3 },
        { value: 'beta', count: 1 },
      ],
      repos: [
        { value: 'acme/app', count: 2 },
        { value: 'acme/site', count: 1 },
        { value: 'beta/api', count: 1 },
      ],
      unknown: 0,
    });
    expect(optionsFor({ refs, names: [] }, { orgs: ['acme'], repos: ['zeta/gone'] })).toEqual({
      orgs: [
        { value: 'acme', count: 3 },
        { value: 'beta', count: 1 },
        { value: 'zeta', count: 0 },
      ],
      repos: [
        { value: 'acme/app', count: 2 },
        { value: 'acme/site', count: 1 },
        { value: 'beta/api', count: 1 },
        { value: 'zeta/gone', count: 0 },
      ],
      unknown: 0,
    });
  });
});

describe('records without a repository', () => {
  it('groups them as the unknown repository while no filter is on, and hides and counts them while one is', () => {
    const refs = ['acme/app', null, 'acme/app#2', null];
    expect(optionsFor({ refs, names: [] }, { orgs: [], repos: [] })).toEqual({
      orgs: [{ value: 'acme', count: 2 }],
      repos: [{ value: 'acme/app', count: 2 }],
      unknown: 2,
    });
    expect(refs.filter((ref) => inScope({ orgs: [], repos: [] }, ref))).toEqual(refs);
    expect(refs.filter((ref) => inScope({ orgs: ['acme'], repos: [] }, ref))).toEqual(['acme/app', 'acme/app#2']);
    expect(refs.filter((ref) => inScope({ orgs: [], repos: ['beta/api'] }, ref))).toEqual([]);
    expect(optionsFor({ refs, names: [] }, { orgs: ['acme'], repos: [] }).unknown).toBe(0);
    expect(hiddenOf({ orgs: [], repos: [] }, refs)).toBe(0);
    expect(hiddenOf({ orgs: ['acme'], repos: [] }, refs)).toBe(2);
  });
});

it('matches organizations and repositories in any case', () => {
  expect(inScope({ orgs: ['acme'], repos: ['acme/app'] }, 'Acme/App#3')).toBe(true);
  expect(inScope({ orgs: ['ACME'], repos: [] }, 'acme/site')).toBe(true);
  expect(inScope({ orgs: [], repos: ['acme/app'] }, 'Acme/Site')).toBe(false);
});

describe('the options a view names', () => {
  it('offers the named repositories, at zero beside counted items and without a count where the view counts none', () => {
    const names = ['acme/site', 'beta/api'];
    expect(optionsFor({ refs: ['acme/site', 'acme/site'], names }, { orgs: [], repos: [] })).toEqual({
      orgs: [
        { value: 'acme', count: 2 },
        { value: 'beta', count: 0 },
      ],
      repos: [
        { value: 'acme/site', count: 2 },
        { value: 'beta/api', count: 0 },
      ],
      unknown: 0,
    });
    expect(optionsFor({ refs: null, names }, { orgs: ['beta'], repos: [] })).toEqual({
      orgs: [
        { value: 'acme', count: null },
        { value: 'beta', count: null },
      ],
      repos: [
        { value: 'acme/site', count: null },
        { value: 'beta/api', count: null },
      ],
      unknown: 0,
    });
  });
});

describe('the scope of the measures', () => {
  it('asks the measures for the chosen repositories, else the chosen organizations, else everything', () => {
    expect(measureQuery({ orgs: ['acme'], repos: ['acme/app'] })).toEqual({ repo: ['acme/app'] });
    expect(measureQuery({ orgs: ['acme', 'gone'], repos: ['Acme/app'] })).toEqual({
      repo: ['Acme/app'],
      owner: ['gone'],
    });
    expect(measureQuery({ orgs: ['acme', 'beta'], repos: [] })).toEqual({ owner: ['acme', 'beta'] });
    expect(measureQuery({ orgs: [], repos: [] })).toEqual({});
  });
});

describe('the filter panel draft', () => {
  const known = ['acme/app', 'acme/site', 'beta/api'];

  it('keeps picked repositories as repositories, and splits a whole organization when one is unpicked', () => {
    const one = toggleRepo({ orgs: [], repos: [] }, 'acme/app', known);
    expect(one).toEqual({ orgs: [], repos: ['acme/app'] });
    expect(toggleRepo(one, 'acme/site', known)).toEqual({ orgs: [], repos: ['acme/app', 'acme/site'] });
    expect(toggleRepo({ orgs: ['acme'], repos: [] }, 'acme/app', known)).toEqual({ orgs: [], repos: ['acme/site'] });
    expect(toggleOrg({ orgs: [], repos: ['acme/app', 'beta/api'] }, 'acme')).toEqual({
      orgs: ['acme'],
      repos: ['beta/api'],
    });
  });

  it('keeps a whole organization the data lacks beside repositories, in any case', () => {
    const draft = toggleOrg({ orgs: [], repos: ['beta/api'] }, 'Gone');
    expect(draft).toEqual({ orgs: ['Gone'], repos: ['beta/api'] });
    expect(draftOf({ orgs: ['gone', 'acme'], repos: ['Acme/app'] })).toEqual({ orgs: ['gone'], repos: ['Acme/app'] });
    expect(toggleRepo({ orgs: ['ACME'], repos: [] }, 'acme/app', known)).toEqual({ orgs: [], repos: ['acme/site'] });
    expect(toggleOrg({ orgs: ['ACME'], repos: [] }, 'acme')).toEqual({ orgs: [], repos: [] });
    expect(inScope(draft, 'gone/x#1')).toBe(true);
    expect(inScope(draft, 'beta/web#1')).toBe(false);
  });
});
