import { Code, Group, List, Stack, Table, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { Section } from './section.tsx';

type Part = 'skills' | 'hooks' | 'rules' | 'extensions';

/** A part of the inventory under its heading, its empty line where it lists nothing. */
const Part = ({ part, count, children }: { part: Part; count: number; children: ReactNode }): ReactNode => (
  <Section title={text('ui.inventory.part', { part })}>
    {count === 0 ? <Text c="dimmed">{text('ui.inventory.empty', { part })}</Text> : children}
  </Section>
);

type Hook = components['schemas']['Inventory']['hooks'][number];

const BADGE = { on: 'pass', off: 'fail', unknown: 'skipped' } as const;

/** Each agent's CedarLoom hooks: on, or off or unknown with the fix that turns them on. */
const Hooks = ({ hooks }: { hooks: Hook[] }): ReactNode => (
  <Part part="hooks" count={hooks.length}>
    <Table>
      <Table.Tbody>
        {hooks.map(({ agent, state, fix }) => (
          <Table.Tr key={agent}>
            <Table.Td>{agent}</Table.Td>
            <Table.Td>
              <StatusBadge kind="doctor" status={BADGE[state]}>
                {text('ui.inventory.hooks', { state })}
              </StatusBadge>
            </Table.Td>
            <Table.Td>{fix}</Table.Td>
          </Table.Tr>
        ))}
      </Table.Tbody>
    </Table>
  </Part>
);

/**
 * What CedarLoom adds to the agents on this machine, read-only: its active skills, each agent's CedarLoom hooks (on, or
 * off or unknown with the fix), the rule layers of its rules hook (with why one is not added), and the approved extensions.
 */
export const InventoryTab = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['inventory']} request={() => client.GET('/api/inventory')}>
    {({ skills, hooks, rules, extensions }) => (
      <Stack gap="xl">
        <Text size="sm" c="dimmed">
          {text('ui.inventory.lead')}
        </Text>
        <Part part="skills" count={skills.length}>
          <Group gap="xs">
            {skills.map((skill) => (
              <Code key={skill}>{skill}</Code>
            ))}
          </Group>
        </Part>
        <Hooks hooks={hooks} />
        <Part part="rules" count={rules.length}>
          <List>
            {rules.map(({ name, file, error }) => (
              <List.Item key={file}>
                {name} <Code>{file}</Code>
                {error === null ? null : (
                  <Text size="sm" c="dimmed">
                    {text('ui.inventory.notAdded', { error })}
                  </Text>
                )}
              </List.Item>
            ))}
          </List>
        </Part>
        <Part part="extensions" count={extensions.length}>
          <List>
            {extensions.map(({ id, version }) => (
              <List.Item key={id}>
                <Code>{id}</Code> {version}
              </List.Item>
            ))}
          </List>
        </Part>
      </Stack>
    )}
  </Load>
);
