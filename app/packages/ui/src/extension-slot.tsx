import { type ExtensionSlot as Slot, type SlotContext, type Slotted as SlottedOf, slotted } from '@cedarloom/core';
import { Group, Stack, Text } from '@mantine/core';
import { Fragment, type ReactNode } from 'react';
import type { Api } from './api.ts';
import { ExtensionActions, ExtensionDialogAction } from './extension-actions.tsx';
import { extensionField } from './extension-field.ts';
import { ExtensionSetting } from './extension-settings.tsx';
import { Drawing } from './extension-view.tsx';
import { dataOf, Load, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { useScopedRepo } from './repo-scope.tsx';
import { Section } from './section.tsx';
import { numberText } from './task-format.ts';

type Listed = components['schemas']['ExtensionList'][number];
type Slotted = SlottedOf<Listed>;
type View = Slotted['views'][number];

const viewRead = (client: Api, id: string, view: string) => () =>
  client.GET('/api/extensions/{id}/views/{view}', { params: { path: { id, view } } });

// What the approved extensions mount into `slot` where `contexts` match: none while the list reads or where it fails, as
// with a CLI without `ext`, so the slot takes no room.
const useSlotted = (client: Api, slot: Slot, contexts: readonly SlotContext[]): Slotted[] => {
  const listed = dataOf(useAnswer(['extensions'], () => client.GET('/api/extensions')).answered);
  return listed === null ? [] : slotted(listed, slot, contexts);
};

// A view in a section slot under its name and its extension, drawn as on the extension's tab.
const SectionView = ({ client, id, view }: { client: Api; id: string; view: View }): ReactNode => (
  <Section title={view.name}>
    <Text size="sm" c="dimmed">
      {text('ui.extension.from', { id })}
    </Text>
    <Load queryKey={['extensions', id, view.name]} request={viewRead(client, id, view.name)}>
      {(drawn) => <Drawing name={view.name} drawn={drawn} actions={null} />}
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
      <ExtensionSetting
        key={setting.name}
        client={client}
        id={id}
        field={extensionField({
          name: setting.name,
          description: setting.description,
          schema: setting['schema'],
          value: setting['value'],
        })}
      />
    ))}
  </Stack>
);

/**
 * A built-in page's section slot, `home.widgets`, `task.detail` or `settings.section`: each approved extension's views,
 * actions (each confirmed first, an action with a `when` only where it matches one of `contexts`) and settings for it,
 * below the page's own parts; nothing where none mounts. No extension code runs.
 */
export const ExtensionSlotSection = ({
  client,
  slot,
  contexts,
}: {
  client: Api;
  slot: Slot;
  contexts: readonly SlotContext[];
}): ReactNode => {
  const parts = useSlotted(client, slot, contexts);
  return (
    parts.length > 0 && (
      <Stack gap="xl" w="100%">
        {parts.map((part) => (
          <SectionPart key={part.id} client={client} part={part} />
        ))}
      </Stack>
    )
  );
};

// A stat view as one line of label and value per stat; nothing while it reads, where it fails or is of another kind.
const StatLine = ({ client, id, view }: { client: Api; id: string; view: View }): ReactNode => {
  const drawn = dataOf(useAnswer(['extensions', id, view.name], viewRead(client, id, view.name)).answered);
  return (
    drawn?.kind === 'stat' &&
    drawn.data.stats.map(({ label, value }) => (
      <Text key={label} size="sm" title={text('ui.extension.from', { id })}>
        {label}{' '}
        <Text span fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
          {typeof value === 'number' ? numberText(value) : value}
        </Text>
      </Text>
    ))
  );
};

/**
 * A built-in page's toolbar slot, `board.toolbar`: each approved extension's `stat` views as compact figures and its actions
 * as buttons whose confirmation opens in a dialog, so the toolbar keeps its height; nothing where none mounts.
 */
export const ExtensionSlotToolbar = ({
  client,
  slot,
  contexts,
}: {
  client: Api;
  slot: Slot;
  contexts: readonly SlotContext[];
}): ReactNode => {
  const parts = useSlotted(client, slot, contexts);
  return (
    parts.length > 0 && (
      <Group className="page-toolbar" gap="sm" wrap="nowrap" role="group" aria-label={text('ui.extension.toolbar')}>
        {parts.map(({ id, views, actions }) => (
          <Fragment key={id}>
            {views.map((view) => (
              <StatLine key={view.name} client={client} id={id} view={view} />
            ))}
            {actions.map((action) => (
              <ExtensionDialogAction
                key={action.name}
                client={client}
                id={id}
                refresh={['extensions', id]}
                action={action}
              />
            ))}
          </Fragment>
        ))}
      </Group>
    )
  );
};

/** The Board's toolbar slot, matched against the one repository the filter keeps, if it keeps one. */
export const BoardToolbar = ({ client }: { client: Api }): ReactNode => {
  const repo = useScopedRepo();
  return <ExtensionSlotToolbar client={client} slot="board.toolbar" contexts={[repo === undefined ? {} : { repo }]} />;
};
