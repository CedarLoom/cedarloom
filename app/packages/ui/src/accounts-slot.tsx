import type { SlotContext } from '@cedarloom/core';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { ExtensionSlotToolbar } from './extension-slot.tsx';
import { dataOf, type Renewed, useAnswer } from './load.tsx';
import type { components } from './openapi.d.ts';

type Report = components['schemas']['Accounts'];
type Agent = Report['agents'][number];

// cedarloom accounts asks each agent's accounts provider, which may take a few seconds; a minute keeps it current enough.
const REFRESH_MS = 60_000;

/** The accounts as `cedarloom accounts` reads them, asked again every minute. */
export const useAccounts = (client: Api): Renewed<Report> =>
  useAnswer(['accounts'], () => client.GET('/api/accounts'), REFRESH_MS);

// What an agent's account rows give a slot's `when`: their agent, provider and the vendor they sign in with, where one.
export const contextOf = ({ agent, provider, vendor }: Agent): SlotContext =>
  vendor === null ? { agent, provider } : { agent, provider, vendor };

// One context per account row, which the header and section slots match when any row does; none while the list reads.
export const rowContexts = (report: Report | null): SlotContext[] =>
  report?.agents.flatMap((agent) => agent.accounts.map(() => contextOf(agent))) ?? [];

/** The Accounts page's toolbar slot, `accounts.header`, matched against its account rows. */
export const AccountsToolbar = ({ client }: { client: Api }): ReactNode => (
  <ExtensionSlotToolbar
    client={client}
    slot="accounts.header"
    contexts={rowContexts(dataOf(useAccounts(client).answered))}
  />
);
