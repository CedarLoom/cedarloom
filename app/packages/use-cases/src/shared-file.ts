import { type SettingValues, type SharedFile, withoutSecrets } from '@cedarloom/core';
import type { Exec } from './command-runner.ts';
import { settingsOf } from './config-file.ts';
import type { Opened } from './opened.ts';
import { readGit } from './watcher-control.ts';

const FILE = 'cedarloom.json';

// The settings of cedarloom.json in the commit `ref` names, without secrets.
const fileAt = async (exec: Exec, ref: string): Promise<SettingValues | null> => {
  const listed = await readGit(exec, ['ls-tree', '--name-only', ref, '--', FILE]);
  if (listed === null) return null;
  if (listed === '') return {};
  const held = await readGit(exec, ['cat-file', 'blob', `${ref}:${FILE}`]);
  const settings = held === null ? null : settingsOf(held);
  return settings && withoutSecrets(settings).values;
};

/** What the clone `exec` runs in committed of its cedarloom.json, and what its main branch held at the last fetch, without a network call. */
export const sharedFile = async (exec: Exec): Promise<Opened<SharedFile>> => {
  const [committed, merged] = await Promise.all([fileAt(exec, 'HEAD'), fileAt(exec, 'refs/remotes/origin/HEAD')]);
  return { ok: true, value: { committed, merged } };
};
