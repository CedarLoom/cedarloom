import { type JsonValue, type SlotContext, type Slotted, slotted } from '@cedarloom/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { ActionColumn, actionLabel, useColumn } from './extension-actions.tsx';
import { ON_SCREEN, ToolbarParts } from './extension-slot.tsx';
import { dataOf, useAnswer } from './load.tsx';
import type { components } from './openapi.d.ts';
import { useAccounts } from './use-accounts.ts';

type Report = components['schemas']['Accounts'];
type Agent = Report['agents'][number];
type Listed = components['schemas']['ExtensionList'];
type Action = Listed[number]['actions'][number];
type Parts = Slotted<Listed[number]>[];

// What an agent's account rows give a slot's `when`: their agent, provider and the vendor they sign in with, where one.
export const contextOf = ({ agent, provider, vendor }: Agent): SlotContext =>
  vendor === null ? { agent, provider } : { agent, provider, vendor };

// One context per account row, which the header and section slots match when any row does; none while the list reads.
export const rowContexts = (report: Report | null): SlotContext[] =>
  report?.agents.flatMap((agent) => agent.accounts.map(() => contextOf(agent))) ?? [];

/** An action of the extension `id` on the account `row`, as a question asks for it, its input `initial` at first. */
export interface RowQuestion {
  id: string;
  action: Action;
  row: string;
  initial?: JsonValue | undefined;
}

/** The page's one question, an action on an account to confirm in the side column. */
export const useRowQuestion = (client: Api) => {
  const [asked, setAsked] = useState<RowQuestion | null>(null);
  const column = useColumn();
  const ask = (question: RowQuestion): void => {
    if (column.ask()) setAsked(question);
  };
  return {
    ask,
    leave: column.leave,
    question: asked && <ActionColumn client={client} refresh={ON_SCREEN} column={column} {...asked} />,
  };
};

// An `accounts.header` action that names a provider shows in that provider's agent section, not beside the page title.
const ofProvider = ({ when }: Action): boolean => when?.['provider'] !== undefined;

/**
 * What `accounts.header` mounts beside the page title: everything that names no provider. An extension with a provider's
 * action there keeps its settings with that provider's section.
 */
const titleParts = (listed: Listed, contexts: readonly SlotContext[]): Parts => {
  const bound = new Set(
    listed
      .filter(({ actions }) => actions.some((action) => action.slot === 'accounts.header' && ofProvider(action)))
      .map(({ id }) => id),
  );
  return slotted(listed, 'accounts.header', contexts).flatMap(({ id, actions, settings, views }) => {
    const part = {
      id,
      views,
      actions: actions.filter((action) => !ofProvider(action)),
      settings: bound.has(id) ? [] : settings,
    };
    return part.actions.length + part.settings.length + views.length > 0 ? [part] : [];
  });
};

/**
 * What `accounts.header` mounts in each agent's section: the provider actions that match the agent, and their extension's
 * settings, each in the first section it matches.
 */
export const sectionParts = (listed: Listed, agents: readonly Agent[]): Map<string, Parts> => {
  const placed = new Set<string>();
  // Whether no section has taken `key` yet; this one takes it.
  const first = (key: string): boolean => !placed.has(key) && placed.add(key).size > 0;
  return new Map(
    agents.map((agent) => [
      agent.agent,
      slotted(listed, 'accounts.header', [contextOf(agent)]).flatMap(({ id, actions, settings }) => {
        const own = actions.filter((action) => ofProvider(action) && first(`${id} ${action.name}`));
        return own.length === 0 ? [] : [{ id, actions: own, views: [], settings: first(id) ? settings : [] }];
      }),
    ]),
  );
};

/** The Accounts page's toolbar, matched against its account rows. */
export const AccountsToolbar = ({ client }: { client: Api }): ReactNode => {
  const contexts = rowContexts(dataOf(useAccounts(client).answered));
  const listed = dataOf(useAnswer(['extensions'], () => client.GET('/api/extensions')).answered) ?? [];
  return <ToolbarParts client={client} parts={titleParts(listed, contexts)} label={actionLabel} />;
};
