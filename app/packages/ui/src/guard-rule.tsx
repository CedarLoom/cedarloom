import type { GuardList } from '@cedarloom/core';
import { Anchor, Code, List, Stack, Text, Title } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import type { CallResult } from './said.tsx';
import { OWN_PREFIX } from './guard-draft.ts';
import { fixedBy, GuardPane, keyOf, layerOf, RuleWords, Said } from './guard-pane.tsx';
import { GuardSwitch, NewRule } from './guard-switch.tsx';
import type { Rule } from './guard-write.ts';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import { KeyLabel } from './setting-name.tsx';
import type { GuardsSearch } from './view-search.ts';
import { When } from './when.tsx';
import { settingAt } from './settings-topics.ts';

type Example = Rule['examples']['refused'][number];
/** The id of a rule, which opens it in the side column and keeps the filters. */
export const RuleLink = ({ rule, search }: { rule: Pick<Rule, 'id' | 'origin'>; search: GuardsSearch }): ReactNode => (
  <Anchor
    size="sm"
    renderRoot={(props) => (
      <Link
        to="."
        search={(previous) => ({ ...search, tab: previous.tab, rule: rule.id, layer: layerOf(rule) })}
        resetScroll={false}
        data-opens
        {...props}
      />
    )}
  >
    <Code fz="inherit">{rule.id}</Code>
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

// An own rule's example of a write names no text.
const writeOf = ({ path, text: content }: Extract<Example, { path: string }>): string =>
  content === '' ? text('ui.guards.write.any', { path }) : text('ui.guards.write', { path, content });
// A shell command stands as it is, and an MCP tool with its input as cedarloom guard test takes them.
const exampleOf = (example: Example): string => {
  if (typeof example === 'string') return example;
  return 'tool' in example ? `${example.tool} ${JSON.stringify(example.input)}` : writeOf(example);
};

const Examples = ({ title, examples }: { title: string; examples: readonly Example[] }): ReactNode =>
  examples.length > 0 && (
    <Part title={title}>
      {examples.map((example) => {
        const shown = exampleOf(example);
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
      {text('ui.guards.row')}{' '}
      <Anchor size="sm" renderRoot={(props) => <Link {...settingAt('autonomy.actions')} {...props} />}>
        {text('ui.view', { view: 'settings' })}
      </Anchor>
    </Text>
    <KeyLabel name={`autonomy.actions.${row}`} />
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
        <RuleWords rule={rule}>{reason}</RuleWords>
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

type OpenedProps = { client: Api; guard: GuardList; elsewhere: boolean };

// The way to the rule in Settings, where the list stands elsewhere.
const Elsewhere = ({ rule }: { rule: Rule }): ReactNode => (
  <Text size="sm">
    {text('ui.guards.yours')}{' '}
    <Anchor
      size="sm"
      renderRoot={(props) => (
        <Link
          to="/settings/$topic"
          params={{ topic: 'guards' }}
          search={{ place: undefined, rule: rule.id, layer: layerOf(rule) }}
          {...props}
        />
      )}
    >
      {text('ui.guards.yours.open')}
    </Anchor>
  </Text>
);

const Opened = ({
  client,
  guard,
  rule,
  elsewhere,
  ...shown
}: OpenedProps & {
  rule: Rule;
  done: CallResult;
  deleted: () => void;
  close: () => void;
  asks: boolean;
  ended: () => void;
}): ReactNode => {
  const by = fixedBy(guard, rule);
  if (elsewhere)
    return (
      <GuardPane title={rule.id} close={shown.close}>
        <Stack gap="sm">
          <RuleWords rule={rule}>{rule.description}</RuleWords>
          {by === 'repository' || by === 'section' ? (
            <Text size="sm">{text('ui.guards.fixed', { by })}</Text>
          ) : (
            <Elsewhere rule={rule} />
          )}
          <Details rule={rule} counted={false} />
        </Stack>
      </GuardPane>
    );
  return (
    <GuardSwitch client={client} guard={guard} rule={rule} {...shown}>
      {/* The form of an own rule shows the rest. */}
      {rule.provider === 'own' && by === null ? (
        rule.refusals !== null && <Refusals refusals={rule.refusals} />
      ) : (
        <Details rule={rule} counted />
      )}
    </GuardSwitch>
  );
};

/** The rule a switch in the list last asked to turn off, how often one did, and whether that question is still open. */
export type OffAsked = { rule: string | null; count: number; open: boolean };

// Writes which rule is open into the address, keeping the tab of a project's page.
const useShowRule = (search: GuardsSearch) => {
  const navigate = useNavigate();
  return (change: GuardsSearch, replace: boolean): void =>
    void navigate({
      to: '.',
      search: (previous) => ({ ...search, tab: previous.tab, ...change }),
      replace,
      resetScroll: false,
    });
};

/**
 * The rule the address names in the side column, with its controls, or the way to it where the list stands `elsewhere` than
 * in Settings; the form of a new one; nothing where none is picked.
 */
export const OpenRule = ({
  search,
  off,
  ended,
  ...shown
}: OpenedProps & { search: GuardsSearch; off: OffAsked; ended: () => void }): ReactNode => {
  const show = useShowRule(search);
  const { rule: id, layer } = search;
  // A rule just added opens in a pane of its own, and a deleted one leaves none: neither pane made the change it tells of.
  const [done, setDone] = useState<{ id: string; change: 'added' | 'deleted' } | null>(null);
  if (id === undefined) return null;
  const said: CallResult =
    done !== null && done.id === id ? { tone: 'ok', message: text('ui.guards.saved', { change: done.change }) } : null;
  const rule = shown.guard.rules.find((one) => one.id === id && layerOf(one) === (layer ?? layerOf(one)));
  const close = (): void => {
    ended();
    show({ rule: undefined, layer: undefined }, false);
  };
  const added = (made: string): void => {
    setDone({ id: made, change: 'added' });
    show({ rule: made, layer: 'user' }, true);
  };
  if (id === OWN_PREFIX && !shown.elsewhere)
    return <NewRule client={shown.client} guard={shown.guard} close={close} added={added} />;
  if (rule === undefined)
    return (
      <GuardPane title={id} close={close}>
        {said !== null && <Said feedback={said} moved />}
        <Empty>{text('ui.guards.unknown', { id })}</Empty>
      </GuardPane>
    );
  const asks = off.rule === keyOf(rule);
  return (
    <Opened
      // A switch in the list asks anew, also about the rule that is open.
      key={asks ? `${keyOf(rule)} ${String(off.count)}` : keyOf(rule)}
      rule={rule}
      asks={asks && off.open}
      ended={ended}
      done={said}
      deleted={() => setDone({ id: rule.id, change: 'deleted' })}
      close={close}
      {...shown}
    />
  );
};
