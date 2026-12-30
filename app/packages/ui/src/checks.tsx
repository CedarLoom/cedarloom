import {
  Anchor,
  Button,
  Checkbox,
  Group,
  List,
  Modal,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import type { ConfigWriteTarget } from './config-rows.ts';
import { useConfigWrite } from './config-write.ts';
import { useLinks } from './github-page.ts';
import { Listing } from './listing.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { PageLink } from './page-link.tsx';
import { accepted, useRequest } from './request.ts';
import { percentText, tokensText } from './task-format.ts';

type Checks = components['schemas']['Checks'];
type Check = Checks['scorers'][number];
type Grade = components['schemas']['CheckTrial']['rows'][number];

const OFF: ConfigWriteTarget = { kind: 'setting', path: ['scoring', 'off'], scope: 'user' };
const ONLY: ConfigWriteTarget = { kind: 'setting', path: ['scoring', 'scorers'], scope: 'user' };
const EXAMPLES = ['tested', 'small', 'asked'] as const;

const keyOf = ({ name, project }: Pick<Check, 'name' | 'project'>): string => `${project ?? ''} ${name}`;
const pickOf = ({ name, project }: Check) => ({ name, ...(project !== null && { repo: project }) });
const kindText = (check: Check): string => text('ui.checks.kind', { kind: check.kind === 'rubric' ? 'model' : 'script' });
const fromText = ({ from, project }: Check): string => project ?? text('ui.checks.from', { from: from === 'built-in' ? 'builtin' : 'yours' });

// The folder name a sentence gives its check, free among `taken`.
const nameOf = (sentence: string, taken: ReadonlySet<string>): string => {
  const words = sentence
    .normalize('NFKD')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .slice(0, 48)
    .replaceAll(/^-+|-+$/g, '');
  const base = words === '' ? 'check' : words;
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}-${String(n)}`;
  return name;
};

const Refusal = ({ message }: { message: string | null }): ReactNode =>
  message === null ? null : (
    <Text size="sm" c="var(--cl-danger-text)" role="alert">
      {message}
    </Text>
  );

// The switches' writes of the user config, and the reread of the list they change.
const useSwitches = (client: Api, { off, only }: Checks) => {
  const queries = useQueryClient();
  const { writing, applyOne } = useConfigWrite(client);
  const [refused, setRefused] = useState<string | null>(null);
  const set = async (name: string, on: boolean): Promise<boolean> => {
    setRefused(null);
    const next = on ? off.filter((one) => one !== name) : [...new Set([...off, name])];
    let result = await applyOne(OFF, next.length === 0 ? null : next);
    if (result.ok && on && only !== null && !only.includes(name)) result = await applyOne(ONLY, [...only, name]);
    if (!result.ok) setRefused(result.message);
    await queries.invalidateQueries({ queryKey: ['checks'] });
    return result.ok;
  };
  return { writing, refused, set };
};
type Switches = ReturnType<typeof useSwitches>;

// Switching on asks first where a model grades, with the tokens it costs in a week.
const CheckSwitch = ({ check, switches }: { check: Check; switches: Switches }): ReactNode => {
  const [asking, setAsking] = useState(false);
  const change = (on: boolean): void => {
    if (on && check.kind === 'rubric') setAsking(true);
    else void switches.set(check.name, on);
  };
  return (
    <>
      <Switch
        aria-label={text('ui.checks.switch', { name: check.name })}
        checked={check.on}
        disabled={check.locked || switches.writing}
        onChange={(event) => change(event.currentTarget.checked)}
      />
      <Modal
        opened={asking}
        onClose={() => setAsking(false)}
        title={text('ui.checks.switch', { name: check.name })}
        closeButtonProps={{ 'aria-label': text('ui.feature.cancel') }}
      >
        <Stack align="flex-start">
          <Text size="sm">
            {text('ui.checks.week', {
              known: check.tokensPerWeek === null ? 'no' : 'yes',
              tokens: tokensText(check.tokensPerWeek),
            })}
          </Text>
          <Button onClick={() => void switches.set(check.name, true).then((done) => done && setAsking(false))}>
            {text('ui.checks.on')}
          </Button>
          <Refusal message={switches.refused} />
        </Stack>
      </Modal>
    </>
  );
};

const GradedTask = ({ grade: { repo, issue, pr, job } }: { grade: Grade }): ReactNode => {
  const links = useLinks();
  const number = issue ?? pr;
  if (repo === null || number === null) return job ?? text('ui.kaizen.local');
  return (
    <PageLink href={links.page(repo, number, issue === null ? 'pullRequest' : 'issue')}>
      {`${repo}#${String(number)}`}
    </PageLink>
  );
};

