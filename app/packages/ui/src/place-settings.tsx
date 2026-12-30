import {
  type ChoiceRisk,
  type EntryChange,
  type ProjectSettings,
  type SettingsRead,
  settingFields,
} from '@cedarloom/core';
import { Alert, Anchor, Radio, Stack, Text, Title } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { CloneContext, cloneQuery, configKey } from './config-clone.ts';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { ownerOf } from './github-page.ts';
import { GuardRules } from './guards.tsx';
import { inTurn } from './in-turn.ts';
import { Empty } from './listing.tsx';
import { Answers, dataOf, FailedAnswer, refusalText, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { reread } from './project-reads.ts';
import { type CloneReads, type SaveRow, ScopeTopic, switchKeys } from './scope-settings.tsx';
import { saveSetting } from './setting-change.tsx';
import { JumpContext } from './setting-jump.ts';
import {
  covers,
  onTriggersPage,
  ownerEntry,
  ownerRows,
  type Place,
  projectRows,
  reviewedNow,
  setHere,
  type SettingRow,
  valueAt,
} from './setting-rows.ts';
import { isOfGuardRules } from './settings-form.tsx';
import { Frame, headlineOf, Lines, pageLink, type SettingsPage, TopicLines, topicName } from './settings-frame.tsx';
import { type Topic, topicOf, TOPICS } from './settings-topics.ts';
import type { TopicSearch } from './view-search.ts';
import type { WatchedRepos } from './watched-repos.ts';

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

/** What the settings of an organization or a project show and write. */
interface Placed {
  kind: 'project' | 'organization';
  /** Its name, as the address holds it. */
  name: string;
  read: SettingsRead;
  clone: CloneReads | null;
  rows: readonly SettingRow[];
  entry: readonly string[] | null;
  owner: string;
  scope: Place;
  /** The configs of the clone whose values are its own. */
  layers: readonly Place[];
  save: SaveRow;
  repos: readonly string[];
  reviewed: readonly ChoiceRisk[];
  /** Above its rows. */
  above: ReactNode;
}

interface PageProps {
  client: Api;
  page: SettingsPage | undefined;
  search: TopicSearch;
}

// The keys the place sets itself, of its rows, its feature switches and its models.
const ownKeys = ({ read, rows, clone, entry, layers }: Placed): ReadonlySet<string> => {
  const models = (read.repo === null ? [] : layers)
    .flatMap((layer) => settingFields(read, layer))
    .filter(({ path, value }) => path[0] === 'models' && value !== undefined);
  return new Set([
    ...rows.filter(({ id }) => setHere(read, entry, layers, id)).map(({ id }) => id),
    ...switchKeys(clone).filter((key) =>
      layers.some((layer) => valueAt(read.values[layer], key.split('.')) !== undefined),
    ),
    ...models.map(({ path }) => path.join('.')),
  ]);
};

// Whether the place has a row for the key: one of its rows, a model or a feature of its clone, or a rule of the guard.
const hasRow = ({ rows, clone }: Placed, key: string): boolean =>
  /^guard\.rules(\.|$)/.test(key) ||
  (clone !== null && /^(models|features)\./.test(key)) ||
  rows.some(({ id }) => covers(id, key));

// The key of the row the address leads to: of a feature named by its own name, its switch or its first part; of a group, its
// first row.
const jumpOf = ({ rows, clone }: Placed, key: string | undefined): string | undefined => {
  if (key === undefined) return undefined;
  const feature = clone?.features.features[key.replace(/^features\./, '')];
  if (key.startsWith('features.') && feature !== undefined) return feature.key ?? feature.parts[0]?.key;
  const ids = rows.map(({ id }) => id);
  return ids.includes(key) ? key : (ids.find((id) => covers(id, key)) ?? key);
};

// How many settings of the topic only all projects can set.
const onlyForAll = (placed: Placed, topic: Topic): number =>
  placed.read.repo === null
    ? 0
    : [...settingFields(placed.read, 'user'), ...settingFields(placed.read, 'host')].filter((field) => {
        const key = field.path.join('.');
        return (
          topicOf(key)?.topic === topic &&
          field.path[0] !== 'features' &&
          !isOfGuardRules(field) &&
          !onTriggersPage(field) &&
          !hasRow(placed, key)
        );
      }).length;

const topicProps = (client: Api, placed: Placed) => ({
  client,
  read: placed.read,
  clone: placed.clone,
  rows: placed.rows,
  entry: placed.entry,
  owner: placed.owner,
  place: placed.scope,
  save: placed.save,
  repo: placed.kind === 'project' ? placed.name : undefined,
  repos: placed.repos,
  reviewed: placed.reviewed,
});

const TopicPage = ({
  client,
  search,
  placed,
  topic,
}: Pick<PageProps, 'client' | 'search'> & { placed: Placed; topic: Topic }): ReactNode => {
  const { kind, name, clone } = placed;
  const rest = onlyForAll(placed, topic);
  const repoPlace = clone === null ? { repo: name } : { clone: name };
  return (
    <>
      <ScopeTopic {...topicProps(client, placed)} topic={topic} />
      {topic === 'guards' && (
        <GuardRules client={client} search={search} place={kind === 'project' ? repoPlace : { owner: name }} />
      )}
      {topic === 'connect' && kind === 'project' && (
        <ExtensionSlotSection client={client} slot="settings.section" contexts={[{ repo: name }]} />
      )}
      {rest > 0 && (
        <Text size="sm" c="dimmed">
          {text('ui.settings.only-all', { count: rest })}{' '}
          <Anchor
            size="sm"
            renderRoot={(props) => (
              <Link to="/settings/$topic" params={{ topic }} search={{ place: undefined }} {...props} />
            )}
          >
            {text('ui.settings.show-all')}
          </Anchor>
        </Text>
      )}
    </>
  );
};

// What the place sets itself, by topic.
const Different = ({ client, placed, own }: { client: Api; placed: Placed; own: ReadonlySet<string> }): ReactNode => {
  if (own.size === 0) return <Text c="dimmed">{text('ui.settings.nothing-different', { place: placed.name })}</Text>;
  return TOPICS.filter((topic) => [...own].some((key) => topicOf(key)?.topic === topic)).map((topic) => (
    <Stack key={topic} gap="sm">
      <Title order={2} size="h4">
        {topicName(topic)}
      </Title>
      <ScopeTopic {...topicProps(client, placed)} topic={topic} only={own} />
    </Stack>
  ));
};

// The entry page of a place: what differs there and the topics, each with what holds in it.
const Entry = ({ placed, own }: { placed: Placed; own: ReadonlySet<string> }): ReactNode => {
  const { kind, name, read, rows, clone } = placed;
  const valueOf = (key: string) =>
    Object.values(clone?.features.features ?? {}).find((state) => state.key === key)?.on ??
    rows.find(({ id }) => id === key)?.value;
  return (
    <>
      <Text>{text('ui.project.settings', { kind })}</Text>
      <Lines
        lines={[
          {
            id: 'changed',
            to: pageLink('changed', text('ui.settings.different')),
            about: text('ui.settings.different-count', { count: own.size, place: name }),
          },
        ]}
      />
      <TopicLines aboutOf={(topic) => headlineOf(read, topic, valueOf)} />
    </>
  );
};

const PlaceShown = ({ client, page, search, placed }: PageProps & { placed: Placed }): ReactNode => {
  const own = ownKeys(placed);
  const body = (): ReactNode => {
    if (page === undefined) return <Entry placed={placed} own={own} />;
    if (page === 'changed') return <Different client={client} placed={placed} own={own} />;
    return <TopicPage key={page} client={client} search={search} placed={placed} topic={page} />;
  };
  return (
    <Frame
      read={placed.read}
      page={page}
      place={placed.name}
      changed={own.size}
      countOf={(topic) => [...own].filter((key) => topicOf(key)?.topic === topic).length}
      has={(key) => hasRow(placed, key)}
    >
      {placed.above}
      <JumpContext value={jumpOf(placed, search.key)}>{body()}</JumpContext>
    </Frame>
  );
};

// Saves a setting of a repository's own `repos` entry, then reads its settings and the user config anew.
const saveEntry = (client: Api, queries: QueryClient, body: EntryChange): Promise<string | null> =>
  inTurn('settings', async () => {
    const { data, error } = await client.POST('/api/projects/setting', { body });
    if (data === undefined) return refusalText(error);
    await reread(queries, body.repo);
    return null;
  });

const ProjectForm = ({
  repo,
  project,
  read,
  clone,
  changed,
  ...page
}: PageProps & {
  repo: string;
  project: ProjectSettings;
  read: SettingsRead;
  clone: CloneReads | null;
  changed: () => void;
}): ReactNode => {
  const { client } = page;
  const [scope, setScope] = useState<'local' | 'project'>('local');
  const queries = useQueryClient();
  const save: SaveRow = async ({ entry }, { path, value }) => {
    if (entry !== null) {
      const failed = await saveEntry(client, queries, { repo, setting: entry, value });
      if (failed === null && entry === 'workMode') changed();
      return failed;
    }
    const failed = await saveSetting(client, queries, { path, scope, value }, repo);
    // A limit or a level of autonomy of cedarloom.json narrows the entry's.
    if (failed === null) await queries.invalidateQueries({ queryKey: ['project', repo] });
    return failed;
  };
  const above =
    read.repo === null ? <NoClone kind="project" /> : page.page && <PlacePick place={scope} pick={setScope} />;
  return (
    <PlaceShown
      {...page}
      placed={{
        kind: 'project',
        name: repo,
        read,
        clone,
        rows: projectRows(read, project, scope),
        entry: project.settings.workMode.key.slice(0, -1),
        owner: ownerOf(repo),
        scope,
        layers: ['local', 'project'],
        save,
        repos: [repo],
        reviewed: reviewedNow(read, []),
        above,
      }}
    />
  );
};

// Everything set for the watched repository `repo`, whose local copy is `cloned`; `changed` runs after its work mode changed.
const ProjectPlace = ({
  repo,
  cloned,
  changed,
  ...page
}: PageProps & { repo: string; cloned: boolean; changed: () => void }): ReactNode => {
  const { client } = page;
  const clone = cloned ? repo : undefined;
  const project = useAnswer(['project', repo], () =>
    client.GET('/api/projects/settings', { params: { query: { repo } } }),
  );
  const reads = useConfigReads(client, clone);
  const own = dataOf(project.answered);
  const read = dataOf(reads.settings.answered);
  return (
    <CloneContext value={clone}>
      <Answers asked={[project, ...reads.asked]}>
        {own !== null && read !== null && (
          <ProjectForm {...page} repo={repo} project={own} read={read} clone={reads.clone} changed={changed} />
        )}
      </Answers>
    </CloneContext>
  );
};

// What the repositories of `owner` set themselves, as in their cedarloom.json, nothing until it is read, and that read.
const useOthers = (client: Api, owner: string) => {
  const asked = useAnswer(['overrides'], () => client.GET('/api/settings/overrides'));
  const prefix = `${owner.toLowerCase()}/`;
  const others = (dataOf(asked.answered)?.overrides ?? []).filter(({ by }) =>
    by.some((name) => name.toLowerCase().startsWith(prefix)),
  );
  return { asked, others };
};

// Saves a setting of the organization, in its entry of the user config or in its owner config; `changed` runs after a change of
// its entry.
const useOwnerSave = (
  client: Api,
  {
    read,
    owner,
    clone,
    changed,
  }: { read: SettingsRead | null; owner: string; clone: string | undefined; changed: () => void },
): SaveRow => {
  const queries = useQueryClient();
  return async ({ entry }, { path, value }) => {
    const at = entry === null || read === null ? null : ownerEntry(read, owner);
    if (entry === null || at === null) return saveSetting(client, queries, { path, scope: 'owner', value }, clone);
    const failed = await saveSetting(client, queries, { path: [...at, ...path], scope: 'user', value }, clone);
    if (failed === null) changed();
    return failed;
  };
};

// Everything set for all repositories of `owner` on this machine, read in the clone of one of them, `clone`.
const OwnerPlace = ({
  owner,
  repos,
  clone,
  changed,
  ...page
}: PageProps & {
  owner: string;
  repos: readonly string[];
  clone: string | undefined;
  changed: () => void;
}): ReactNode => {
  const { client } = page;
  const reads = useConfigReads(client, clone);
  const read = dataOf(reads.settings.answered);
  const { asked, others } = useOthers(client, owner);
  const save = useOwnerSave(client, { read, owner, clone, changed });
  return (
    <CloneContext value={clone}>
      <Answers asked={reads.asked}>
        <FailedAnswer {...asked} />
        {read !== null && (
          <PlaceShown
            {...page}
            placed={{
              kind: 'organization',
              name: owner,
              read,
              clone: reads.clone,
              rows: ownerRows(read, owner),
              entry: ownerEntry(read, owner),
              owner,
              scope: 'owner',
              layers: ['owner'],
              save,
              repos,
              reviewed: reviewedNow(read, others),
              above: read.repo === null && <NoClone kind="organization" />,
            }}
          />
        )}
      </Answers>
    </CloneContext>
  );
};

/** The settings of `place`, a watched repository as owner/repo or the organization or user of some. */
export const PlaceRead = ({
  watched,
  place,
  ...page
}: PageProps & { watched: WatchedRepos; place: string }): ReactNode => (
  <Shown {...watched} reads="repos">
    {({ repos }) => {
      // GitHub names repositories without case, so an address in another case finds its place.
      const named = place.toLowerCase();
      const project = repos.find(({ repo }) => repo.toLowerCase() === named);
      if (project !== undefined)
        return <ProjectPlace {...page} repo={project.repo} cloned={project.clone !== null} changed={watched.refresh} />;
      const own = repos.filter(({ repo }) => ownerOf(repo).toLowerCase() === named);
      const [first] = own;
      if (first === undefined) return <Empty>{text('ui.project.unwatched', { repo: place })}</Empty>;
      return (
        <OwnerPlace
          {...page}
          owner={ownerOf(first.repo)}
          repos={own.map(({ repo }) => repo)}
          clone={own.find(({ clone }) => clone !== null)?.repo}
          changed={watched.refresh}
        />
      );
    }}
  </Shown>
);
