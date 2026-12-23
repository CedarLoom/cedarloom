import { Button, Code, Group, Modal, Stack, Text } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { Load } from './load.tsx';
import { text } from './message.ts';

// The whole file as cedarloom export writes it, and the button that saves the same text.
const Report = ({ file }: { file: string }): ReactNode => (
  <Stack>
    <Text>{text('ui.export.intro')}</Text>
    <Code block tabIndex={0} style={{ whiteSpace: 'pre-wrap', maxHeight: '55vh', overflow: 'auto' }}>
      {file}
    </Code>
    <Group justify="flex-end">
      <Button
        component="a"
        href={`data:application/json;charset=utf-8,${encodeURIComponent(file)}`}
        download={`cedarloom-report-${new Date().toISOString().slice(0, 10)}.json`}
      >
        {text('ui.export.save')}
      </Button>
    </Group>
  </Stack>
);

/** The button that opens the anonymous report of `cedarloom export --json`: its whole text first, then the way to save it. */
export const ExportReport = ({ client }: { client: Api }): ReactNode => {
  // When the dialog opened, null while it is closed: each opening reads a new report.
  const [opened, setOpened] = useState<number | null>(null);
  return (
    <Group>
      <Button variant="default" onClick={() => setOpened(Date.now())}>
        {text('ui.export.open')}
      </Button>
      {opened !== null && (
        <Modal
          opened
          onClose={() => setOpened(null)}
          title={text('ui.export.title')}
          size="xl"
          closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
        >
          <Load queryKey={['export', opened]} request={() => client.GET('/api/export')}>
            {(report) => <Report file={`${JSON.stringify(report, null, 2)}\n`} />}
          </Load>
        </Modal>
      )}
    </Group>
  );
};
