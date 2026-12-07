import { expect, it } from 'vitest';
import { WorkflowName } from './workflow.ts';

it.each(['con', 'prn', 'com0', 'com1', 'lpt0', 'lpt9'])('refuses the Windows device name %s', (name) => {
  expect(WorkflowName.safeParse(name).success).toBe(false);
});

it('takes a name of 64 characters and refuses one of 65', () => {
  expect(WorkflowName.safeParse('a'.repeat(64)).success).toBe(true);
  expect(WorkflowName.safeParse('a'.repeat(65)).success).toBe(false);
});
