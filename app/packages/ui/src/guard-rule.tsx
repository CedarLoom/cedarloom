import type { GuardList } from '@cedarloom/core';
import { Anchor, Code, List, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { fixedBy, GuardSwitch } from './guard-switch.tsx';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import type { GuardsSearch } from './view-search.ts';
import { When } from './when.tsx';

export type Rule = GuardList['rules'][number];
type Example = Rule['examples']['refused'][number];

/** What names `rule` in the address: its id, with its place among the own rules of that id where more than one layer gives one. */
export const nameOf = (rules: readonly Rule[], rule: Rule): string => {
  const place = rules.filter(({ id }) => id === rule.id).indexOf(rule);
  return place > 0 ? `${rule.id}:${place + 1}` : rule.id;
};

/** The id of a rule, which opens the one `name` names, by default by its id, beside the list and keeps the filters. */
export const RuleLink = ({ id, name = id, search }: { id: string; name?: string; search: GuardsSearch }): ReactNode => (
  <Anchor
    size="sm"
    renderRoot={(props) => (
      <Link to="." search={{ ...search, tab: 'guards', rule: name }} resetScroll={false} {...props} />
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

// The row of autonomy.actions that decides the rule while it is on. Settings changes one answer of it, where a command would replace
// its lists too.
const Row = ({ row }: { row: string }): ReactNode => (
  <Part title={text('ui.guards.part', { part: 'setting' })}>
    <Text size="sm">
      {text('ui.guards.row', { key: `autonomy.actions.${row}` })}{' '}
      <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ key: 'autonomy.actions' }} {...props} />}>
        {text('ui.view', { view: 'settings' })}
      </Anchor>
    </Text>
  </Part>
);

const Details = ({ rule, counted }: { rule: Rule; counted: boolean }): ReactNode => {
  const { reason, match, logs, row, state, examples, refusals } = rule;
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
      {counted && refusals !== null && <Refusals refusals={refusals} />}
      <Examples title={text('ui.guards.part', { part: 'refused' })} examples={examples.refused} />
      <Examples title={text('ui.guards.part', { part: 'passes' })} examples={examples.passes} />
      {examples.when !== null && <Text size="sm">{text('ui.guards.when', { when: examples.when })}</Text>}
      {logs !== null && <Text size="sm">{text('ui.guards.logs', { logs })}</Text>}
      {row !== null && state !== 'off' && <Row row={row} />}
    </Stack>
  );
};

type OpenedProps = { client: Api; guard: GuardList; rule: Rule; elsewhere: boolean };

// Where the rule is switched, seen from another list than the user's own, or why it is not.
const Yours = ({ guard, rule }: { guard: GuardList; rule: Rule }): ReactNode => {
  const by = fixedBy(guard, rule);
  if (by !== null) return <Text size="sm">{text('ui.guards.fixed', { by })}</Text>;
  return (
    <Text size="sm">
      {text('ui.guards.yours')}{' '}
      <Anchor
        size="sm"
        renderRoot={(props) => <Link to="/settings" search={{ tab: 'guards', rule: rule.id }} {...props} />}
      >
        {text('ui.guards.yours.open')}
      </Anchor>
    </Text>
  );
};

const Opened = ({ client, guard, rule, elsewhere }: OpenedProps): ReactNode => (
  <Stack gap="sm">
    <div>
      <Title order={2} size="h5">
        <Code fz="inherit">{rule.id}</Code>
      </Title>
      <Text size="sm">{rule.description}</Text>
    </div>
    {elsewhere ? (
      <>
        <Yours guard={guard} rule={rule} />
        <Details rule={rule} counted={false} />
      </>
    ) : (
      <GuardSwitch
        client={client}
        guard={guard}
        rule={rule}
        examples={<Examples title={text('ui.guards.off.passes')} examples={rule.examples.refused} />}
      >
        <Details rule={rule} counted />
      </GuardSwitch>
    )}
  </Stack>
);

/** The rule `id` names, with its switch, or the way to it where the list stands `elsewhere` than in Settings, or that none is picked. */
export const OpenRule = ({ id, ...shown }: Omit<OpenedProps, 'rule'> & { id: string | undefined }): ReactNode => {
  const rule = shown.guard.rules.find((one) => nameOf(shown.guard.rules, one) === id);
  return (
    <section className="guards-rule" tabIndex={0} aria-label={text('ui.guards.open')}>
      {rule === undefined ? (
        <Empty>{id === undefined ? text('ui.guards.pick') : text('ui.guards.unknown', { id })}</Empty>
      ) : (
        <Opened key={id} rule={rule} {...shown} />
      )}
    </section>
  );
};
