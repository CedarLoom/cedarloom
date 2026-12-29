import { AGENT_NAMES, type AccountRole, slotted } from '@cedarloom/core';
import { Button, Code, Group, Stack, Text, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { contextOf, type RowQuestion, useRowQuestion } from './accounts-slot.tsx';
import type { Api } from './api.ts';
import { dataOf, FailedAnswer, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { SettingName } from './setting-name.tsx';
import { useAccounts } from './use-accounts.ts';
import { usageText, useUsageShows } from './usage-shows.tsx';

type Agent = components['schemas']['Accounts']['agents'][number];
type Account = Agent['accounts'][number];

const LIMITS: ReadonlySet<AccountRole | undefined> = new Set(['set-limit', 'reset-limit']);

/** Whether an account's action sets where new work stops on it, which Settings asks for. */
export const isLimit = ({ role }: { role?: AccountRole | undefined }): boolean => LIMITS.has(role);

// Where new work stops on an account, a line per window.
const Lines = ({ lines }: Pick<Account, 'lines'>): ReactNode => {
  const shows = useUsageShows();
  return (['fiveHour', 'sevenDay'] as const).map((window) => (
    <div key={window}>
      {text('ui.accounts.limit-line', {
        window,
        line: usageText(window === 'fiveHour' ? lines.fiveHour : lines.weekly, shows, 1),
      })}
    </div>
  ));
};

const agentName = (agent: string): string => Object.entries(AGENT_NAMES).find(([key]) => key === agent)?.[1] ?? agent;

// An account with where new work stops on it, and the actions that change that.
const AccountRow = ({
  agent,
  account,
  actions,
  ask,
}: {
  agent: Agent;
  account: Account;
  actions: RowQuestion[];
  ask: (question: RowQuestion) => void;
}): ReactNode => {
  const { id, name, lines } = account;
  const heading = `account-limit-${agent.agent}-${id}`;
  return (
    <SettingLine headedBy={`${heading}-title`}>
      <SettingParts
        name={
          <SettingName id={heading} title={`${agentName(agent.agent)}: ${name ?? id}`} settingKey={null}>
            {name !== null && <Code fz="sm">{id}</Code>}
          </SettingName>
        }
        about={<Lines lines={lines} />}
        state={
          <Text size="xs" c="dimmed" component="span">
            {text('ui.accounts.limit-from', { from: lines.from })}
          </Text>
        }
      >
        <Group gap="xs">
          {actions.map((question) => (
            <Button
              key={`${question.id}:${question.action.name}`}
              size="xs"
              variant="default"
              title={question.action.description}
              aria-label={text('ui.extension.row-action', { action: question.action.name, row: id })}
              onClick={() => ask(question)}
            >
              {question.action.name}
            </Button>
          ))}
        </Group>
      </SettingParts>
    </SettingLine>
  );
};

/** Where new work stops on each single account whose extension can set that; nothing without such an extension. */
export const AccountLimits = ({ client }: { client: Api }): ReactNode => {
  const accounts = useAccounts(client);
  const extensions = useAnswer(['extensions'], () => client.GET('/api/extensions'));
  const { ask, question } = useRowQuestion(client);
  const rows = (dataOf(accounts.answered)?.agents ?? []).flatMap((agent) => {
    const actions = slotted(dataOf(extensions.answered) ?? [], 'accounts.row', [contextOf(agent)]).flatMap((part) =>
      part.actions.filter(isLimit).map((action) => ({ id: part.id, action })),
    );
    return actions.length === 0
      ? []
      : agent.accounts.map((account) => (
          <AccountRow
            key={`${agent.agent} ${account.id}`}
            agent={agent}
            account={account}
            ask={ask}
            actions={actions.map(({ id, action }) => ({
              id,
              action,
              row: account.id,
              initial: action.role === 'set-limit' ? account.lines.fiveHour : undefined,
            }))}
          />
        ));
  });
  return (
    <>
      <FailedAnswer {...extensions} />
      {rows.length > 0 && (
        <Stack gap="sm">
          <Title order={2} size="h4">
            {text('ui.accounts.limits')}
          </Title>
          <SettingLines>{rows}</SettingLines>
        </Stack>
      )}
      {question}
    </>
  );
};
