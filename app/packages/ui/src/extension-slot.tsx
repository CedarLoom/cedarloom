import { type ExtensionSlot as Slot, type SlotContext, type Slotted as SlottedOf, slotted } from '@cedarloom/core';
import { Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ExtensionActions, ExtensionDialogAction } from './extension-actions.tsx';
import { ListedSetting } from './extension-settings.tsx';
import { ViewWithActions } from './extension-view.tsx';
import { dataOf, failureOf, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { useScopedRepo } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { numberText } from './task-format.ts';

type Listed = components['schemas']['ExtensionList'][number];
type Slotted = SlottedOf<Listed>;
type View = Slotted['views'][number];
type SlotProps = { client: Api; slot: Slot; contexts: readonly SlotContext[] };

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
    <ExtensionActions client={client} id={id} refresh={['extensions', id]} actions={actions} />
    {settings.map((setting) => (
      <ListedSetting key={setting.name} client={client} id={id} setting={setting} />
    ))}
  </Stack>
);

/**
 * A built-in page's section slot, `home.widgets`, `task.detail` or `settings.section`: each approved extension's views,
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
  const failure = failureOf(answered);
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

/**
 * A built-in page's toolbar slot, `board.toolbar`: each approved extension's actions as buttons whose confirmation opens in
 * a dialog, then its `stat` views as compact figures, so the toolbar keeps its height; nothing where none mounts.
 */
const ExtensionSlotToolbar = (props: SlotProps): ReactNode => {
  const { client } = props;
  const parts = useSlotted(props);
  return (
    parts.length > 0 && (
      <Group className="page-toolbar" gap="sm" wrap="nowrap" role="group" aria-label={text('ui.extension.toolbar')}>
        {parts.flatMap(({ id, actions }) =>
          actions.map((action) => (
            <ExtensionDialogAction
              key={`${id}:${action.name}`}
              client={client}
              id={id}
              refresh={['extensions', id]}
              action={action}
            />
          )),
        )}
        {parts.flatMap(({ id, views }) =>
          views.map((view) => <StatLine key={`${id}:${view.name}`} client={client} id={id} view={view} />),
        )}
      </Group>
    )
  );
};

/** The Board's toolbar slot, matched against the one repository the filter keeps, if it keeps one. */
export const BoardToolbar = ({ client }: { client: Api }): ReactNode => {
  const repo = useScopedRepo();
  return <ExtensionSlotToolbar client={client} slot="board.toolbar" contexts={[repo === undefined ? {} : { repo }]} />;
};
