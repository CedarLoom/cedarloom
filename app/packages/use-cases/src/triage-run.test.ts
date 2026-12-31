import { expect, test } from 'vitest';
import type { Exec, Executed } from './command-runner.ts';
import { triageRuns } from './machine.ts';

test('a repository has one paid triage at a time, and a stopped one says so', async () => {
  const ran = Promise.withResolvers<Executed>();
  const commands: string[] = [];
  const exec: Exec = (command, args) => {
    commands.push([command, ...args].join(' '));
    return ran.promise;
  };
  const runs = triageRuns(exec);
  runs.start({ repo: 'acme/site' });
  expect(runs.start({ repo: 'Acme/Site' })).toEqual({ running: true });
  expect(commands).toEqual(['cedarloom triage acme/site --json']);
  ran.reject(new Error('The command was stopped'));
  await expect.poll(() => runs.read({ repo: 'acme/site' }).running).toBe(false);
  expect(runs.read({ repo: 'acme/site' }).refusal?.code).toBe('command.stopped');
});
