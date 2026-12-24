import { CostGroupsQuery } from '@cedarloom/core';
import { Group, Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { CostGroupTable } from './cost-group-table.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import { WindowPicker } from './window-picker.tsx';

/** The tokens, time and estimated cost of a window per plugin, skill, subagent, MCP server, model or account, from `cedarloom report --by`. */
export const CostGroupsView = ({ client }: { client: Api }): ReactNode => {
  const [query, setQuery] = useState<CostGroupsQuery>({ since: '7d', by: 'plugin' });
  return (
    <Stack>
      <Text>{text('ui.cost-groups.intro')}</Text>
      <Group align="flex-end">
        <WindowPicker value={query.since} choose={(since) => setQuery({ ...query, since })} />
        <Choice
          name={text('ui.cost-groups.by', { by: 'label' })}
          value={query.by}
          values={CostGroupsQuery.shape.by.options}
          label={(by) => text('ui.cost-groups.by', { by })}
          choose={(by) => setQuery({ ...query, by })}
        />
      </Group>
      <Load
        key={JSON.stringify(query)}
        queryKey={['cost-groups', query]}
        request={() => client.GET('/api/cost/groups', { params: { query } })}
      >
        {({ groups }) => <CostGroupTable groups={groups} by={query.by} />}
      </Load>
    </Stack>
  );
};
