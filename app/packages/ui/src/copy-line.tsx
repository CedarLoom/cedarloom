import { ActionIcon, Code, CopyButton, Group } from '@mantine/core';
import { Check, Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import { text } from './message.ts';

/** A command or setting as text, with a button that copies it. */
export const CopyLine = ({ line }: { line: string }): ReactNode => (
  <Group gap="xs" wrap="nowrap" align="flex-start">
    <Code style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{line}</Code>
    <CopyButton value={line}>
      {({ copied, copy }) => (
        <ActionIcon variant="subtle" color="gray" onClick={copy} aria-label={text('ui.copy', { copied })}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </ActionIcon>
      )}
    </CopyButton>
  </Group>
);
