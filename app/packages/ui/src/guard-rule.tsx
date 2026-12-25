import type { GuardList } from '@cedarloom/core';
import { Anchor, Code, List, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { CopyLine } from './copy-line.tsx';
import { GuardSwitch } from './guard-switch.tsx';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import type { GuardsSearch } from './view-search.ts';
import { When } from './when.tsx';

export type Rule = GuardList['rules'][number];
type Example = Rule['examples']['refused'][number];

/** The id of a rule, which opens it beside the list and keeps the filters. */
export const RuleLink = ({ id, search }: { id: string; search: GuardsSearch }): ReactNode => (
  <Anchor
    size="sm"
    renderRoot={(props) => (
      <Link to="/settings" search={{ ...search, tab: 'guards', rule: id }} resetScroll={false} {...props} />
    )}
  >
    <Code fz="inherit">{id}</Code>
  </Anchor>
);

const Part = ({ title, children }: { title: string; children: ReactNode }): ReactNode => (
  <Stack gap={4}>
    <Title order={3} size="h6">
      {title}
    </Title>
    {children}
  </Stack>
);

const Examples = ({ title, examples }: { title: string; examples: readonly Example[] }): ReactNode =>
  examples.length > 0 && (
    <Part title={title}>
      {examples.map((example) => {
        const shown =
          typeof example === 'string'
            ? example
            : text('ui.guards.write', { path: example.path, content: example.text });
        return (
          <Code key={shown} block className="guards-code">
            {shown}
          </Code>
        );
      })}
    </Part>
  );

// What the rule refused in the last seven days: how often, and the newest calls as the action log holds them.
const Refusals = ({ refusals: { count, examples } }: { refusals: NonNullable<Rule['refusals']> }): ReactNode => (
  <Part title={text('ui.guards.refusals', { count })}>
    {examples.map(({ at, commands }) => (
      <div key={at}>
        <Text size="xs" c="dimmed">
          <When time={at} />
        </Text>
        <Code block className="guards-code">
          {commands.join('\n')}
        </Code>
      </div>
    ))}
  </Part>
);

// The row of autonomy.actions that decides the rule while it is on, with the line that sets it to the other answer.
const Row = ({ row, action }: { row: string; action: Rule['action'] }): ReactNode => {
  const key = `autonomy.actions.${row}`;
  const answer = action === 'allow' ? 'ask' : 'allow';
  return (
    <Part title={text('ui.guards.part', { part: 'setting' })}>
      <Text size="sm">{text('ui.guards.row', { key, answer })}</Text>
      <CopyLine line={`cedarloom config set ${key} ${answer}`} />
    </Part>
  );
};

const Details = ({ rule }: { rule: Rule }): ReactNode => {
  const { reason, match, logs, row, action, state, examples, refusals } = rule;
  // The first entry says all of it in words.
  const patterns = match
    .map((fields) => Object.entries(fields).filter(([field]) => field !== 'check'))
    .filter((fields) => fields.length > 0);
  return (
    <Stack gap="sm">
      <Part title={text('ui.guards.part', { part: 'reason' })}>
        <Text size="sm">{reason}</Text>
      </Part>
      <Part title={text('ui.guards.part', { part: 'match' })}>
        <Text size="sm">{match.flatMap(({ check }) => check ?? []).join(' ')}</Text>
        {patterns.length > 0 && (
          <List size="sm" className="guards-code">
            {patterns.map((fields) => {
              const shown = fields.map(([field, value]) => `${field}: ${value}`).join(', ');
              return (
                <List.Item key={shown}>
                  <Code>{shown}</Code>
                </List.Item>
              );
            })}
          </List>
        )}
      </Part>
      {refusals !== null && <Refusals refusals={refusals} />}
      <Examples title={text('ui.guards.part', { part: 'refused' })} examples={examples.refused} />
      <Examples title={text('ui.guards.part', { part: 'passes' })} examples={examples.passes} />
      {examples.when !== null && <Text size="sm">{text('ui.guards.when', { when: examples.when })}</Text>}
      {logs !== null && <Text size="sm">{text('ui.guards.logs', { logs })}</Text>}
      {row !== null && state !== 'off' && <Row row={row} action={action} />}
    </Stack>
  );
};

type OpenedProps = { client: Api; guard: GuardList; rule: Rule };

const Opened = ({ client, guard, rule }: OpenedProps): ReactNode => (
  <Stack gap="sm">
    <div>
      <Title order={2} size="h5">
        <Code fz="inherit">{rule.id}</Code>
      </Title>
      <Text size="sm">{rule.description}</Text>
    </div>
    <GuardSwitch
      client={client}
      guard={guard}
      rule={rule}
      examples={<Examples title={text('ui.guards.off.passes')} examples={rule.examples.refused} />}
    >
      <Details rule={rule} />
    </GuardSwitch>
  </Stack>
);

/** The rule `id` names, with its switch, or that none is picked. */
export const OpenRule = ({ id, ...shown }: Omit<OpenedProps, 'rule'> & { id: string | undefined }): ReactNode => {
  const rule = shown.guard.rules.find((one) => one.id === id);
  return (
    <section className="guards-rule" tabIndex={0} aria-label={text('ui.guards.open')}>
      {rule === undefined ? (
        <Empty>{id === undefined ? text('ui.guards.pick') : text('ui.guards.unknown', { id })}</Empty>
      ) : (
        <Opened key={rule.id} rule={rule} {...shown} />
      )}
    </section>
  );
};
