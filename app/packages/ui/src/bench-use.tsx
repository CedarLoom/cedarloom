import type { BenchRunSummary, BenchUse } from '@cedarloom/core';
import { Alert, Button, Group, Modal, Stack, Text, Title } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { modelText, setupText } from './bench-format.ts';
import { focused, Shown, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';

type Class = BenchUse['classes'][number];
type Used = Class['changes'][number]['value'][number];

const usedText = (used: Used): string => {
  if ('flow' in used) return used.flow === 'builtin/implement' ? text('ui.bench.setup.no-flow') : used.flow;
  if ('command' in used) return used.command;
  return used.size === undefined
    ? modelText(used)
    : text('ui.bench.use.sized', { model: modelText(used), size: used.size });
};
const listText = (values: readonly Used[]): string => values.map(usedText).join(', ') || text('ui.tasks.none');

// Why the data of a class is too thin to be sure of its setup; null where it is not.
const thinText = ({ undecided, k }: Class): string | null => {
  if (undecided === null) return null;
  const cheaper = k === null ? 'more' : 'tries';
  return text('ui.bench.use.thin', { why: undecided === 'cheaper' ? cheaper : undecided, tries: k ?? 0 });
};

// One risk class: the setup that won it, how sure that is, and each setting now and then, or why it stays.
const RiskClass = ({ entry }: { entry: Class }): ReactNode => {
  const { risk, tasks, configuration, changes, held } = entry;
  const thin = thinText(entry);
  return (
    <Stack gap="xs" component="section" aria-label={text('ui.bench.risk', { risk })}>
      <Title order={3} size="h5">
        {text('ui.bench.use.class', { risk: text('ui.bench.risk', { risk }), tasks })}
      </Title>
      <Text style={{ overflowWrap: 'anywhere' }}>
        {configuration === null ? text('ui.bench.use.no-pick') : setupText(configuration)}
      </Text>
      {thin !== null && <Alert color="yellow">{thin}</Alert>}
      {changes.length > 0 && (
        <dl className="bench-changes">
          {changes.map(({ key, current, value }) => (
            <div key={key}>
              <dt>{text('ui.bench.use.key', { key })}</dt>
              <dd>{text('ui.bench.use.change', { before: listText(current), after: listText(value) })}</dd>
            </div>
          ))}
        </dl>
      )}
      {held.map(({ key, reason }) => (
        <Text key={key} size="sm" c="dimmed">
          {text('ui.bench.use.held', { key: text('ui.bench.use.key', { key }), reason })}
        </Text>
      ))}
      {configuration !== null && changes.length === 0 && held.length === 0 && (
        <Text size="sm" c="dimmed">
          {text('ui.bench.use.same')}
        </Text>
      )}
    </Stack>
  );
};

type Run = { client: Api; run: string; repo: string };

// What of your settings the run's winners change, and the button that sets it, which sends just what is shown.
const Settings = ({ client, run, repo, close }: Run & { close: () => void }): ReactNode => {
  const queries = useQueryClient();
  const params = { path: { run } };
  const read = useAnswer(['bench', 'use', run], () =>
    client.GET('/api/bench/runs/{run}/use', { params: { ...params, query: { repo } } }),
  );
  const using = useRequest(async (set: BenchUse['set']) => {
    accepted(await client.POST('/api/bench/runs/{run}/use', { params, body: { repo, set } }));
  });
  const [done, setDone] = useState(false);
  const use = async (set: BenchUse['set']): Promise<void> => {
    if (await using.send(set)) setDone(true);
    // The settings changed under every view that shows one.
    await queries.invalidateQueries();
  };
  if (done)
    return (
      <Text tabIndex={-1} ref={focused}>
        {text('ui.bench.use.done')}
      </Text>
    );
  return (
    <Shown {...read}>
      {({ classes, set }) => (
        <Stack>
          <Text size="sm" c="dimmed">
            {text('ui.bench.use.about')}
          </Text>
          {classes.length === 0 && <Text>{text('ui.bench.use.no-class')}</Text>}
          {classes.map((entry) => (
            <RiskClass key={entry.risk} entry={entry} />
          ))}
          <SentAnswer failed={using.error} />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" disabled={using.sending} onClick={close}>
              {text('ui.feature.cancel')}
            </Button>
            <Button loading={using.sending} disabled={set.length === 0} onClick={() => void use(set)}>
              {text('ui.bench.use.confirm')}
            </Button>
          </Group>
        </Stack>
      )}
    </Shown>
  );
};

/** Use for builds: shows what of your settings a run's winner per risk class changes, now and then, and sets it once confirmed. */
export const UseForBuilds = ({ client, run }: { client: Api; run: BenchRunSummary }): ReactNode => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="xs" disabled={run.state === 'running' || run.repo === null} onClick={() => setOpen(true)}>
        {text('ui.bench.use')}
      </Button>
      <Modal
        opened={open}
        onClose={() => setOpen(false)}
        size="lg"
        title={text('ui.bench.use')}
        closeButtonProps={{ 'aria-label': text('ui.feature.cancel') }}
      >
        <Settings client={client} run={run.run} repo={run.repo ?? ''} close={() => setOpen(false)} />
      </Modal>
    </>
  );
};
