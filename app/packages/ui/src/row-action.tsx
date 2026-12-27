import { Button, Code, Stack } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { CliUpdateButton } from './cli-update.tsx';
import { CopyLine } from './copy-line.tsx';
import { text } from './message.ts';
import type { RowFix } from './row-actions.ts';
import { accepted, useRequest } from './request.ts';

const CliFixButton = ({
  client,
  fix,
  label,
}: {
  client: Api;
  fix: Extract<NonNullable<RowFix>, { kind: 'cli' }>['fix'];
  label: string;
}): ReactNode => {
  const queries = useQueryClient();
  const running = useRequest(async () => accepted(await client.POST('/api/fix', { body: fix })).output);
  const run = async (): Promise<void> => {
    if (await running.send()) await queries.invalidateQueries();
  };
  return (
    <Stack gap={4} align="flex-start">
      <Button size="compact-xs" variant="default" loading={running.sending} onClick={() => void run()}>
        {label}
      </Button>
      <SentAnswer shown={running.data} failed={running.error} />
    </Stack>
  );
};

/** A button that shows or hides `guide` as a code block below it. */
export const GuideButton = ({ guide, label }: { guide: string; label: string }): ReactNode => {
  const [open, setOpen] = useState(false);
  return (
    <Stack gap={4} align="flex-start">
      <Button size="compact-xs" variant="default" aria-expanded={open} onClick={() => setOpen((shown) => !shown)}>
        {label}
      </Button>
      {open && (
        <Code block style={{ whiteSpace: 'pre-wrap' }}>
          {guide}
        </Code>
      )}
    </Stack>
  );
};

/** Renders a CLI fix button, the CLI update button, an owner-only GitHub link button, a command to copy, a manual guidance toggle, or nothing
 *  when `fix` is null. */
export const RowAction = ({ client, fix }: { client: Api; fix: RowFix }): ReactNode => {
  if (fix === null) return null;
  if (fix.kind === 'update') return <CliUpdateButton client={client} />;
  if (fix.kind === 'cli') {
    return <CliFixButton client={client} fix={fix.fix} label={text('ui.fix.cli', { label: fix.label })} />;
  }
  if (fix.kind === 'command') return <CopyLine line={fix.line} />;
  if (fix.kind === 'owner') {
    return (
      <Button component="a" href={fix.url} size="compact-xs" variant="default">
        {text('ui.fix.owner', { label: fix.label })}
      </Button>
    );
  }
  return <GuideButton guide={fix.text} label={text('ui.fix.guide')} />;
};
