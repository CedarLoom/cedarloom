import { type ProjectChange, WatchPlan } from '@cedarloom/core';
import { type Exec } from './command-runner.ts';
import { type Opened } from './opened.ts';
import { printed, whole } from './command-output.ts';

/** What watching the repository of `folder`, or the owner or repository `name` names, would bring. */
export const watchPlan = (exec: Exec, of: { folder: string } | { name: string }): Promise<Opened<WatchPlan>> =>
  whole(
    exec,
    'cedarloom',
    ['watch', 'plan', ...('folder' in of ? ['--folder', of.folder] : [of.name]), '--json'],
    WatchPlan,
  );

const argsOf = (change: ProjectChange): string[] => {
  if (change.change === 'folder') return ['add', change.target, change.path];
  if (change.change !== 'add') return [change.change, change.target];
  const path = change.path === null ? [] : [change.path];
  return ['add', change.target, ...path, '--mode', change.workMode, '--labels'];
};

/** Makes `change` with `cedarloom watch`, which writes the user config, creates the missing labels and wakes the watcher. */
export const changeProject = (exec: Exec, change: ProjectChange): Promise<Opened<string>> =>
  printed(exec, 'cedarloom', ['watch', ...argsOf(change)]);
