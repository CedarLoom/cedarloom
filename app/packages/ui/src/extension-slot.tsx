import { type ExtensionSlot as Slot, type SlotContext, type Slotted as SlottedOf, slotted } from '@cedarloom/core';
import { Button, Group, Modal, Stack, Text } from '@mantine/core';
import { Fragment, type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { actionLabel, ExtensionActionMenu, ExtensionActions, ExtensionColumnAction } from './extension-actions.tsx';
import { ListedSetting, NamedSettings } from './extension-settings.tsx';
import { ViewWithActions } from './extension-view.tsx';
import { dataOf, Load, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { AddProject } from './project-changes.tsx';
import { useScopedRepo } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { numberText } from './task-format.ts';
import { commandMissing } from './watched-repos.ts';

type Listed = components['schemas']['ExtensionList'][number];
type Slotted = SlottedOf<Listed>;
type View = Slotted['views'][number];
type SlotProps = { client: Api; slot: Slot; contexts: readonly SlotContext[] };

/** What a slot action's answer refreshes: every read on screen, as it may change the page's own data as well as its views. */
export const ON_SCREEN: readonly unknown[] = [];

const viewRead = (client: Api, id: string, view: string) => () =>
  client.GET('/api/extensions/{id}/views/{view}', { params: { path: { id, view } } });

// What the approved extensions mount into `slot` where `contexts` match: none while the list reads or where it fails, as
// with a CLI without `ext`, so the slot takes no room.
const useSlotted = ({ client, slot, contexts }: SlotProps): Slotted[] => {
  const listed = dataOf(useAnswer(['extensions'], () => client.GET('/api/extensions')).answered);
  return listed === null ? [] : slotted(listed, slot, contexts);
};

// A view in a section slot under its name and its extension, drawn with the actions that target it as on the extension's tab.
const SectionView = ({ client, id, view }: { client: Api; id: string; view: View }): ReactNode => (
  <Section title={view.name}>
    <Text size="sm" c="dimmed">
      {text('ui.extension.from', { id })}
    </Text>
    <Load queryKey={['extensions', id, view.name]} request={viewRead(client, id, view.name)}>
      {(drawn) => <ViewWithActions client={client} id={id} view={view.name} drawn={drawn} />}
    </Load>
  </Section>
);

// An extension's views, actions and settings in a section slot.
const SectionPart = ({ client, part: { id, views, actions, settings } }: { client: Api; part: Slotted }): ReactNode => (
  <Stack gap="lg">
    {views.map((view) => (
      <SectionView key={view.name} client={client} id={id} view={view} />
    ))}
    <ExtensionActions client={client} id={id} refresh={ON_SCREEN} actions={actions} />
    {settings.length > 0 && <NamedSettings client={client} id={id} settings={settings} />}
  </Stack>
);

/**
 * A built-in page's section slot, `home.widgets`, `task.detail`, `settings.section` or `accounts.section`: each approved extension's views,
 * actions (each confirmed first, an action with a `when` only where it matches one of `contexts`) and settings for it,
 * below the page's own parts; nothing where none mounts. No extension code runs.
 */
export const ExtensionSlotSection = (props: SlotProps): ReactNode => {
  const parts = useSlotted(props);
  return (
    parts.length > 0 && (
      <Stack gap="xl" w="100%">
        {parts.map((part) => (
          <SectionPart key={part.id} client={props.client} part={part} />
        ))}
      </Stack>
    )
  );
};

// A stat view as one line of label and value per stat; nothing while it reads or is of another kind, and a dimmed line
// with the refusal as its title where it fails.
const StatLine = ({ client, id, view }: { client: Api; id: string; view: View }): ReactNode => {
  const { answered } = useAnswer(['extensions', id, view.name], viewRead(client, id, view.name));
  const failure = useFailureOf()(answered);
  if (failure !== null)
    return (
      <Text size="sm" c="dimmed" title={failure}>
        {text('ui.extension.stat-failed', { view: view.name })}
      </Text>
    );
  const drawn = dataOf(answered);
  return (
    drawn?.kind === 'stat' &&
    drawn.data.stats.map(({ label, value }, index) => (
      <Text key={index} size="sm" title={text('ui.extension.from', { id })}>
        {label}{' '}
        <Text span fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {typeof value === 'number' ? numberText(value) : value}
        </Text>
      </Text>
    ))
  );
};

// An extension's settings in a toolbar slot, behind a button that opens them in a dialog so the toolbar keeps its height.
const SettingsDialog = ({
  client,
  id,
  settings,
}: {
  client: Api;
  id: string;
  settings: Slotted['settings'];
}): ReactNode => {
  const [open, setOpen] = useState(false);
  const title = text('ui.extension.settings-of', { id });
  return (
    <>
      <Button variant="default" size="xs" onClick={() => setOpen(true)}>
        {title}
      </Button>
      <Modal
        opened={open}
        onClose={() => setOpen(false)}
        title={title}
        closeButtonProps={{ 'aria-label': text('ui.extension.close') }}
      >
        <Stack gap="md">
          {settings.map((setting) => (
            <ListedSetting key={setting.name} client={client} id={id} setting={setting} />
          ))}
        </Stack>
      </Modal>
    </>
  );
};

/**
 * What a toolbar slot mounts: each extension's actions as buttons whose confirmation opens in the side column, labeled by `label`
 * or their names, its settings behind a button that opens them in one, then its `stat` views as compact figures, so the
 * toolbar keeps its height; nothing where none mounts.
 */
export const ToolbarParts = ({
  client,
  parts,
  label,
}: {
  client: Api;
  parts: Slotted[];
  label?: (name: string) => string;
}): ReactNode =>
  parts.length > 0 && (
    <Group className="page-toolbar" gap="sm" wrap="nowrap" role="group" aria-label={text('ui.extension.toolbar')}>
      {parts.flatMap(({ id, actions }) =>
        actions.map((action) => (
          <ExtensionColumnAction
            key={`${id}:${action.name}`}
            client={client}
            id={id}
            refresh={ON_SCREEN}
            action={action}
            {...(label && { label: label(action.name) })}
          />
        )),
      )}
      {parts.map(
        ({ id, settings }) =>
          settings.length > 0 && <SettingsDialog key={id} client={client} id={id} settings={settings} />,
      )}
      {parts.flatMap(({ id, views }) =>
        views.map((view) => <StatLine key={`${id}:${view.name}`} client={client} id={id} view={view} />),
      )}
    </Group>
  );

/**
 * The extension controls of a section's heading row: per extension, its one action as a button or several behind a menu, then
 * its settings; they wrap on a narrow screen.
 */
export const SectionControls = ({ client, parts }: { client: Api; parts: Slotted[] }): ReactNode =>
  parts.length > 0 && (
    <Group gap="xs" role="group" aria-label={text('ui.extension.toolbar')}>
      {parts.map(({ id, actions, settings }) => {
        const props = { client, id, refresh: ON_SCREEN };
        const [first, ...more] = actions;
        return (
          <Fragment key={id}>
            {more.length > 0 && <ExtensionActionMenu {...props} actions={actions} />}
            {first !== undefined && more.length === 0 && (
              <ExtensionColumnAction {...props} action={first} label={actionLabel(first.name)} />
            )}
            {settings.length > 0 && <SettingsDialog client={client} id={id} settings={settings} />}
          </Fragment>
        );
      })}
    </Group>
  );

/**
 * The toolbar of Projects: the slot `projects.toolbar`, matched against the one repository the filter keeps, if it keeps
 * one, and Add project, once the watch list is read and unless the `cedarloom` command is missing.
 */
export const ProjectsToolbar = ({ client }: { client: Api }): ReactNode => {
  const repo = useScopedRepo();
  const parts = useSlotted({ client, slot: 'projects.toolbar', contexts: [repo === undefined ? {} : { repo }] });
  const watched = useAnswer<components['schemas']['WatchedRepos']>(['watcher', 'repos'], null);
  return (
    <Group gap="sm" wrap="nowrap" miw={0}>
      <ToolbarParts client={client} parts={parts} />
      {watched.answered !== null && !commandMissing(watched) && <AddProject client={client} />}
    </Group>
  );
};
