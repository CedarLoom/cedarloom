import './bench.css';
import { Anchor, Text } from '@mantine/core';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { focused } from './load.tsx';
import { text } from './message.ts';

/** The key facts of a run or a try, each in its fixed place whatever its value. */
export const Facts = ({ facts }: { facts: readonly { name: string; value: string }[] }): ReactNode => (
  <dl className="bench-facts">
    {facts.map(({ name, value }) => (
      <div key={name}>
        <dt>{name}</dt>
        <dd title={value}>{value}</dd>
      </div>
    ))}
  </dl>
);

/** The way back from a run or a try: the list, then the run of a try, then the page itself. */
export const Path = ({ run, here }: { run?: { id: string; name: string }; here: string }): ReactNode => (
  <nav aria-label={text('ui.bench.path')} className="bench-path">
    <Anchor size="sm" ref={focused} renderRoot={(props) => <Link to="/bench" {...props} />}>
      {text('ui.bench.all-runs')}
    </Anchor>
    <span aria-hidden>/</span>
    {run !== undefined && (
      <>
        <Anchor size="sm" renderRoot={(props) => <Link to="/bench/$run" params={{ run: run.id }} {...props} />}>
          {run.name}
        </Anchor>
        <span aria-hidden>/</span>
      </>
    )}
    <Text size="sm" span c="dimmed" aria-current="page">
      {here}
    </Text>
  </nav>
);
