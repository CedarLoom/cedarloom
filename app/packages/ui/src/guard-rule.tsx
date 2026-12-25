import type { GuardList } from '@cedarloom/core';
import { Anchor, Code, List, Stack, Text, Title } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { CopyLine } from './copy-line.tsx';
import { Empty } from './listing.tsx';
import { text } from './message.ts';
import type { GuardsSearch } from './view-search.ts';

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

// The row of actions that decides the rule, with the line that sets it to the other answer, or that no setting does.
const Setting = ({ rule: { row, action, state } }: { rule: Rule }): ReactNode => {
  if (row === null) return <Text size="sm">{text('ui.guards.fixed', { state })}</Text>;
  const answer = action === 'allow' ? 'ask' : 'allow';
  return (
    <>
      <Text size="sm">{text('ui.guards.row', { key: `actions.${row}`, answer })}</Text>
      <CopyLine line={`cedarloom config set actions.${row} ${answer}`} />
    </>
  );
};

const Opened = ({ rule }: { rule: Rule }): ReactNode => {
  const { id, description, reason, match, logs, examples } = rule;
  // The first entry says all of it in words.
  const patterns = match
    .map((fields) => Object.entries(fields).filter(([field]) => field !== 'check'))
    .filter((fields) => fields.length > 0);
  return (
    <Stack gap="sm">
      <div>
        <Title order={2} size="h5">
          <Code fz="inherit">{id}</Code>
        </Title>
        <Text size="sm">{description}</Text>
      </div>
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
      <Examples title={text('ui.guards.part', { part: 'refused' })} examples={examples.refused} />
      <Examples title={text('ui.guards.part', { part: 'passes' })} examples={examples.passes} />
      {examples.when !== null && <Text size="sm">{text('ui.guards.when', { when: examples.when })}</Text>}
      {logs !== null && <Text size="sm">{text('ui.guards.logs', { logs })}</Text>}
      <Part title={text('ui.guards.part', { part: 'setting' })}>
        <Setting rule={rule} />
      </Part>
    </Stack>
  );
};

/** The rule `id` names, read-only, or that none is picked. */
export const OpenRule = ({ rules, id }: { rules: readonly Rule[]; id: string | undefined }): ReactNode => {
  const rule = rules.find((one) => one.id === id);
  return (
    <section className="guards-rule" tabIndex={0} aria-label={text('ui.guards.open')}>
      {rule === undefined ? (
        <Empty>{id === undefined ? text('ui.guards.pick') : text('ui.guards.unknown', { id })}</Empty>
      ) : (
        <Opened key={rule.id} rule={rule} />
      )}
    </section>
  );
};
