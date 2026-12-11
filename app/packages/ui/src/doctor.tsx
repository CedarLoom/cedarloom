import { Anchor, Text } from '@mantine/core';
import type { Api } from './api.ts';
import type { ReactNode } from 'react';
import { WithFindings } from './findings.tsx';
import { text } from './message.ts';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { StatusBadge } from './badge.tsx';

const PLUGIN = 'https://cedarloom.github.io/cedarloom/';

/** The doctor's checks and their findings, then where the cedarloom plugin lives. */
export const Doctor = ({ client }: { client: Api }): ReactNode => (
  <Load request={() => client.GET('/api/doctor')}>
    {({ checks, findings }) => (
      <WithFindings findings={findings}>
        <Listing
          columns={['check', 'status']}
          rows={checks.map(({ id, status }) => [
            id,
            text('ui.doctor.check', { id }),
            <StatusBadge kind="doctor" status={status}>
              {text('ui.doctor.status', { status })}
            </StatusBadge>,
          ])}
        />
        <Text>
          {text('ui.doctor.plugin')} <Anchor href={PLUGIN}>{PLUGIN}</Anchor>
        </Text>
      </WithFindings>
    )}
  </Load>
);
