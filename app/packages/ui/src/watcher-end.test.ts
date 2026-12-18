import { describe, expect, it } from 'vitest';
import { endOf } from './watcher-end.ts';

describe('watcher end', () => {
  it('splits the ended line into its time, level and reason', () => {
    expect(endOf('2026-12-14T07:48:23.830Z error ended: signal SIGTERM after 9.5 h, 2 workers alive')).toEqual({
      time: '2026-12-14T07:48:23.830Z',
      level: 'error',
      reason: 'signal SIGTERM after 9.5 h, 2 workers alive',
    });
  });

  it('takes a bare time as the time without a reason', () => {
    expect(endOf('2026-12-14T07:48:23.830Z')).toEqual({ time: '2026-12-14T07:48:23.830Z', level: '', reason: '' });
  });

  it('leaves a line without a time as text', () => {
    expect(endOf('ended: signal SIGTERM after 9.5 h')).toBeNull();
  });
});
