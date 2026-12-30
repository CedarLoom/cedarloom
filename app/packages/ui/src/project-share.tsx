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
import { inOrder, saveSetting, type When } from './setting-change.tsx';
import { settingWrites } from './setting-map.ts';
import { isForEveryone, ownAt, type ShareConfig, type ShareRead } from './share.ts';
import { ShareContext, type Sharing } from './share-row.tsx';
import { forgetShared, sharedKeys } from './shared-keys.ts';

/** Saves a setting of a repository's own `repos` entry, then reads its settings and the user config anew; with `when`, only where that holds in its turn. */
export const saveEntry = (client: Api, queries: QueryClient, body: EntryChange, when?: When): Promise<string | null> =>
  inTurn('settings', async () => {
    if (when !== undefined && !(await when())) return null;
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
  write: { path: string[]; scope: SettingScope; value: JsonValue; when?: When | undefined },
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

// A call that got no answer is refused too, so what was written before it can be taken back.
const refusalOf = (error: unknown): string => (error instanceof Error ? errorText(error) : refusalText(undefined));

const fileKey = (repo: string): string[] => ['settings-file', repo];

const useShareConfig = ({ client, repo, from, features }: ProjectShareProps): ShareConfig => {
  const queries = useQueryClient();
  const run = useFeatureSwitch(client);
  const query = cloneQuery(use(CloneContext));
  const save = async (
    path: string[],
    scope: 'local' | 'project',
    value: JsonValue,
    when?: When,
  ): Promise<string | null> => {
    const switched = switchOf(features, path.join('.'));
    if (switched === undefined || typeof value !== 'boolean')
      return saveInProject(client, queries, repo, { path, scope, value, when }).catch(refusalOf);
    return run(switched.feature, scope, value, switched.part).then(() => null, refusalOf);
  };
  return {
    read: async () => {
      try {
        const { data, error } = await client.GET('/api/settings', { params: { query } });
        return data === undefined ? { refused: refusalText(error) } : { from: { ...from, read: data } };
      } catch (error) {
        return { refused: refusalOf(error) };
      }
    },
    writeFile: async (path, value) => {
      const refused = await save(path, 'project', value);
      await queries.invalidateQueries({ queryKey: fileKey(repo) });
      return refused;
    },
    writeOwn: (key, value, when) => {
      const entry = EntrySetting.safeParse(key);
      if (entry.success) return saveEntry(client, queries, { repo, setting: entry.data, value }, when).catch(refusalOf);
      const path = key.split('.');
      const node = settingFields(from.read, 'local').find((field) => field.path.join('.') === key)?.node ?? {};
      return inOrder(settingWrites(from.read, 'local', { path, node, value: ownAt(from, key) }, value), (write) =>
        save(write.path, 'local', write.value, when),
      );
    },
  };
};

// Takes out the user's own values this browser shared once cedarloom.json holds them for everyone, and says so.
const Settled = ({ repo, from, git, config }: Sharing): ReactNode => {
  const [ended, setEnded] = useState<{ keys: string[]; refused: string | null } | null>(null);
  const isSettling = useRef(false);
  const settle = useEffectEvent(async () => {
    if (git === null || isSettling.current) return;
    const shared = sharedKeys(repo).filter((key) => isForEveryone(from, key, git));
    if (shared.length === 0) return;
    isSettling.current = true;
    const keys: string[] = [];
    const refused = await inOrder(shared, async (key) => {
      // Asked once, in the turn of the first write: a save made since keeps its value.
      let held: Promise<boolean> | undefined;
      const isHeld = async (): Promise<boolean> => {
        const now = await config.read();
        return 'from' in now && isForEveryone(now.from, key, git);
      };
      const why = await config.writeOwn(key, null, () => (held ??= isHeld()));
      if (why === null && (await held) === true) keys.push(key);
      return why;
    });
    isSettling.current = false;
    forgetShared(
      repo,
      keys.map((key) => ({ key })),
    );
    if (refused !== null || keys.length > 0) setEnded({ keys, refused });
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
