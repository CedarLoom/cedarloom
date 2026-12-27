import { Code, Group, Stack, Text } from '@mantine/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { StatusBadge } from './badge.tsx';
import { Listing, ListingSkeleton } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';

type Inventory = components['schemas']['Inventory'];
type Row = [string, ...ReactNode[]];

const COLUMNS = ['kind', 'name', 'detail'] as const;
const BADGE = { on: 'pass', off: 'fail', unknown: 'skipped' } as const;

// The rows of one kind, or the one that says it has none.
const partOf = (part: keyof Inventory, rows: readonly (readonly [string, ReactNode, ReactNode])[]): Row[] => {
  const kind = text('ui.inventory.part', { part });
  return rows.length === 0
    ? [[part, kind, null, text('ui.inventory.empty', { part })]]
    : rows.map(([key, name, detail]) => [`${part} ${key}`, kind, name, detail]);
};

// What may be missing comes first: each agent's hooks, on, or off or unknown with the fix, and the rule layers.
const rowsOf = ({ skills, hooks, rules, extensions }: Inventory): Row[] => [
  ...partOf(
    'hooks',
    hooks.map(({ agent, state, fix }) => [
      agent,
      agent,
      <Group key="state" gap="xs">
        <StatusBadge kind="doctor" status={BADGE[state]}>
          {text('ui.inventory.hooks', { state })}
        </StatusBadge>
        {fix}
      </Group>,
    ]),
  ),
  ...partOf(
    'rules',
    rules.map(({ name, file, error }) => [
      file,
      name,
      <Stack key="file" gap={2} align="flex-start">
        <Code fz="sm">{file}</Code>
        {error !== null && <Text size="sm">{text('ui.inventory.notAdded', { error })}</Text>}
      </Stack>,
    ]),
  ),
  ...partOf(
    'extensions',
    extensions.map(({ id, version }) => [id, id, version]),
  ),
  ...partOf(
    'skills',
    skills.map((skill) => [skill, skill, null]),
  ),
];

/**
 * What CedarLoom adds to the agents on this machine, read-only, as one table: each agent's CedarLoom hooks (on, or off or
 * unknown with the fix), the rule layers of its rules hook (with why one is not added), the approved extensions and its
 * active skills.
 */
export const InventoryTab = ({ client }: { client: Api }): ReactNode => (
  <Load
    queryKey={['inventory']}
    request={() => client.GET('/api/inventory')}
    pending={<ListingSkeleton columns={COLUMNS} lines={1} />}
  >
    {(inventory) => (
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {text('ui.inventory.lead')}
        </Text>
        <div className="inventory">
          <Listing columns={COLUMNS} rows={rowsOf(inventory)} />
        </div>
      </Stack>
    )}
  </Load>
);
