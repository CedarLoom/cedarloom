import type { BenchRunSummary } from '@cedarloom/core';
import { Button, Modal, Stack, Switch } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { WholeFile } from './export-report.tsx';
import { Load } from './load.tsx';
import { text } from './message.ts';

/**
 * Saves an ended run as the file `cedarloom bench export` makes to be shared: its whole text first, then the way to save it. With the
 * tasks' titles, which can hold names, it says to read them before the file is shared.
 */
export const SaveRun = ({ client, run: { run, state, tries } }: { client: Api; run: BenchRunSummary }): ReactNode => {
  const [open, setOpen] = useState(false);
  const [withTitles, setWithTitles] = useState(false);
  const titles = withTitles ? 'with' : 'without';
  return (
    <>
      <Button
        size="xs"
        variant="default"
        disabled={state === 'running' || tries === 0}
        onClick={() => {
          setWithTitles(false);
          setOpen(true);
        }}
      >
        {text('ui.bench.save')}
      </Button>
      <Modal
        opened={open}
        onClose={() => setOpen(false)}
        title={text('ui.bench.save')}
        size="xl"
        closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
      >
        <Stack>
          <Switch
            label={text('ui.bench.save.titles')}
            checked={withTitles}
            onChange={({ currentTarget: { checked } }) => setWithTitles(checked)}
          />
          <Load
            queryKey={['bench', 'export', run, titles]}
            request={() => client.GET('/api/bench/runs/{run}/export', { params: { path: { run }, query: { titles } } })}
          >
            {(file) => (
              <WholeFile
                about={text('ui.bench.save.about', { titles })}
                file={`${JSON.stringify(file, null, 2)}\n`}
                name={`cedarloom-bench-${run}.json`}
              />
            )}
          </Load>
        </Stack>
      </Modal>
    </>
  );
};
