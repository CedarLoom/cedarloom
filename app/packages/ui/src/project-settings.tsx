import type { EntryChange, ProjectSettings, SettingsRead } from '@cedarloom/core';
import { Alert, Radio, Stack, Text } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { CloneContext, cloneQuery, configKey } from './config-clone.ts';
import { ownerOf } from './github-page.ts';
import { inTurn } from './in-turn.ts';
import { type Asked, dataOf, Failed, failureOf, Pending, received, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { type CloneReads, type SaveRow, ScopeSettings } from './scope-settings.tsx';
import { ownerEntry, ownerRows, projectRows } from './setting-rows.ts';
import { saveSetting } from './settings-form.tsx';

const projectKey = (repo: string): string[] => ['project', repo];

// The config reads of the clone `clone`, or the user config alone without one, whose models and features stay unread.
const useConfigReads = (client: Api, clone: string | undefined) => {
  const params = { query: cloneQuery(clone) };
  const settings = useAnswer(configKey('settings', clone), () => client.GET('/api/settings', { params }));
  const features = useAnswer(
    configKey('features', clone),
    clone === undefined ? null : () => client.GET('/api/features', { params }),
  );
  const agents = useAnswer(
    configKey('agents', clone),
    clone === undefined ? null : () => client.GET('/api/agents', { params }),
  );
  const states = dataOf(features.answered);
  const setup = dataOf(agents.answered);
  return {
    settings,
    asked: clone === undefined ? [settings] : [settings, features, agents],
    clone: clone === undefined || states === null || setup === null ? null : { features: states, setup },
  };
};

// `children` once every read answered, one loader until then, and an alert for each that failed.
const Answers = ({ asked, children }: { asked: readonly Asked<unknown>[]; children: ReactNode }): ReactNode => {
  if (asked.some(({ answered }) => answered === null)) return <Pending reads={undefined} />;
  return (
    <Stack gap="md">
      {asked.map(({ answered, again }, index) => {
        const message = failureOf(answered);
        return message === null ? null : <Failed key={String(index)} message={message} focus={false} again={again} />;
      })}
      {children}
    </Stack>
  );
};

// Says which settings a project or an organization without a local copy lacks here.
const NoClone = ({ kind }: { kind: 'project' | 'organization' }): ReactNode => (
  <Alert color="gray">{text('ui.project.no-clone', { kind })}</Alert>
);

// Where a change is saved, with what sets the two places apart.
const PlacePick = ({
  place,
  pick,
}: {
  place: 'local' | 'project';
  pick: (place: 'local' | 'project') => void;
}): ReactNode => (
  <Radio.Group<'local' | 'project'>
    label={text('ui.project.places')}
    description={text('ui.project.places.about')}
    value={place}
    onChange={pick}
  >
    <Stack gap="xs" mt="xs">
      {(['local', 'project'] as const).map((option) => (
        <Radio key={option} value={option} label={text('ui.project.place', { place: option })} />
      ))}
    </Stack>
  </Radio.Group>
);

// Saves a setting of a repository's own `watch` entry; the project's settings it answers replace the read, and the user config is read anew.
const saveEntry = (client: Api, queries: QueryClient, body: EntryChange): Promise<string | null> =>
  inTurn('settings', async () => {
    const answer = await client.POST('/api/projects/setting', { body });
    if (answer.data === undefined) return refusalText(answer.error);
    const key = projectKey(body.repo);
    await queries.cancelQueries({ queryKey: key });
    queries.setQueryData(key, received(answer));
    await queries.invalidateQueries({ queryKey: ['settings'] });
    return null;
  });

const ProjectForm = ({
  client,
  repo,
  project,
  read,
  clone,
  field,
  changed,
}: {
  client: Api;
  repo: string;
  project: ProjectSettings;
  read: SettingsRead;
  clone: CloneReads | null;
  field: string | undefined;
  changed: () => void;
}): ReactNode => {
  const [place, setPlace] = useState<'local' | 'project'>('local');
  const queries = useQueryClient();
  const save: SaveRow = async ({ entry }, { path }, value) => {
    if (entry !== null) {
      const failed = await saveEntry(client, queries, { repo, setting: entry, value });
      if (failed === null && entry === 'workMode') changed();
      return failed;
    }
    const failed = await saveSetting(client, queries, { path, scope: place, value }, repo);
    // A limit or a needsHuman of cedarloom.json narrows the entry's.
    if (failed === null) await queries.invalidateQueries({ queryKey: projectKey(repo) });
    return failed;
  };
  return (
    <>
      {read.repo === null ? <NoClone kind="project" /> : <PlacePick place={place} pick={setPlace} />}
      <ScopeSettings
        client={client}
        read={read}
        rows={projectRows(read, project, place)}
        clone={clone}
        owner={ownerOf(repo)}
        place={place}
        save={save}
        field={field}
      />
    </>
  );
};

/** Everything set for the watched repository `repo`, whose local copy is `cloned`, and where each value comes from; `changed` runs after its work mode changed. */
export const ProjectSettingsTab = ({
  client,
  repo,
  cloned,
  field,
  changed,
}: {
  client: Api;
  repo: string;
  cloned: boolean;
  field: string | undefined;
  changed: () => void;
}): ReactNode => {
  const clone = cloned ? repo : undefined;
  const project = useAnswer(projectKey(repo), () =>
    client.GET('/api/projects/settings', { params: { query: { repo } } }),
  );
  const reads = useConfigReads(client, clone);
  const own = dataOf(project.answered);
  const read = dataOf(reads.settings.answered);
  return (
    <CloneContext value={clone}>
      <Answers asked={[project, ...reads.asked]}>
        <Text>{text('ui.project.settings', { kind: 'project' })}</Text>
        {own !== null && read !== null && (
          <ProjectForm
            client={client}
            repo={repo}
            project={own}
            read={read}
            clone={reads.clone}
            field={field}
            changed={changed}
          />
        )}
      </Answers>
    </CloneContext>
  );
};

/** Everything set for all repositories of `owner` on this machine, read in the clone of one of them, `clone`; `changed` runs after a change of its `watch` entry. */
export const OwnerSettings = ({
  client,
  owner,
  clone,
  field,
  changed,
}: {
  client: Api;
  owner: string;
  clone: string | undefined;
  field: string | undefined;
  changed: () => void;
}): ReactNode => {
  const reads = useConfigReads(client, clone);
  const queries = useQueryClient();
  const read = dataOf(reads.settings.answered);
  const save: SaveRow = async ({ entry }, { path }, value) => {
    const at = entry === null || read === null ? null : ownerEntry(read, owner);
    if (entry === null || at === null) return saveSetting(client, queries, { path, scope: 'owner', value }, clone);
    const failed = await saveSetting(client, queries, { path: [...at, entry], scope: 'user', value }, clone);
    if (failed === null) changed();
    return failed;
  };
  return (
    <CloneContext value={clone}>
      <Answers asked={reads.asked}>
        <Text>{text('ui.project.settings', { kind: 'organization' })}</Text>
        {read !== null && (
          <>
            {read.repo === null && <NoClone kind="organization" />}
            <ScopeSettings
              client={client}
              read={read}
              rows={ownerRows(read, owner)}
              clone={reads.clone}
              owner={owner}
              place="owner"
              save={save}
              field={field}
            />
          </>
        )}
      </Answers>
    </CloneContext>
  );
};