// Each grade with its reason; the ticked ones are wrong, and the rest say how often you agree.
const Grades = ({ rows }: { rows: Grade[] }): ReactNode => {
  const [wrong, setWrong] = useState<ReadonlySet<number>>(new Set());
  const agreed = rows.length - wrong.size;
  const toggle = (index: number): void => {
    const next = new Set(wrong);
    if (!next.delete(index)) next.add(index);
    setWrong(next);
  };
  if (rows.length === 0) return <Text size="sm">{text('ui.checks.none')}</Text>;
  return (
    <>
      <Text fw={600} role="status">
        {text('ui.checks.agree', { agreed, graded: rows.length, share: percentText(agreed / rows.length) })}
      </Text>
      <List listStyleType="none" spacing="sm">
        {rows.map((grade, index) => (
          <List.Item key={`${String(grade.job)} ${String(index)}`}>
            <Group gap="sm">
              <GradedTask grade={grade} />
              <Text size="sm" fw={600}>
                {grade.label}
              </Text>
              <Checkbox label={text('ui.checks.wrong')} checked={wrong.has(index)} onChange={() => toggle(index)} />
            </Group>
            <Text size="sm">{grade.reason}</Text>
          </List.Item>
        ))}
      </List>
    </>
  );
};

// The cost first, then the trial on ten finished tasks, which saves no score.
const Trial = ({ client, check }: { client: Api; check: Check }): ReactNode => {
  const pick = pickOf(check);
  const trial = useRequest(async () => accepted(await client.POST('/api/checks/trial', { body: pick })));
  const problems = (list: string[]): ReactNode =>
    list.map((line) => (
      <Text size="sm" key={line}>
        {line}
      </Text>
    ));
  return (
    <Load
      queryKey={['check-trial', check.name, check.project, check.rubric]}
      request={() => client.GET('/api/checks/trial', { params: { query: pick } })}
    >
      {(estimate) => (
        <Stack align="flex-start" gap="sm">
          <Text size="sm">
            {text('ui.checks.cost', { jobs: estimate.jobs.length, tokens: tokensText(estimate.tokens) })}
          </Text>
          {problems(estimate.problems)}
          <Button loading={trial.sending} disabled={estimate.jobs.length === 0} onClick={() => void trial.send()}>
            {text('ui.checks.try')}
          </Button>
          <Refusal message={trial.error} />
          {trial.data !== undefined && (
            <>
              {problems(trial.data.problems)}
              <Grades key={trial.submittedAt} rows={trial.data.rows} />
            </>
          )}
        </Stack>
      )}
    </Load>
  );
};

// What a check looks at, and what you can change of it: a built-in one is copied first, your copy goes back in one press.
const Detail = ({ client, check }: { client: Api; check: Check }): ReactNode => {
  const queries = useQueryClient();
  const [rubric, setRubric] = useState(check.rubric);
  const change = useRequest(async (to: 'copy' | 'reset' | 'edit') => {
    const body = { name: check.name };
    accepted(
      to === 'edit'
        ? await client.POST('/api/checks/edit', { body: { ...body, rubric } })
        : await client.POST(`/api/checks/${to}`, { body }),
    );
    await queries.invalidateQueries({ queryKey: ['checks'] });
  });
  const editable = check.from === 'yours' && check.kind === 'rubric';
  return (
    <Stack align="stretch">
      <Text size="sm">{check.description}</Text>
      {editable ? (
        <Textarea
          label={text('ui.checks.rubric')}
          autosize
          maxRows={12}
          value={rubric}
          onChange={(event) => setRubric(event.currentTarget.value)}
        />
      ) : (
        <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
          {check.rubric}
        </Text>
      )}
      <Group>
        {editable && (
          <Button
            variant="default"
            disabled={rubric.trim() === '' || rubric === check.rubric || change.sending}
            onClick={() => void change.send('edit')}
          >
            {text('ui.checks.save')}
          </Button>
        )}
        {check.from === 'built-in' && (
          <Button variant="default" disabled={change.sending} onClick={() => void change.send('copy')}>
            {text('ui.checks.copy')}
          </Button>
        )}
        {check.replaces && (
          <Button variant="default" disabled={change.sending} onClick={() => void change.send('reset')}>
            {text('ui.checks.reset')}
          </Button>
        )}
      </Group>
      <Refusal message={change.error} />
      <Trial client={client} check={check} />
    </Stack>
  );
};

