import type { CostGroupsQuery } from '@cedarloom/core';
import { Stack } from '@mantine/core';
import type { ReactNode } from 'react';
import { Listing } from './listing.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { costText, durationText, tokensText } from './task-format.ts';
import { Tiles } from './tiles.tsx';

type CostGroup = components['schemas']['CostGroups']['groups'][number];
type By = CostGroupsQuery['by'];

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

// What a group's cost rests on: a share of its sessions' costs, or the list price of its own tokens, and the tokens left out.
const basisText = ({ costUsd, estimated, unpricedTokens }: CostGroup): string => {
  if (costUsd === null) return text('ui.cost-groups.basis', { basis: 'none' });
  const basis = text('ui.cost-groups.basis', { basis: estimated ? 'share' : 'price' });
  return unpricedTokens === 0 ? basis : text('ui.cost-groups.unpriced', { basis, tokens: tokensText(unpricedTokens) });
};

const tile = (name: 'tokens' | 'cost' | 'unpriced', value: string) => ({
  name: text('ui.cost-groups.tile', { tile: name }),
  value,
});

/** The tokens, estimated cost and time of each group of a report, under their totals. */
export const CostGroupTable = ({ groups, by }: { groups: readonly CostGroup[]; by: By }): ReactNode => {
  const costs = groups.flatMap(({ costUsd }) => costUsd ?? []);
  return (
    <Stack>
      <Tiles
        tiles={[
          tile('tokens', tokensText(sum(groups.map(({ tokens }) => tokens)))),
          tile('cost', costText(costs.length === 0 ? null : sum(costs))),
          tile('unpriced', tokensText(sum(groups.map(({ unpricedTokens }) => unpricedTokens)))),
        ]}
      />
      <Listing
        columns={['name', 'tokens', 'cache_reads', 'cost', 'time', 'basis']}
        numbers={['tokens', 'cache_reads', 'cost', 'time']}
        empty={text('ui.empty')}
        rows={groups.map((group) => [
          JSON.stringify(group.name),
          group.name ?? text('ui.cost-groups.none', { by }),
          tokensText(group.tokens),
          tokensText(group.cacheReads),
          costText(group.costUsd),
          durationText(group.wallMs),
          basisText(group),
        ])}
      />
    </Stack>
  );
};
