// The rules that end the brief of each flow step and follow-up worker (instructions/worker.md). A leaf module: starts/brief.mts imports it.
import { join } from 'node:path';
import { DEVCONTAINER_SCRIPT as SCRIPT } from '@cedarloom/providers/sandbox/registry';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { BRANCH_CHECK } from './alerts.mts';

export const WORKER = join(PLUGIN, 'instructions/worker.md');

// The rules, filled. work: the branch its commits go to and that branch's base, quoted for the shell; null leaves out the branch check,
// for a step that commits nothing and a follow-up, whose own steps name it.
export function workerRules(text: string, work: { branch: string; base: string } | null): string {
  const arg = (name: string) => `'${name.replaceAll("'", "'\\''")}'`;
  const rules = work === null
    ? text.split('\n').filter((line) => !line.includes('{branch-check.mts}')).join('\n')
    : text.replaceAll('{branch-check.mts}', BRANCH_CHECK).replaceAll('{branch}', () => arg(work.branch)).replaceAll('{base}', () => arg(work.base));
  return rules.replaceAll('{devcontainer.mts}', SCRIPT).trimEnd();
}
