import { describe, expect, it } from 'vitest';
import { matchScore, rankEntries } from './command-rank.ts';

const entry = (id: string, label: string, group = 'View', keywords?: string) => ({ id, label, group, keywords });

const NOW = Date.parse('2026-12-17T12:00:00Z');

describe('rankEntries', () => {
  const entries = [
    entry('board', 'Board'),
    entry('merge', 'Ready to merge', 'Inbox'),
    entry('remote', 'Remote merge rules'),
    entry('bug', 'Report a bug', 'GitHub', 'issue feedback'),
  ];

  it('matches the letters of each word in order, at word starts first', () => {
    expect(rankEntries(entries, 'rdy mrg', {}, NOW).map(({ id }) => id)).toEqual(['merge']);
    const near = [entry('rome', 'Rome'), entry('remote', 'Remote merge')];
    expect(rankEntries(near, 'rm', {}, NOW).map(({ id }) => id)).toEqual(['remote', 'rome']);
  });

  it('ranks one run above letters strewn over words, and starts each word of the query at a word start', () => {
    const actions = [
      entry('owner', 'Set autonomy.level to none in the project config', 'Settings'),
      entry('stop', 'Stop the watcher', 'Actions'),
    ];
    expect(rankEntries(actions, 'stop', {}, NOW).map(({ id }) => id)).toEqual(['stop', 'owner']);
    expect(rankEntries(actions, 'watcher', {}, NOW).map(({ id }) => id)).toEqual(['stop']);
    expect(rankEntries([entry('health', 'Systemzustand')], 'zustand', {}, NOW).map(({ id }) => id)).toEqual(['health']);
  });

  it('matches the group and keywords below the label', () => {
    expect(rankEntries(entries, 'feedback', {}, NOW).map(({ id }) => id)).toEqual(['bug']);
    const named = [entry('tagged', 'Report', 'GitHub', 'bug'), entry('named', 'Report a bug')];
    expect(rankEntries(named, 'bug', {}, NOW).map(({ id }) => id)).toEqual(['named', 'tagged']);
    expect(matchScore('ho', 'Theme', ['Actions'])).toBeNull();
  });

  it('puts frequent and recent picks before equal matches', () => {
    expect(rankEntries(entries, 'rm', {}, NOW).map(({ id }) => id)).toEqual(['merge', 'remote']);
    const picks = { remote: { count: 3, last: NOW - 3_600_000 } };
    expect(rankEntries(entries, 'rm', picks, NOW).map(({ id }) => id)).toEqual(['remote', 'merge']);
  });

  it('finds nothing when a word misses', () => {
    expect(rankEntries(entries, 'board zz', {}, NOW)).toEqual([]);
  });
});
