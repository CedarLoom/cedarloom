import { expect, it } from 'vitest';
import { stateAfter } from './score-state.ts';

it('a task reads scored only when its own lines of the output show a grade', () => {
  const graded = 'acme-site-7-1: efficiency efficient (1, passed): No repeated calls.\n';
  const nothing = 'nothing graded: no job of the task was due, or each judge call failed (see the lines above)\n';
  const refused = 'refused: acme/site#7 has no finished job\n';
  expect([graded, nothing, refused].map((output) => stateAfter('acme/site#7', output, true))).toEqual([
    'scored',
    'failed',
    'failed',
  ]);

  const both = `acme/site#7: ${graded}acme/site#9: ${nothing}`;
  expect(['acme/site#7', 'acme/site#9', 'acme/site#11'].map((task) => stateAfter(task, both, false))).toEqual([
    'scored',
    'failed',
    'failed',
  ]);
});
