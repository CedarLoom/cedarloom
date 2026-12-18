import { describe, expect, it } from 'vitest';
import { keepPicks, readPicks, recentIds, withPick } from './command-picks.ts';

const stored = (value: string) => ({ getItem: () => value });

describe('picks', () => {
  it('counts a pick again and lists the newest first', () => {
    const picks = withPick(withPick(withPick({}, 'a', 1), 'b', 2), 'a', 3);
    expect(picks).toEqual({ a: { count: 2, last: 3 }, b: { count: 1, last: 2 } });
    expect(recentIds(picks)).toEqual(['a', 'b']);
  });

  it('keeps the latest 50', () => {
    let picks = {};
    for (let at = 0; at < 51; at++) picks = withPick(picks, `id${String(at)}`, at);
    expect(Object.keys(picks)).toHaveLength(50);
    expect(Object.hasOwn(picks, 'id0')).toBe(false);
  });

  it('reads only well-formed picks from storage', () => {
    expect(readPicks(stored('{"a":{"count":1,"last":2},"b":{"count":"x"},"c":{"count":-5,"last":0}}'))).toEqual({
      a: { count: 1, last: 2 },
    });
    expect(readPicks(stored('not json'))).toEqual({});
    expect(readPicks(stored('[1]'))).toEqual({});
  });

  it('ignores storage write errors when keeping picks', () => {
    const failing = {
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(() => keepPicks(failing, { a: { count: 1, last: 2 } })).not.toThrow();
  });
});
