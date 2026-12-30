import {
  type EntryChange,
  EntrySetting,
  type FeatureStates,
  type JsonValue,
  settingFields,
  type SettingScope,
} from '@cedarloom/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, use, useEffect, useEffectEvent, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { CloneContext, cloneQuery } from './config-clone.ts';
import { useFeatureSwitch } from './feature-notice.tsx';
import { inTurn } from './in-turn.ts';
import { dataOf, FailedAnswer, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { reread } from './project-reads.ts';
import { errorText } from './request.ts';
import { RefusedLine, SavedLine } from './said.tsx';
import { inOrder, saveSetting } from './setting-change.tsx';
import { settingWrites } from './setting-map.ts';
import { isForEveryone, ownAt, type ShareConfig, type ShareRead } from './share.ts';
import { ShareContext, type Sharing } from './share-row.tsx';
import { forgetShared, sharedKeys } from './shared-keys.ts';

/** Saves a setting of a repository's own `repos` entry, then reads its settings and the user config anew. */
export const saveEntry = (client: Api, queries: QueryClient, body: EntryChange): Promise<string | null> =>
  inTurn('settings', async () => {
    const { data, error } = await client.POST('/api/projects/setting', { body });
    if (data === undefined) return refusalText(error);
    await reread(queries, body.repo);
    return null;
  });

/** Saves a setting of the local copy of `repo`, for the user alone or in its cedarloom.json, whose limits and level narrow the entry's. */
export const saveInProject = async (
  client: Api,
  queries: QueryClient,
  repo: string,
  write: { path: string[]; scope: SettingScope; value: JsonValue },
): Promise<string | null> => {
  const failed = await saveSetting(client, queries, write, repo);
  if (failed === null) await queries.invalidateQueries({ queryKey: ['project', repo] });
  return failed;
};

// The feature or the part of one that the setting `key` switches; undefined for any other setting.
const switchOf = (states: FeatureStates | undefined, key: string): { feature: string; part?: string } | undefined => {
  for (const [feature, state] of Object.entries(states?.features ?? {})) {
    if (state.key === key) return { feature };
    if (state.parts.some((part) => part.key === key)) return { feature, part: key };
  }
  return undefined;
};

interface ProjectShareProps {
  client: Api;
  repo: string;
  from: ShareRead;
  features: FeatureStates | undefined;
}

const fileKey = (repo: string): string[] => ['settings-file', repo];

const useShareConfig = ({ client, repo, from, features }: ProjectShareProps): ShareConfig => {
  const queries = useQueryClient();
  const run = useFeatureSwitch(client);
  const query = cloneQuery(use(CloneContext));
  const save = async (path: string[], scope: 'local' | 'project', value: JsonValue): Promise<string | null> => {
    const switched = switchOf(features, path.join('.'));
    if (switched === undefined || typeof value !== 'boolean')
      return saveInProject(client, queries, repo, { path, scope, value });
    return run(switched.feature, scope, value, switched.part).then(
      () => null,
      (error: unknown) => (error instanceof Error ? errorText(error) : refusalText(undefined)),
    );
  };
  return {
    read: async () => {
      const { data, error } = await client.GET('/api/settings', { params: { query } });
      return data === undefined ? { refused: refusalText(error) } : { from: { ...from, read: data } };
    },
    writeFile: async (path, value) => {
      const refused = await save(path, 'project', value);
      await queries.invalidateQueries({ queryKey: fileKey(repo) });
      return refused;
    },
    writeOwn: (key, value) => {
      const entry = EntrySetting.safeParse(key);
      if (entry.success) return saveEntry(client, queries, { repo, setting: entry.data, value });
      const path = key.split('.');
      const node = settingFields(from.read, 'local').find((field) => field.path.join('.') === key)?.node ?? {};
      return inOrder(settingWrites(from.read, 'local', { path, node, value: ownAt(from, key) }, value), (write) =>
        save(write.path, 'local', write.value),
      );
    },
  };
};

// Takes out the user's own values this browser shared once cedarloom.json holds them for everyone, and says so.
const Settled = ({ repo, from, git, config }: Sharing): ReactNode => {
  const [ended, setEnded] = useState<{ keys: string[]; refused: string | null } | null>(null);
  const isTried = useRef(false);
  const settle = useEffectEvent(async () => {
    if (git === null || isTried.current) return;
    const keys = sharedKeys(repo).filter((key) => isForEveryone(from, key, git));
    if (keys.length === 0) return;
    isTried.current = true;
    const refused = await inOrder(keys, (key) => config.writeOwn(key, null));
    if (refused === null)
      forgetShared(
        repo,
        keys.map((key) => ({ key })),
      );
    setEnded({ keys, refused });
  });
  useEffect(() => {
    void settle();
  }, [git, from.read]);
  if (ended === null) return null;
  const { keys, refused } = ended;
  if (refused !== null) return <RefusedLine message={refused} focus={false} />;
  return (
    <SavedLine name={repo} undo={null} focus={false}>
      {text('ui.share.settled', { keys: keys.join(', '), count: keys.length })}
    </SavedLine>
  );
};

/** The rows of the project `repo` among `children` share the user's own values through its cedarloom.json, whose state in Git is read here. */
export const ProjectShare = ({ children, ...props }: ProjectShareProps & { children: ReactNode }): ReactNode => {
  const { client, repo, from } = props;
  const hasClone = from.read.repo !== null;
  const file = useAnswer(
    fileKey(repo),
    hasClone ? () => client.GET('/api/settings/file', { params: { query: cloneQuery(repo) } }) : null,
    60_000,
  );
  const sharing = { repo, hasClone, from, git: dataOf(file.answered), config: useShareConfig(props) };
  return (
    <ShareContext value={sharing}>
      {hasClone && <FailedAnswer {...file} />}
      {children}
    </ShareContext>
  );
};

/** The line under a project's title once shared values hold for everyone. */
export const ShareSettled = (): ReactNode => {
  const sharing = use(ShareContext);
  return sharing !== null && <Settled {...sharing} />;
};
