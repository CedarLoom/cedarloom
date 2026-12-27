import type { GuardList } from '@cedarloom/core';
import { Anchor, Code, List, Stack, Text, Title } from '@mantine/core';
import { Link, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import type { Feedback } from './feedback-line.tsx';
import { OWN_PREFIX } from './guard-draft.ts';
import { fixedBy, GuardSwitch, NewRule, Said } from './guard-switch.tsx';
import type { Rule } from './guard-write.ts';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import { KeyLabel } from './setting-name.tsx';
import type { GuardsSearch } from './view-search.ts';
import { When } from './when.tsx';

type Example = Rule['examples']['refused'][number];
type Named = Pick<Rule, 'id' | 'origin'>;

// The layer in the address of a rule: the one an own rule is written in, as only of those two may have one id.
const layerOf = ({ origin }: Named): string | undefined => origin ?? undefined;

/** Names one row of the list: a built-in rule by its id, whose layer changes with its switch. */
export const keyOf = (rule: Named): string => [rule.id, layerOf(rule)].join(' ');

/** The id of a rule, which opens it beside the list and keeps the filters. */
export const RuleLink = ({ rule, search }: { rule: Named; search: GuardsSearch }): ReactNode => (
  <Anchor
    size="sm"
    renderRoot={(props) => (
      <Link
        to="."
        search={{ ...search, tab: 'guards', rule: rule.id, layer: layerOf(rule) }}
        resetScroll={false}
        {...props}
      />
    )}
  >
    <Code fz="inherit">{rule.id}</Code>
  </Anchor>
);

/** A text of the rule, which a project config words as the repository's and not as the owner's. */
export const RuleWords = ({ rule, children }: { rule: Named; children: ReactNode }): ReactNode => (
  <Text size="sm">
    {layerOf(rule) === 'project' && (
      <Text span size="xs" c="dimmed">
        {text('ui.guards.words')}{' '}
      </Text>
    )}
    {children}
  </Text>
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
      <Anchor size="sm" renderRoot={(props) => <Link to="/settings" search={{ key: 'autonomy.actions' }} {...props} />}>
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
        <Link to="/settings" search={{ tab: 'guards', rule: rule.id, layer: layerOf(rule) }} {...props} />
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
  done,
  deleted,
}: OpenedProps & { rule: Rule; done: Feedback; deleted: () => void }): ReactNode => {
  const by = fixedBy(guard, rule);
  return (
    <Stack gap="sm">
      <div>
        <Title order={2} size="h5">
          <Code fz="inherit">{rule.id}</Code>
        </Title>
        <RuleWords rule={rule}>{rule.description}</RuleWords>
      </div>
      {elsewhere ? (
        <>
          {by === 'repository' || by === 'section' ? (
            <Text size="sm">{text('ui.guards.fixed', { by })}</Text>
          ) : (
            <Elsewhere rule={rule} />
          )}
          <Details rule={rule} counted={false} />
        </>
      ) : (
        <GuardSwitch
          client={client}
          guard={guard}
          rule={rule}
          done={done}
          deleted={deleted}
          sample={<Examples title={text('ui.guards.sure.sample')} examples={rule.examples.refused} />}
        >
          {/* The form of an own rule shows the rest. */}
          {rule.provider === 'own' && by === null ? (
            rule.refusals !== null && <Refusals refusals={rule.refusals} />
          ) : (
            <Details rule={rule} counted />
          )}
        </GuardSwitch>
      )}
    </Stack>
  );
};

/**
 * The rule the address names, with its controls, or the way to it where the list stands `elsewhere` than in Settings; the form of a
 * new one; or that none is picked.
 */
export const OpenRule = ({ search, ...shown }: OpenedProps & { search: GuardsSearch }): ReactNode => {
  const navigate = useNavigate();
  const { rule: id, layer } = search;
  // A rule just added opens in a pane of its own, and a deleted one leaves none: neither pane made the change it tells of.
  const [done, setDone] = useState<{ id: string; change: 'added' | 'deleted' } | null>(null);
  const said: Feedback =
    done !== null && done.id === id ? { tone: 'ok', message: text('ui.guards.saved', { change: done.change }) } : null;
  const rule = shown.guard.rules.find((one) => one.id === id && layerOf(one) === (layer ?? layerOf(one)));
  const added = (made: string): void => {
    setDone({ id: made, change: 'added' });
    void navigate({
      to: '.',
      search: { ...search, tab: 'guards', rule: made, layer: 'user' },
      replace: true,
      resetScroll: false,
    });
  };
  // A rule picked in the list comes into view where it opens below; the one the address came with moves nothing.
  const pane = useRef<HTMLElement>(null);
  const picked = [id, layer].join(' ');
  const last = useRef(picked);
  useEffect(() => {
    if (last.current === picked) return;
    last.current = picked;
    pane.current?.scrollIntoView({ block: 'nearest' });
  }, [picked]);
  const isNew = id === OWN_PREFIX && !shown.elsewhere;
  return (
    <section className="guards-rule" ref={pane} tabIndex={0} aria-label={text('ui.guards.open')}>
      {isNew && <NewRule client={shown.client} guard={shown.guard} added={added} />}
      {rule !== undefined && (
        <Opened
          key={keyOf(rule)}
          rule={rule}
          done={said}
          deleted={() => setDone({ id: rule.id, change: 'deleted' })}
          {...shown}
        />
      )}
      {!isNew && rule === undefined && (
        <>
          {said !== null && <Said feedback={said} moved />}
          <Empty>{id === undefined ? text('ui.guards.pick') : text('ui.guards.unknown', { id })}</Empty>
        </>
      )}
    </section>
  );
};
