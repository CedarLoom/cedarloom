import './bench.css';
import { AGENT_NAMES, type BenchConfiguration, type BenchToday } from '@cedarloom/core';
import { Button, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { setupText } from './bench-format.ts';
import { text } from './message.ts';
import { costText } from './task-format.ts';

/** The most setups one run holds. */
export const MAX_SETUPS = 20;

const AGENTS: ReadonlyMap<string, string> = new Map(Object.entries(AGENT_NAMES));

type Picking = {
  // The setups beside the one the task ran in.
  setups: readonly BenchConfiguration[];
  // The setup the task ran in, always in the run.
  ran: BenchConfiguration | null;
  change: (setups: BenchConfiguration[]) => void;
  price: (configuration: BenchConfiguration) => number | null;
};

type Head = { name: string; group: readonly BenchConfiguration[] };

const cellOf = (agent: string, model: string, effort?: string): BenchConfiguration => ({
  agent,
  model,
  ...(effort === undefined ? {} : { effort }),
  variant: 'full',
});

// A cell's price a try, or that no earlier run says it.
const priceText = (price: number | null): string => (price === null ? text('ui.bench.one.unpriced') : costText(price));

// What a click on a group does: takes it out where all of it is in the run, else adds what is missing, unless that is too much.
const actionOf = (group: readonly BenchConfiguration[], { setups, ran }: Picking) => {
  const has = new Set(setups.map(setupText));
  const wanted = group.filter((one) => ran === null || setupText(one) !== setupText(ran));
  const missing = wanted.filter((one) => !has.has(setupText(one)));
  const on = wanted.length > 0 && missing.length === 0;
  const full = setups.length + (ran === null ? 0 : 1) + missing.length > MAX_SETUPS;
  return { wanted, missing, on, full };
};

const pressed = (group: readonly BenchConfiguration[], picking: Picking): void => {
  const { wanted, missing, on, full } = actionOf(group, picking);
  if (on) {
    const out = new Set(wanted.map(setupText));
    picking.change(picking.setups.filter((one) => !out.has(setupText(one))));
  } else if (!full) picking.change([...picking.setups, ...missing]);
};

// What a click would add and cost, in words.
const saidOf = ({ name, group }: Head, picking: Picking): string => {
  const { wanted, missing, on, full } = actionOf(group, picking);
  if (wanted.length === 0) return text('ui.bench.one.card', { state: 'same' });
  if (on) return text('ui.bench.one.takes', { name, count: wanted.length });
  if (full) return text('ui.bench.one.full', { name, count: missing.length });
  const costs = missing.map(picking.price);
  const known = costs.filter((cost) => cost !== null);
  return text('ui.bench.one.adds', {
    name,
    count: missing.length,
    known: known.length === costs.length ? 'yes' : 'no',
    cost: costText(known.reduce((sum, cost) => sum + cost, 0)),
  });
};

type Hovering = Picking & { say: (head: Head | null) => void };

const Pick = ({ head, children, ...picking }: Hovering & { head: Head; children: ReactNode }): ReactNode => {
  const { wanted, on, full } = actionOf(head.group, picking);
  const off = wanted.length === 0 || (!on && full);
  return (
    <Button
      size="compact-sm"
      variant={on ? 'filled' : 'default'}
      className="bench-pick"
      aria-pressed={on}
      // Not disabled, so it keeps the focus and says why it does nothing.
      aria-disabled={off || undefined}
      title={saidOf(head, picking)}
      onClick={() => pressed(head.group, picking)}
      onMouseEnter={() => picking.say(head)}
      onFocus={() => picking.say(head)}
    >
      {children}
    </Button>
  );
};

type AgentProps = Hovering & { agent: string; efforts: readonly (string | undefined)[] };

// A model's name, then its setup at each effort with its price a try.
const ModelRow = ({ model, agent, efforts, ...picking }: AgentProps & { model: string }): ReactNode => (
  <tr>
    <th scope="row">
      <Pick {...picking} head={{ name: model, group: efforts.map((effort) => cellOf(agent, model, effort)) }}>
        {model}
      </Pick>
    </th>
    {efforts.map((effort) => {
      const cell = cellOf(agent, model, effort);
      return (
        <td key={effort ?? ''} data-label={effort}>
          <Pick {...picking} head={{ name: setupText(cell), group: [cell] }}>
            <VisuallyHidden component="span">{setupText(cell)}: </VisuallyHidden>
            {priceText(picking.price(cell))}
          </Pick>
        </td>
      );
    })}
  </tr>
);

// One agent's models by their efforts; an agent whose model names hold the effort has one column.
const AgentTable = ({ models, ...shown }: AgentProps & { models: readonly string[] }): ReactNode => {
  const { agent, efforts, ...picking } = shown;
  const name = AGENTS.get(agent) ?? agent;
  return (
    <table className="bench-grid" aria-label={name}>
      <thead>
        <tr>
          <th scope="col">
            <Pick {...picking} head={{ name, group: models.flatMap((m) => efforts.map((e) => cellOf(agent, m, e))) }}>
              {name}
            </Pick>
          </th>
          {efforts.map((effort) => (
            <th scope="col" key={effort ?? ''}>
              {effort === undefined ? (
                text('ui.bench.one.price-a-try')
              ) : (
                <Pick
                  {...picking}
                  head={{ name: `${name} ${effort}`, group: models.map((model) => cellOf(agent, model, effort)) }}
                >
                  {effort}
                </Pick>
              )}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {models.map((model) => (
          <ModelRow {...shown} key={model} model={model} />
        ))}
      </tbody>
    </table>
  );
};

// Every picked model at every effort a picked setup has.
const sameEfforts = (setups: readonly BenchConfiguration[], efforts: BenchToday['efforts']): BenchConfiguration[] => {
  const picked = setups.filter(({ effort }) => effort !== undefined);
  const all = new Set(picked.map(({ effort }) => effort));
  return picked.flatMap(({ agent, model }) =>
    (efforts[agent] ?? []).filter((effort) => all.has(effort)).map((effort) => cellOf(agent, model, effort)),
  );
};

const unique = (group: readonly BenchConfiguration[]): BenchConfiguration[] => [
  ...new Map(group.map((one) => [setupText(one), one])).values(),
];

// The shortcuts above the tables, which only add, and Clear with its Undo.
const Shortcuts = ({ shortcuts, ...picking }: Hovering & { shortcuts: readonly Head[] }): ReactNode => {
  const [undo, setUndo] = useState<readonly BenchConfiguration[] | null>(null);
  const undoable = picking.setups.length === 0 && undo !== null;
  const clear = (): void => {
    setUndo(undoable ? null : picking.setups);
    picking.change(undoable ? [...undo] : []);
  };
  return (
    <Group gap="xs">
      {shortcuts.map((one) => (
        <Button
          key={one.name}
          size="xs"
          variant="default"
          title={saidOf(one, picking)}
          onClick={() => {
            if (!actionOf(one.group, picking).on) pressed(one.group, picking);
          }}
          onMouseEnter={() => picking.say(one)}
          onFocus={() => picking.say(one)}
        >
          {one.name}
        </Button>
      ))}
      <Button size="xs" variant="subtle" disabled={picking.setups.length === 0 && !undoable} onClick={clear}>
        {text('ui.bench.one.clear', { undo: String(undoable) })}
      </Button>
    </Group>
  );
};

// The columns of an agent's table: its efforts, or one without where the model names hold them.
const columnsOf = (efforts: readonly string[]): readonly (string | undefined)[] =>
  efforts.length === 0 ? [undefined] : efforts;

/** The price tables by agent: a cell is one setup, and a model's, an effort's or an agent's name adds or takes out all of its. */
export const PriceTables = ({
  models,
  efforts,
  ...picking
}: Picking & { models: BenchToday['models']; efforts: BenchToday['efforts'] }): ReactNode => {
  const [head, say] = useState<Head | null>(null);
  const byAgent = [...Map.groupBy(models, ({ agent }) => agent)].map(([agent, own]) => ({
    agent,
    models: [...new Set(own.map((one) => one.model))],
    efforts: columnsOf(efforts[agent] ?? []),
  }));
  const medium = byAgent.flatMap(({ agent, models: own, efforts: all }) =>
    all.includes('medium') ? own.map((model) => cellOf(agent, model, 'medium')) : [],
  );
  const shortcuts: Head[] = [
    { name: text('ui.bench.one.medium'), group: medium },
    { name: text('ui.bench.one.same-efforts'), group: unique(sameEfforts(picking.setups, efforts)) },
  ];
  return (
    <Stack gap="xs">
      <Shortcuts {...picking} say={say} shortcuts={shortcuts} />
      {/* Its height holds the longest usual line, so the tables stay. */}
      <Text size="sm" c="dimmed" mih="3rem" aria-live="polite">
        {head === null ? text('ui.bench.one.hint') : saidOf(head, picking)}
      </Text>
      <Stack gap="xs" className="bench-grids">
        {byAgent.map((one) => (
          <AgentTable {...picking} {...one} key={one.agent} say={say} />
        ))}
      </Stack>
    </Stack>
  );
};
