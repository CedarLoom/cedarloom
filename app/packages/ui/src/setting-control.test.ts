import { describe, expect, it } from 'vitest';
import { knownModelsFromValues } from './setting-control.tsx';

describe('setting control known models', () => {
  it('lists the models of a grade of one model and of a grade that lists several', () => {
    const grades = {
      claude: { frontier: { model: 'opus', effort: 'high' }, standard: { model: 'sonnet' } },
      opencode: { frontier: [{ model: 'zai-org/GLM-5.3' }, { model: 'moonshotai/Kimi-K3.1-Pro' }] },
    };
    expect(knownModelsFromValues({ grades })).toEqual({
      claude: ['opus', 'sonnet'],
      opencode: ['zai-org/GLM-5.3', 'moonshotai/Kimi-K3.1-Pro'],
    });
  });
});
