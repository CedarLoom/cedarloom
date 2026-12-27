import { describe, expect, it } from 'vitest';
import { drain, inTurn } from './in-turn.ts';

describe('saves take turns', () => {
  it('runs a save after the save before it on the same read, and a save of another read at once', async () => {
    const order: string[] = [];
    const gate = Promise.withResolvers<void>();
    const first = inTurn('settings', async () => {
      await gate.promise;
      order.push('first');
    });
    const second = inTurn('settings', async () => {
      order.push('second');
    });
    await inTurn('extensions', async () => {
      order.push('other');
    });
    gate.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(['other', 'first', 'second']);
  });

  it('still runs the next save after a failing save rejects', async () => {
    const order: string[] = [];
    const first = inTurn('settings', async () => {
      order.push('first');
      throw new Error('network');
    });
    const second = inTurn('settings', async () => {
      order.push('second');
      return 'ok';
    });
    await expect(first).rejects.toThrow('network');
    await expect(second).resolves.toBe('ok');
    expect(order).toEqual(['first', 'second']);
  });
});

describe('an Undo of several steps', () => {
  it('starts again at the first step left after a refusal', async () => {
    const ran: string[] = [];
    let refused = false;
    const steps = [
      async () => ran.push('a'),
      async () => {
        if (!refused) {
          refused = true;
          throw new Error('refused');
        }
        ran.push('b');
      },
    ];
    await expect(drain(steps)).rejects.toThrow('refused');
    await drain(steps);
    expect(ran).toEqual(['a', 'b']);
  });
});
