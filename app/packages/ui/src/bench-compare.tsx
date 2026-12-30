import { BenchExport, type BenchComparison, type BenchRunSummary } from '@cedarloom/core';
import { Button, FileInput, Group, List, MultiSelect, Stack, Text } from '@mantine/core';
import { type ReactNode, useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { nameOfRun, ofText } from './bench-format.ts';
import { MeasureTable } from './bench-table.tsx';
import { Failed } from './load.tsx';
import { text } from './message.ts';
import { accepted, Refused, useRequest } from './request.ts';
import { Section } from './section.tsx';

// What cedarloom bench compare takes, and as much as it reads.
const MOST = 20;
const PANEL = 'bench-compare';
const MAX_BYTES = 8 * 1024 * 1024;

interface Picked {
  runs: readonly BenchRunSummary[];
  files: readonly File[];
}

// The bench file a chosen file holds; the command checks the rest of it.
const readFile = async (file: File): Promise<BenchExport> => {
  const refused = new Refused(text('ui.bench.compare.unreadable', { part: 'file', name: file.name }));
  try {
    const read = BenchExport.safeParse(JSON.parse(await file.text()));
    if (read.success) return read.data;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw refused;
};

// The comparison with the name of each of its files: the runs come first, as the server passes them.
const compare = async (client: Api, { runs, files }: Picked) => {
  if (files.reduce((sum, { size }) => sum + size, 0) > MAX_BYTES)
    throw new Refused(text('ui.bench.compare.unreadable', { part: 'size', name: '' }));
  const body = { runs: runs.map(({ run }) => run), files: await Promise.all(files.map(readFile)) };
  const comparison = accepted(await client.POST('/api/bench/compare', { body }));
  return { comparison, names: [...runs.map(nameOfRun), ...files.map(({ name }) => name)] };
};

// Whether the numbers can be compared, then one table over all files, or one per file where they cannot.
const Compared = ({
  comparison: { tasks, judges, files, setups, parts },
  names,
}: {
  comparison: BenchComparison;
  names: readonly string[];
}): ReactNode => {
  const known = new Map(setups.map(({ setup, file, name }) => [setup, `${file}: ${name}`]));
  return (
    <Stack>
      <List type="ordered">
        {files.map((file, index) => (
          // A file goes by its place: two may share a name.
          <List.Item key={index} style={{ overflowWrap: 'anywhere' }}>
            {text('ui.bench.compare.file', {
              name: names[index] ?? file.name,
              tasks: file.tasks,
              tries: ofText(file.tries, file.planned),
            })}
          </List.Item>
        ))}
      </List>
      <Text fw={600}>{text('ui.bench.compare.tasks', { tasks })}</Text>
      {tasks === 'same' && judges.length > 1 && (
        <Text>{text('ui.bench.compare.judges', { judges: judges.join(', ') })}</Text>
      )}
      {parts.map((part, index) => (
        <MeasureTable
          key={part.name}
          title={
            tasks === 'same'
              ? text('ui.bench.section', { section: 'setups' })
              : `${index + 1}. ${names[index] ?? part.name}`
          }
          part={part}
          setups={part.setups.map(({ setup }) => setup)}
          nameOf={(setup) => known.get(setup) ?? setup}
        />
      ))}
    </Stack>
  );
};

// The runs to pick by name. Two runs of a suite that started in the same minute have one name, so those are numbered too.
const choicesOf = (runs: readonly BenchRunSummary[]) => {
  const names = runs.map(nameOfRun);
  return runs.map((run, index) => {
    const name = names[index] ?? '';
    const nth = names.slice(0, index + 1).filter((one) => one === name).length;
    return { value: run.run, label: names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} (${nth})` };
  });
};

const Pickers = ({
  runs,
  ids,
  setIds,
  files,
  setFiles,
}: {
  runs: readonly BenchRunSummary[];
  ids: string[];
  setIds: (ids: string[]) => void;
  files: File[];
  setFiles: (files: File[]) => void;
}): ReactNode => (
  <>
    <MultiSelect
      label={text('ui.bench.compare.pick', { what: 'runs' })}
      w="24rem"
      maw="100%"
      data={choicesOf(runs)}
      value={ids}
      onChange={setIds}
      searchable
    />
    <FileInput
      label={text('ui.bench.compare.pick', { what: 'files' })}
      w="24rem"
      maw="100%"
      accept="application/json,.json"
      multiple
      value={files}
      onChange={setFiles}
    />
  </>
);

/**
 * Puts own ended runs and files saved from runs, also another person's, side by side with `cedarloom bench compare`. A run given as `first`
 * is picked from the start, and the panel comes into view.
 */
export const BenchComparePanel = ({
  client,
  runs,
  first,
}: {
  client: Api;
  runs: readonly BenchRunSummary[];
  first: string | undefined;
}): ReactNode => {
  const [ids, setIds] = useState<string[]>(first === undefined ? [] : [first]);
  useEffect(() => {
    if (first !== undefined) document.getElementById(PANEL)?.scrollIntoView({ block: 'center' });
  }, [first]);
  const [files, setFiles] = useState<File[]>([]);
  const request = useRequest((picked: Picked) => compare(client, picked));
  const ended = runs.filter(({ state, tries }) => state !== 'running' && tries > 0);
  const picked = { runs: ended.filter(({ run }) => ids.includes(run)), files };
  const count = picked.runs.length + files.length;
  return (
    <Section id={PANEL} title={text('ui.bench.section', { section: 'compare' })}>
      <Text size="sm" c="dimmed">
        {text('ui.bench.compare.about', { most: MOST })}
      </Text>
      <Group align="flex-end">
        <Pickers runs={ended} ids={ids} setIds={setIds} files={files} setFiles={setFiles} />
        <Button
          disabled={count < 2 || count > MOST}
          loading={request.sending}
          onClick={() => void request.send(picked)}
        >
          {text('ui.bench.compare.start')}
        </Button>
      </Group>
      {request.error !== null && <Failed message={request.error} focus={false} />}
      {request.data !== undefined && <Compared {...request.data} />}
    </Section>
  );
};
