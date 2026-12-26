import { type BranchRulesRead, ProjectBranchRules } from '@cedarloom/core';
import { whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

/** The rules of the default branch of `repo`, read from its host now, about 18 requests, via `cedarloom project --branch-rules`. */
export const branchRules = async (exec: Exec, repo: string): Promise<Opened<BranchRulesRead>> => {
  const done = await whole(exec, 'cedarloom', ['project', repo, '--branch-rules', '--json'], ProjectBranchRules);
  return done.ok ? { ok: true, value: { read: { ...done.value.branchRules, at: new Date().toISOString() } } } : done;
};
