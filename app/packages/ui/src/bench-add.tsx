import { type BenchCandidate, BenchScope, BenchSuiteName, type BenchSuites } from '@cedarloom/core';
import { Button, Code, List, Radio, Stack, Text, TextInput } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { Choice } from './choice.tsx';
import { WithFindings } from './findings.tsx';
import { Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';

// The choice of a new suite: no suite name is empty.
const NEW = '';

// The names of the listed suites to choose from, each once, `default` first even before it exists.
const suiteNames = (suites: BenchSuites['suites']): string[] => [
  ...new Set(['default', ...suites.map(({ name }) => name)]),
];

// Why the task is a candidate: the file it would go into, its kind and size, why bench suggest ranks it, and its checks.
const Candidate = ({ file, kind, size, checks, reason }: BenchCandidate): ReactNode => (
  <Stack gap={4}>
    <Text>{text('ui.bench.file', { file })}</Text>
    <Text>{text('ui.bench.tags', { kind: kind ?? 'none', size: size ?? 'none' })}</Text>
    <Text>{reason === null ? text('ui.bench.unranked') : text('ui.bench.reason', { reason })}</Text>
    <Text>{text('ui.bench.checks', { count: checks.length })}</Text>
    <List>
      {/* An issue may repeat a check, so each goes by its place. */}
      {checks.map((check, index) => (
        <List.Item key={index}>
          <Code>{check}</Code>
        </List.Item>
      ))}
    </List>
  </Stack>
);

// A new suite's name, which the candidate reads once it is typed: on Enter or when the field loses the focus.
const NewSuite = ({ name }: { name: (typed: string) => void }): ReactNode => {
  const [typed, setTyped] = useState('');
  const wrong = typed !== '' && !BenchSuiteName.safeParse(typed).success;
  return (
    <TextInput
      label={text('ui.bench.new-name')}
      value={typed}
      error={wrong ? text('ui.bench.name-rule') : undefined}
      onChange={(event) => setTyped(event.currentTarget.value.trim())}
      onBlur={() => name(typed)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') name(typed);
      }}
    />
  );
};

type Form = {
  client: Api;
  issue: string;
  listed: BenchSuites;
  add: (suite: string, scope: BenchScope) => void;
  busy: boolean;
};

// The scope of a listed suite: the project's when it lists one of that name, as bench run takes it first; null for a new one.
const heldIn = (suites: BenchSuites['suites'], name: string): BenchScope | null =>
  BenchScope.options
    .toReversed()
    .find((scope) => suites.some((suite) => suite.name === name && suite.scope === scope)) ?? null;

// The suite, a listed one or a new name, its scope, why the task is a candidate there, and Add.
const AddForm = ({ client, issue, listed, add, busy }: Form): ReactNode => {
  const [picked, setPicked] = useState('default');
  const [named, setNamed] = useState('');
  const [scope, setScope] = useState<BenchScope>(heldIn(listed.suites, 'default') ?? 'user');
  const suite = picked === NEW ? named : picked;
  const valid = BenchSuiteName.safeParse(suite).success;
  const candidate = useAnswer(
    ['bench-candidate', issue, suite, scope],
    valid ? () => client.GET('/api/bench/candidate', { params: { query: { issue, suite, scope } } }) : null,
  );
  return (
    <WithFindings findings={listed.findings}>
      <Stack gap="sm" align="flex-start">
        <Choice
          name={text('ui.bench.suite')}
          value={picked}
          values={[...suiteNames(listed.suites), NEW]}
          label={(name) => (name === NEW ? text('ui.bench.new-suite') : name)}
          choose={(name) => {
            setPicked(name);
            // A new suite's field starts empty.
            setNamed('');
            setScope(heldIn(listed.suites, name) ?? scope);
          }}
        />
        {picked === NEW && <NewSuite name={setNamed} />}
        <Radio.Group<BenchScope> label={text('ui.bench.scope')} value={scope} onChange={setScope}>
          <Stack gap="xs" mt="xs">
            {BenchScope.options.map((option) => (
              <Radio key={option} value={option} label={text('ui.bench.scope-option', { scope: option })} />
            ))}
          </Stack>
        </Radio.Group>
        {valid && <Shown {...candidate}>{(data) => <Candidate {...data} />}</Shown>}
        <Button loading={busy} disabled={!valid} onClick={() => add(suite, scope)}>
          {text('ui.bench.confirm')}
        </Button>
      </Stack>
    </WithFindings>
  );
};

// The suites of the user and of the clone of the issue's repository, whose suite folder the project scope is, and the request
// that adds the task. Both reads are anew each time the form opens, so a suite the add made shows.
const useAdd = (client: Api, issue: string, open: boolean) => {
  const adding = useRequest(
    async (body: { suite: string; scope: BenchScope }) =>
      accepted(await client.POST('/api/bench/add', { body: { issue, ...body } })).output,
  );
  const repo = issue.slice(0, issue.indexOf('#'));
  const suites = useAnswer(
    ['bench-suites', repo],
    open ? () => client.GET('/api/bench/suites', { params: { query: { repo } } }) : null,
  );
  return { adding, suites };
};

type Adding = ReturnType<typeof useAdd> & { client: Api; issue: string; done: () => void };

const SuiteForm = ({ client, issue, adding, suites, done }: Adding): ReactNode => (
  <Shown {...suites}>
    {(listed) => (
      <AddForm
        client={client}
        issue={issue}
        listed={listed}
        add={(suite, scope) => void adding.send({ suite, scope }).then((added) => added && done())}
        busy={adding.sending}
      />
    )}
  </Shown>
);

/**
 * Add to bench opens a form: a suite of `cedarloom bench list --json` or a new one, `default` first, its scope, and why the
 * task is a candidate there, from `cedarloom bench add --dry-run --json`. Add runs `cedarloom bench add` with that suite and
 * scope, closes the form and shows what the command printed, or its refusal.
 */
export const AddToBench = ({ client, issue }: { client: Api; issue: string }): ReactNode => {
  const [open, setOpen] = useState(false);
  const add = useAdd(client, issue, open);
  return (
    <Stack gap="xs" align="flex-start">
      <Button size="compact-sm" variant="default" aria-expanded={open} onClick={() => setOpen(!open)}>
        {text('ui.bench.add')}
      </Button>
      {open && <SuiteForm client={client} issue={issue} {...add} done={() => setOpen(false)} />}
      <SentAnswer shown={add.adding.data} failed={add.adding.error} focus={!open} />
    </Stack>
  );
};

/** The form of Add to bench as a dialog holds it, open at once and gone once the task is added. */
export const AddToBenchForm = ({ client, issue }: { client: Api; issue: string }): ReactNode => {
  const add = useAdd(client, issue, true);
  const added = add.adding.data !== undefined;
  return (
    <Stack gap="xs">
      {!added && <SuiteForm client={client} issue={issue} {...add} done={() => undefined} />}
      <SentAnswer shown={add.adding.data} failed={add.adding.error} focus={added} />
    </Stack>
  );
};
