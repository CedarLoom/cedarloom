import {
  autonomyLevel,
  type FeatureStates,
  type JsonValue,
  type SchemaNode,
  type SettingField,
  settingFields,
  type SettingsRead,
} from '@cedarloom/core';
import { Anchor, Stack, Text, TextInput, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { RoleCards } from './agents.tsx';
import type { Api } from './api.ts';
import { AutonomyBlock } from './autonomy.tsx';
import { settingText } from './back-link.tsx';
import { configKey } from './config-clone.ts';
import { Config } from './config.tsx';
import { Display, DISPLAY_KEYS, useChangedDisplay } from './display.tsx';
import { EntryActions } from './entry-actions.tsx';
import { ExtensionSettings } from './extension-settings.tsx';
import { ExtensionSlotSection } from './extension-slot.tsx';
import { FeatureGroups, heldByUser } from './features.tsx';
import { WithFindings } from './findings.tsx';
import { FoldSection } from './fold-section.tsx';
import { GuardRules } from './guards.tsx';
import { HostSection } from './host-settings.tsx';
import { Answers, dataOf, FailedAnswer, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { OverridesContext } from './overridden.tsx';
import { Plugins } from './plugins.tsx';
import { ReviewSetting } from './review-setting.tsx';
import { OneUndo, useIsLast } from './said.tsx';
import { JumpContext } from './setting-jump.ts';
import { SettingLines } from './setting-line.tsx';
import { isGateOf, onTriggersPage, unreviewedRisks } from './setting-rows.ts';
import { GuardCount, IdleGates, isOfGuardRules, Setting, SettingRows, TriggersLink } from './settings-form.tsx';
import { type Found, searchSettings, settingAt, type Topic, topicOf, TOPICS } from './settings-topics.ts';
import type { TopicSearch } from './view-search.ts';
import type { WatchedRepos } from './watched-repos.ts';

/** A topic's page, `changed` for "Changed by you". */
export type SettingsPage = Topic | 'changed';

interface Reads {
  client: Api;
  read: SettingsRead;
  states: FeatureStates;
  /** The risk levels whose gates change no ticket. */
  idle: readonly string[];
}

const topicName = (topic: Topic): string => text('ui.settings.topic', { topic });

const keyOf = ({ path }: SettingField): string => path.join('.');

const isAutonomy = ({ path }: SettingField): boolean => path[0] === 'autonomy';
const isModel = ({ path }: SettingField): boolean => path[0] === 'models';

// The settings of the user config that have a row of their own: not those of a feature's switch, which shows as one, of the
// models, the autonomy or the guard's rules, which have their own editors, or of a trigger.
const rowFields = ({ read, states, idle }: Omit<Reads, 'client'>): SettingField[] => {
  const switches = new Set(Object.values(states.features).map(({ key }) => key));
  return settingFields(read, 'user').filter(
    (field) =>
      field.path[0] !== 'features' &&
      !switches.has(keyOf(field)) &&
      !isModel(field) &&
      !isAutonomy(field) &&
      !isOfGuardRules(field) &&
      !onTriggersPage(field) &&
      !isGateOf(idle, keyOf(field)),
  );
};

const inTopic =
  (topic: Topic) =>
  (field: SettingField): boolean =>
    topicOf(keyOf(field))?.topic === topic;

// The feature switches `keeps` keeps.
const FeatureRows = ({
  client,
  read,
  states,
  keeps,
}: Omit<Reads, 'idle'> & {
  keeps: (feature: string, state: FeatureStates['features'][string]) => boolean;
}): ReactNode => {
  const kept = Object.entries(states.features).filter(([feature, state]) => keeps(feature, state));
  return (
    kept.length > 0 && (
      <FeatureGroups
        client={client}
        states={{ ...states, features: Object.fromEntries(kept) }}
        read={read}
        scope="user"
        backOf={({ feature, source }) =>
          source === 'user' ? { origin: 'default', value: states.features[feature]?.default } : null
        }
        heldOf={heldByUser}
      />
    )
  );
};

const Roles = ({ client, read, only }: Pick<Reads, 'client' | 'read'> & { only?: readonly string[] }): ReactNode => {
  const agents = useAnswer(configKey('agents', undefined), () => client.GET('/api/agents'));
  const setup = dataOf(agents.answered);
  return (
    <Answers asked={[agents]}>
      {setup !== null && <RoleCards client={client} setup={setup} settings={read} scope="user" only={only} />}
    </Answers>
  );
};

// The limits of this computer that `fields` names, also where their file is refused, which says so.
const HostLimits = ({
  client,
  read,
  fields,
  current,
}: Pick<Reads, 'client' | 'read'> & { fields: readonly SettingField[]; current: string | undefined }): ReactNode =>
  fields.length > 0 && (
    <HostSection read={read} fields={fields} forceOpen={false}>
      {(field) => (
        <Setting
          key={keyOf(field)}
          client={client}
          read={read}
          field={field}
          scope="host"
          current={keyOf(field) === current}
        />
      )}
    </HostSection>
  );

interface TopicProps extends Reads {
  watched: WatchedRepos;
  topic: Topic;
  search: TopicSearch;
}

// What a topic shows before its rows: the editor of what a row of its own cannot hold.
const Before = ({ client, read, watched, topic, search }: TopicProps): ReactNode => {
  if (topic === 'auto') return <AutonomyBlock client={client} read={read} />;
  if (topic === 'models') return <Roles client={client} read={read} />;
  return topic === 'guards' && <GuardRules client={client} watched={watched} search={search} />;
};

// What a topic shows after its rows: what is no setting of the config schema.
const After = ({ client, topic, search }: TopicProps): ReactNode => {
  if (topic === 'limits')
    return (
      <Anchor size="sm" renderRoot={(props) => <Link to="/accounts" {...props} />}>
        {text('ui.settings.accounts-link')}
      </Anchor>
    );
  if (topic === 'sessions') return <Config client={client} />;
  if (topic === 'computer') return <Display />;
  return (
    topic === 'connect' && (
      <>
        <Plugins client={client} tab={search.tab} />
        <ExtensionSettings client={client} />
        <ExtensionSlotSection client={client} slot="settings.section" contexts={[{}]} />
      </>
    )
  );
};

// The rarely needed rows of a topic, folded; open for the setting of the address, and where `keptOpen`.
const RareRows = ({
  keys,
  current,
  keptOpen,
  children,
}: {
  keys: readonly (string | null)[];
  current: string | undefined;
  keptOpen: boolean;
  children: ReactNode;
}): ReactNode => {
  const id = 'settings-rare';
  return (
    keys.length > 0 && (
      <FoldSection
        // Anew for another setting of the address, so it opens for it.
        key={current}
        id={id}
        title={
          <Title order={2} size="h4" id={id}>
            {text('ui.settings.rare')}
          </Title>
        }
        note=""
        startOpen={current !== undefined && keys.includes(current)}
        forceOpen={keptOpen}
      >
        {children}
      </FoldSection>
    )
  );
};

const isRare = (key: string): boolean => topicOf(key)?.rare === true;

// What a topic holds, split into what shows and what is folded. This computer's limits are one section, folded where all
// of them are rarely needed.
const rowsOf = (props: TopicProps) => {
  const { read, states, topic } = props;
  const fields = rowFields(props).filter(inTopic(topic));
  const host = settingFields(read, 'host').filter(inTopic(topic));
  const features = Object.keys(states.features).filter((feature) => topicOf(`features.${feature}`)?.topic === topic);
  const foldedHost = host.every((field) => isRare(keyOf(field))) ? host : [];
  const rare = fields.filter((field) => isRare(keyOf(field)));
  const rareFeatures = features.filter((feature) => isRare(`features.${feature}`));
  return {
    fields,
    main: fields.filter((field) => !rare.includes(field)),
    rare,
    host: foldedHost.length > 0 ? [] : host,
    foldedHost,
    features: features.filter((feature) => !rareFeatures.includes(feature)),
    rareFeatures,
    rareKeys: [
      ...[...rare, ...foldedHost].map(keyOf),
      ...rareFeatures.flatMap((feature) => [`features.${feature}`, states.features[feature]?.key ?? null]),
    ],
  };
};

const TopicPage = (props: TopicProps): ReactNode => {
  const { client, read, states, idle, topic, search } = props;
  const { key } = search;
  const actionsOf = (field: SettingField): ReactNode => <EntryActions client={client} read={read} field={field} />;
  const held = rowsOf(props);
  const rows = { client, read, actionsOf, current: key };
  const switches = (features: readonly string[]): ReactNode => (
    <FeatureRows client={client} read={read} states={states} keeps={(feature) => features.includes(feature)} />
  );
  // A key of both files is the user config's, so only one row takes the jump.
  const limits = (fields: readonly SettingField[]): ReactNode => (
    <JumpContext value={held.fields.some((field) => keyOf(field) === key) ? undefined : key}>
      <HostLimits client={client} read={read} fields={fields} current={key} />
    </JumpContext>
  );
  return (
    <>
      <Before {...props} />
      {switches(held.features)}
      <SettingRows
        {...rows}
        fields={held.main}
        choice={topic === 'review' ? <ReviewSetting client={client} read={read} /> : undefined}
      />
      {topic === 'review' && (
        <>
          <IdleGates idle={idle} />
          <TriggersLink />
        </>
      )}
      <RareRows
        keys={held.rareKeys}
        current={key}
        // A refused file of this computer says so without being opened.
        keptOpen={held.foldedHost.length > 0 && read.host.error !== null}
      >
        {switches(held.rareFeatures)}
        <SettingRows {...rows} fields={held.rare} />
        {limits(held.foldedHost)}
      </RareRows>
      {limits(held.host)}
      <After {...props} />
    </>
  );
};

// Every setting set in the user config, on this computer or in this browser, as its real row.
const useChanged = (reads: Omit<Reads, 'client'>) => {
  const { read, states } = reads;
  const isLast = useIsLast();
  const display = useChangedDisplay();
  // The setting changed last stays with its Undo, also once it is no longer set.
  const isSet = (field: SettingField): boolean => field.value !== undefined || field.hidden || isLast(field);
  const user = settingFields(read, 'user');
  // No gate is left out: what is set shows.
  const rows = rowFields({ ...reads, idle: [] }).filter(isSet);
  const host = settingFields(read, 'host').filter(isSet);
  const autonomy = user.filter((field) => isAutonomy(field) && isSet(field));
  const models = user.filter((field) => isModel(field) && isSet(field)).map(keyOf);
  const guardRules = user.some((field) => isOfGuardRules(field) && isSet(field));
  const switched = Object.entries(states.features)
    .filter(
      ([, { key, layer }]) => layer === 'user' || (key !== null && isLast({ path: key.split('.'), scope: undefined })),
    )
    .map(([feature]) => feature);
  const count =
    rows.length + host.length + autonomy.length + models.length + Number(guardRules) + switched.length + display.length;
  return { rows, host, autonomy, models, guardRules, display, switched, count };
};

// The editor of what is set in a topic where a row of its own cannot hold it; false where there is none.
const changedEditor = (
  { client, read }: Pick<Reads, 'client' | 'read'>,
  changed: ReturnType<typeof useChanged>,
  topic: Topic,
): ReactNode => {
  if (topic === 'auto') return changed.autonomy.length > 0 && <AutonomyBlock client={client} read={read} />;
  if (topic === 'models')
    return changed.models.length > 0 && <Roles client={client} read={read} only={changed.models} />;
  if (topic === 'computer') return changed.display.length > 0 && <Display only={changed.display} />;
  return (
    topic === 'guards' &&
    changed.guardRules && (
      <SettingLines>
        <GuardCount read={read} />
      </SettingLines>
    )
  );
};

// What "Changed by you" shows under one topic; nothing where nothing of it is set.
const ChangedTopic = ({
  client,
  read,
  states,
  changed,
  topic,
}: Omit<Reads, 'idle'> & { changed: ReturnType<typeof useChanged>; topic: Topic }): ReactNode => {
  const rows = changed.rows.filter(inTopic(topic));
  const host = changed.host.filter(inTopic(topic));
  const switched = changed.switched.filter((feature) => topicOf(`features.${feature}`)?.topic === topic);
  const editor = changedEditor({ client, read }, changed, topic);
  const actionsOf = (field: SettingField): ReactNode => <EntryActions client={client} read={read} field={field} />;
  if (rows.length + host.length + switched.length === 0 && editor === false) return null;
  return (
    <Stack gap="sm">
      <Title order={2} size="h4">
        {topicName(topic)}
      </Title>
      {editor}
      <FeatureRows client={client} read={read} states={states} keeps={(feature) => switched.includes(feature)} />
      <SettingRows client={client} read={read} fields={rows} actionsOf={actionsOf} current={undefined} />
      <HostLimits client={client} read={read} fields={host} current={undefined} />
    </Stack>
  );
};

const Changed = (reads: Reads): ReactNode => {
  const changed = useChanged(reads);
  if (changed.count === 0) return <Text c="dimmed">{text('ui.settings.nothing-changed')}</Text>;
  return TOPICS.map((topic) => <ChangedTopic key={topic} {...reads} changed={changed} topic={topic} />);
};

// The settings whose value says in one line what holds in each topic.
const HEADLINES: Record<Topic, readonly string[]> = {
  auto: ['autonomy.level', 'priority'],
  review: ['flow.default', 'stacks'],
  models: ['agents', 'models.build', 'models.review'],
  limits: ['maxWorkers', 'maxOpenPullRequests'],
  guards: ['features.guard'],
  sessions: ['session', 'sandbox'],
  connect: ['providers.repository', 'providers.issues'],
  improve: ['features.scores', 'features.judge', 'features.kaizen'],
  computer: ['watch.logDays'],
};

// What holds for the key `key`, named as the schema titles it; nothing where no value is known.
const holdsOf = ({ read, states }: Omit<Reads, 'client' | 'idle'>, key: string): string[] => {
  const node = key.split('.').reduce<SchemaNode | undefined>((under, part) => under?.properties?.[part], read.schema);
  const named = (value: string): string[] => [`${node?.title ?? key}: ${value}`];
  // The level holds also where no config names one.
  if (key === 'autonomy.level') return named(text('ui.autonomy.level', { level: autonomyLevel(read.values.user) }));
  const field = settingFields(read, 'user').find((one) => keyOf(one) === key);
  const feature = Object.values(states.features).find((state) => state.key === key);
  const value: JsonValue | undefined = feature?.on ?? field?.value ?? field?.resolved ?? node?.default;
  return value === undefined ? [] : named(settingText(key, value));
};

const headlineOf = (reads: Omit<Reads, 'client' | 'idle'>, topic: Topic): string =>
  HEADLINES[topic].flatMap((key) => holdsOf(reads, key)).join(' · ');

// A list of links, each with a line about where it leads.
const Lines = ({ lines }: { lines: readonly { id: string; to: ReactNode; about: string }[] }): ReactNode => (
  <SettingLines>
    {lines.map(({ id, to, about }) => (
      <div key={id} className="setting-line">
        <Text component="div" fw={600}>
          {to}
        </Text>
        <Text size="sm" c="dimmed">
          {about}
        </Text>
      </div>
    ))}
  </SettingLines>
);

const pageLink = (page: SettingsPage, name: string): ReactNode => (
  <Anchor renderRoot={(props) => <Link to="/settings/$topic" params={{ topic: page }} {...props} />}>{name}</Anchor>
);

// What the owner may not know they set, or left open.
const adviceOf = ({ read, idle }: Pick<Reads, 'read' | 'idle'>) => {
  const approvals = settingFields(read, 'user').find((field) => keyOf(field) === 'branchRules.approvals');
  return [
    // All four risks idle: no flow with a review can run at all.
    { id: 'review', key: 'flow.default', holds: idle.length === 4 },
    { id: 'approvals', key: 'branchRules.approvals', holds: approvals?.value === 'off' },
  ].filter(({ holds }) => holds);
};

const Home = (reads: Reads): ReactNode => {
  const { count } = useChanged(reads);
  const worth = adviceOf(reads);
  return (
    <>
      <Text>{text('ui.settings.all')}</Text>
      <Lines
        lines={[
          {
            id: 'changed',
            to: pageLink('changed', text('ui.settings.changed')),
            about: text('ui.settings.changed-count', { count }),
          },
        ]}
      />
      {worth.length > 0 && (
        <>
          <Title order={2} size="h4">
            {text('ui.settings.worth')}
          </Title>
          <Lines
            lines={worth.map(({ id, key }) => ({
              id,
              to: (
                <Anchor renderRoot={(props) => <Link {...settingAt(key)} {...props} />}>
                  {text('ui.settings.advice', { advice: id })}
                </Anchor>
              ),
              about: key,
            }))}
          />
        </>
      )}
      <Title order={2} size="h4">
        {text('ui.settings.topics')}
      </Title>
      <Lines
        lines={TOPICS.map((topic) => ({
          id: topic,
          to: pageLink(topic, topicName(topic)),
          about: headlineOf(reads, topic),
        }))}
      />
    </>
  );
};

// Every setting the search finds: of the schema, and of this browser.
const indexOf = (read: SettingsRead): Found[] => {
  const fields = [...settingFields(read, 'user'), ...settingFields(read, 'host')].map((field) => ({
    key: keyOf(field),
    title: field.node.title,
    description: field.node.description,
  }));
  const [theme, usage, keys] = DISPLAY_KEYS;
  const all: Found[] = [
    ...fields,
    { key: theme, title: text('ui.display.theme'), description: text('ui.display.row', { row: 'theme' }) },
    { key: usage, title: text('ui.usage.switch'), description: text('ui.display.row', { row: 'usage' }) },
    { key: keys, title: text('ui.keys'), description: text('ui.display.row', { row: 'keys' }) },
  ];
  // A key of both files is found by either's name, once where both have one.
  return [...new Map(all.map((one) => [`${one.key} ${one.title}`, one])).values()];
};

const Results = ({ read, query, picked }: { read: SettingsRead; query: string; picked: () => void }): ReactNode => {
  const found = searchSettings(indexOf(read), query);
  return (
    <>
      <Text size="sm" c="dimmed" aria-live="polite">
        {found.length === 0 ? text('ui.settings.no-matches') : text('ui.settings.results', { count: found.length })}
      </Text>
      {found.length > 0 && (
        <Lines
          lines={found.map(({ key, title }) => {
            const place = topicOf(key);
            return {
              id: `${key} ${title}`,
              to: (
                // The click also reaches the link's own handler, which navigates.
                <span onClickCapture={picked}>
                  <Anchor renderRoot={(props) => <Link {...settingAt(key)} {...props} />}>{title ?? key}</Anchor>
                </span>
              ),
              about: place === undefined ? key : `${topicName(place.topic)} · ${key}`,
            };
          })}
        />
      )}
    </>
  );
};

interface PageProps {
  client: Api;
  watched: WatchedRepos;
  page: SettingsPage | undefined;
  search: TopicSearch;
}

// What shows under the search field while nothing is typed in it.
const Body = ({ watched, page, search, ...reads }: Reads & Omit<PageProps, 'client'>): ReactNode => {
  if (page === undefined) return <Home {...reads} />;
  if (page === 'changed') return <Changed {...reads} />;
  return (
    <JumpContext value={search.key}>
      <TopicPage key={page} {...reads} watched={watched} topic={page} search={search} />
    </JumpContext>
  );
};

const Shown = (shown: Reads & Omit<PageProps, 'client'>): ReactNode => {
  const { page, read } = shown;
  const [query, setQuery] = useState('');
  return (
    <Stack gap="md">
      {page !== undefined && (
        <>
          <Anchor size="sm" renderRoot={(props) => <Link to="/settings" {...props} />}>
            {text('ui.settings.overview')}
          </Anchor>
          <Title order={2} size="h3">
            {page === 'changed' ? text('ui.settings.changed') : topicName(page)}
          </Title>
        </>
      )}
      <TextInput
        label={text('ui.settings.search')}
        placeholder={text('ui.settings.search-placeholder')}
        size="xs"
        w="100%"
        maw={320}
        value={query}
        onChange={(event) => setQuery(event.currentTarget.value)}
      />
      {query.trim() === '' ? <Body {...shown} /> : <Results read={read} query={query} picked={() => setQuery('')} />}
    </Stack>
  );
};

// The page once the settings and the features answered; it names the projects and organizations that set a setting
// themselves once their read, which can take long, arrived.
const Read = ({ client, ...shown }: PageProps): ReactNode => {
  const overrides = useAnswer(['overrides'], () => client.GET('/api/settings/overrides'));
  const settings = useAnswer(configKey('settings', undefined), () => client.GET('/api/settings'));
  const features = useAnswer(configKey('features', undefined), () => client.GET('/api/features'));
  const read = dataOf(settings.answered);
  const states = dataOf(features.answered);
  const set = dataOf(overrides.answered);
  return (
    <OverridesContext value={set?.overrides ?? []}>
      <Answers asked={[settings, features]}>
        <FailedAnswer {...overrides} />
        <WithFindings findings={set?.findings ?? []}>
          {read !== null && states !== null && (
            <Shown
              {...shown}
              client={client}
              read={read}
              states={states}
              idle={unreviewedRisks(read, set?.overrides ?? [])}
            />
          )}
        </WithFindings>
      </Answers>
    </OverridesContext>
  );
};

/**
 * Settings, which reads and writes the user config: the entry page with what is changed, what is worth a look and the topics,
 * or one topic's page, `changed` for "Changed by you", with one search over every setting. What one project or organization
 * sets has its own page in Projects.
 */
export const Settings = (props: PageProps): ReactNode => (
  <OneUndo>
    <Read {...props} />
  </OneUndo>
);
