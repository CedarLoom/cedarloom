import type { JsonValue, SchemaNode, SettingsRead } from '@cedarloom/core';
import { Anchor, Stack, Text, TextInput, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { settingText } from './back-link.tsx';
import { DISPLAY_KEYS } from './display.tsx';
import { FoldSection } from './fold-section.tsx';
import { text } from './message.ts';
import { SettingLines } from './setting-line.tsx';
import {
  type Found,
  isOfProjects,
  schemaSettings,
  searchSettings,
  settingAt,
  settingIn,
  type Topic,
  topicOf,
  TOPICS,
} from './settings-topics.ts';
import './settings-frame.css';

/** A topic's page, `changed` for what the place sets itself. */
export type SettingsPage = Topic | 'changed';

export const topicName = (topic: Topic): string => text('ui.settings.topic', { topic });

// What `changed` is called: at an organization or a project, what differs there.
const changedName = (place: string | undefined): string =>
  place === undefined ? text('ui.settings.changed') : text('ui.settings.different');

/** A list of links, each with a line about where it leads. */
export const Lines = ({ lines }: { lines: readonly { id: string; to: ReactNode; about: string }[] }): ReactNode => (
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

export const pageLink = (page: SettingsPage, name: string): ReactNode => (
  <Anchor
    className="lone-link"
    renderRoot={(props) => <Link to="/settings/$topic" params={{ topic: page }} {...props} />}
  >
    {name}
  </Anchor>
);

// The settings whose value says in one line what holds in each topic.
const HEADLINES: Record<Topic, readonly string[]> = {
  auto: ['autonomy.level'],
  review: ['flow.default', 'stacks'],
  models: ['agents', 'models.build', 'models.review'],
  limits: ['maxWorkers', 'maxOpenPullRequests'],
  guards: ['features.guard'],
  sessions: ['session', 'sandbox'],
  connect: ['providers.repository', 'providers.issues'],
  improve: ['features.scores', 'features.judge', 'features.kaizen'],
  computer: ['watch.logDays'],
};

/** What holds in a topic, each setting named as the schema titles it; nothing for one `valueOf` knows no value of. */
export const headlineOf = (
  { schema }: SettingsRead,
  topic: Topic,
  valueOf: (key: string) => JsonValue | undefined,
): string =>
  HEADLINES[topic]
    .flatMap((key) => {
      const value = valueOf(key);
      const node = key.split('.').reduce<SchemaNode | undefined>((under, part) => under?.properties?.[part], schema);
      if (value === undefined) return [];
      const shown =
        key === 'autonomy.level' && typeof value === 'string'
          ? text('ui.autonomy.level', { level: value })
          : settingText(key, value);
      return [`${node?.title ?? key}: ${shown}`];
    })
    .join(' · ');

/** The topics of a place's entry page, each with the line `aboutOf` gives. */
export const TopicLines = ({ aboutOf }: { aboutOf: (topic: Topic) => string }): ReactNode => (
  <>
    <Title order={2} size="h4">
      {text('ui.settings.topics')}
    </Title>
    <Lines
      lines={TOPICS.map((topic) => ({ id: topic, to: pageLink(topic, topicName(topic)), about: aboutOf(topic) }))}
    />
  </>
);

/** The rarely needed rows of a topic, folded; open for the setting of the address, at first where `startOpen`, and always where `keptOpen`. */
export const RareRows = ({
  keys,
  current,
  startOpen,
  keptOpen,
  children,
}: {
  keys: readonly (string | null)[];
  current: string | undefined;
  startOpen: boolean;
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
        startOpen={startOpen || (current !== undefined && keys.includes(current))}
        forceOpen={keptOpen}
      >
        {children}
      </FoldSection>
    )
  );
};

// Every setting the search finds: of the schema, and of this browser.
const indexOf = (read: SettingsRead): Found[] => {
  const [theme, usage, keys] = DISPLAY_KEYS;
  return [
    ...schemaSettings(read),
    { key: theme, title: text('ui.display.theme'), description: text('ui.display.row', { row: 'theme' }) },
    { key: usage, title: text('ui.usage.switch'), description: text('ui.display.row', { row: 'usage' }) },
    { key: keys, title: text('ui.keys'), description: text('ui.display.row', { row: 'keys' }) },
  ];
};

interface Placed {
  place: string | undefined;
  /** Whether the organization or project shown has a row for the key; undefined for all projects. */
  has: ((key: string) => boolean) | undefined;
}

// Where a setting the search found is, with its key; one the place shown lacks is set for all projects.
const whereIs = (key: string, { has }: Placed): string => {
  const topic = topicOf(key)?.topic;
  if (topic === undefined) return key;
  if (has !== undefined && !has(key)) return `${text('ui.settings.all-projects')} · ${topicName(topic)} · ${key}`;
  const onProjects = has === undefined && isOfProjects(key);
  return `${onProjects ? text('ui.view', { view: 'projects' }) : topicName(topic)} · ${key}`;
};

const linkTo = (key: string, { place, has }: Placed) =>
  has === undefined ? settingAt(key) : settingIn(key, has(key) ? place : undefined);

const Results = ({
  read,
  query,
  picked,
  ...placed
}: Placed & { read: SettingsRead; query: string; picked: () => void }): ReactNode => {
  const found = searchSettings(indexOf(read), query);
  return (
    <>
      <Text size="sm" c="dimmed" aria-live="polite">
        {found.length === 0 ? text('ui.settings.no-matches') : text('ui.settings.results', { count: found.length })}
      </Text>
      {found.length > 0 && (
        <Lines
          lines={found.map(({ key, title }) => ({
            id: key,
            to: (
              // The click also reaches the link's own handler, which navigates.
              <span onClickCapture={picked}>
                <Anchor renderRoot={(props) => <Link {...linkTo(key, placed)} {...props} />}>{title ?? key}</Anchor>
              </span>
            ),
            about: whereIs(key, placed),
          }))}
        />
      )}
    </>
  );
};

const navItem = (one: SettingsPage, label: string, set: number): ReactNode => (
  <Link key={one} to="/settings/$topic" params={{ topic: one }}>
    <span>{label}</span>
    {set > 0 && <span>{set}</span>}
  </Link>
);

// The topics beside the settings, on a wide screen, each with what the place sets itself in it. The router marks the
// open one as the current page.
const TopicList = ({
  place,
  changed,
  countOf,
}: {
  place: string | undefined;
  changed: number;
  countOf: (topic: Topic) => number;
}): ReactNode => (
  <nav className="settings-nav" aria-label={text('ui.settings.topics')}>
    <Link to="/settings" activeOptions={{ exact: true }}>
      {text('ui.settings.overview')}
    </Link>
    {navItem('changed', changedName(place), changed)}
    {TOPICS.map((topic) => navItem(topic, topicName(topic), countOf(topic)))}
  </nav>
);

// The way back to the entry page over the page's title.
const Heading = ({ page, place }: { page: SettingsPage; place: string | undefined }): ReactNode => (
  <>
    <Anchor className="settings-back lone-link" size="sm" renderRoot={(props) => <Link to="/settings" {...props} />}>
      {text('ui.settings.overview')}
    </Anchor>
    <Title order={2} size="h3">
      {page === 'changed' ? changedName(place) : topicName(page)}
    </Title>
  </>
);

/** A page of the settings of a place: the topics beside it, its title, the search and `children`, or what the search finds. */
export const Frame = ({
  read,
  page,
  place,
  changed,
  countOf,
  has,
  children,
}: Placed & {
  read: SettingsRead;
  page: SettingsPage | undefined;
  changed: number;
  countOf: (topic: Topic) => number;
  children: ReactNode;
}): ReactNode => {
  const [query, setQuery] = useState('');
  return (
    <div className="settings-frame">
      {page !== undefined && <TopicList place={place} changed={changed} countOf={countOf} />}
      <Stack gap="md" maw="60rem" miw={0} flex={1}>
        {page !== undefined && <Heading page={page} place={place} />}
        <TextInput
          label={text('ui.settings.search')}
          placeholder={text('ui.settings.search-placeholder')}
          size="xs"
          w="100%"
          maw={320}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        {query.trim() === '' ? (
          children
        ) : (
          <Results read={read} query={query} picked={() => setQuery('')} place={place} has={has} />
        )}
      </Stack>
    </div>
  );
};