// One sentence, or an example of one: the check it adds stays off until you switch it on.
const Add = ({
  client,
  switches,
  taken,
  added,
}: {
  client: Api;
  switches: Switches;
  taken: ReadonlySet<string>;
  added: (name: string) => void;
}): ReactNode => {
  const queries = useQueryClient();
  const [sentence, setSentence] = useState('');
  const [partly, setPartly] = useState(false);
  const add = useRequest(async () => {
    const name = nameOf(sentence, taken);
    // Off before it exists, so no job is graded by it before you tried it.
    if (!(await switches.set(name, false))) return;
    accepted(await client.POST('/api/checks', { body: { name, sentence, partly } }));
    await queries.invalidateQueries({ queryKey: ['checks'] });
    added(name);
  });
  return (
    <Stack align="stretch">
      <TextInput
        label={text('ui.checks.sentence')}
        maxLength={500}
        value={sentence}
        onChange={(event) => setSentence(event.currentTarget.value)}
      />
      <Group gap="sm">
        {EXAMPLES.map((example) => (
          <Anchor
            component="button"
            type="button"
            size="sm"
            key={example}
            onClick={() => setSentence(text('ui.checks.example', { example }))}
          >
            {text('ui.checks.example', { example })}
          </Anchor>
        ))}
      </Group>
      <Checkbox
        label={text('ui.checks.partly')}
        checked={partly}
        onChange={(event) => setPartly(event.currentTarget.checked)}
      />
      <Button disabled={sentence.trim() === ''} loading={add.sending} onClick={() => void add.send()}>
        {text('ui.checks.create')}
      </Button>
      <Refusal message={add.error ?? switches.refused} />
    </Stack>
  );
};

const CheckList = ({ client, read }: { client: Api; read: Checks }): ReactNode => {
  const switches = useSwitches(client, read);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const shown = read.scorers.find((check) => keyOf(check) === open);
  const close = { 'aria-label': text('ui.feature.cancel') };
  return (
    <Stack align="flex-start">
      <Button onClick={() => setAdding(true)}>{text('ui.checks.add')}</Button>
      {read.problems.map((problem) => (
        <Refusal key={problem} message={problem} />
      ))}
      <Refusal message={switches.refused} />
      <Listing
        columns={['check', 'kind', 'source', 'per_task', 'switch']}
        numbers={['per_task']}
        rows={read.scorers.map((check) => [
          keyOf(check),
          <Anchor component="button" type="button" size="sm" onClick={() => setOpen(keyOf(check))}>
            {check.name}
          </Anchor>,
          kindText(check),
          fromText(check),
          check.tokensPerTask === null ? null : tokensText(check.tokensPerTask),
          <CheckSwitch check={check} switches={switches} />,
        ])}
      />
      <Modal opened={adding} onClose={() => setAdding(false)} title={text('ui.checks.add')} closeButtonProps={close}>
        <Add
          client={client}
          switches={switches}
          taken={new Set(read.scorers.map(({ name }) => name))}
          added={(name) => {
            setAdding(false);
            setOpen(keyOf({ name, project: null }));
          }}
        />
      </Modal>
      <Modal
        opened={shown !== undefined}
        onClose={() => setOpen(null)}
        size="lg"
        title={shown?.name}
        closeButtonProps={close}
      >
        {shown !== undefined && <Detail key={`${keyOf(shown)} ${shown.from} ${shown.rubric}`} client={client} check={shown} />}
      </Modal>
    </Stack>
  );
};

/**
 * Kaizen's checks (`cedarloom scorer`): each with its kind, where it comes from, its cost per task and its switch
 * (`scoring.off`); add one from a sentence, try it on ten finished tasks, and copy a built-in one to change it.
 */
export const ChecksView = ({ client }: { client: Api }): ReactNode => (
  <Load queryKey={['checks']} request={() => client.GET('/api/checks')}>
    {(read) => <CheckList client={client} read={read} />}
  </Load>
);
