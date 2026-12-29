import type { SettingField, SettingsRead } from '@cedarloom/core';
import { Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { FoldSection } from './fold-section.tsx';
import { Failed } from './load.tsx';
import { text } from './message.ts';

/**
 * The section "This computer": the settings of host.json that `fields` names, each by `children`. A file the watcher refuses shows
 * why and no setting, as nothing is written over it.
 */
export const HostSection = ({
  read: { schema, host },
  fields,
  forceOpen,
  children,
}: {
  read: SettingsRead;
  fields: readonly SettingField[];
  forceOpen: boolean;
  children: (field: SettingField) => ReactNode;
}): ReactNode => {
  const { description } = schema['x-host'] ?? {};
  const set = fields.filter(({ value }) => value !== undefined).length;
  return (
    <FoldSection
      id="settings-host"
      title={
        <Title order={2} size="h4" id="settings-host">
          {text('ui.machine.title')}
        </Title>
      }
      note={host.error === null ? text('ui.settings.section-count', { set, total: fields.length }) : ''}
      forceOpen={forceOpen}
    >
      {description !== undefined && <Text size="sm">{description}</Text>}
      {host.error === null ? (
        fields.map(children)
      ) : (
        <Failed focus={false} message={text('ui.settings.host-refused', { file: host.file, reason: host.error })} />
      )}
    </FoldSection>
  );
};
