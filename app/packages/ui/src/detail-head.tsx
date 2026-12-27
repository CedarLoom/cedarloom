import { Anchor, Button, Group, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { focused } from './load.tsx';
import { text } from './message.ts';

/** The head of a details page: the way back, which takes the focus, then the title and its GitHub page. */
export const DetailHead = ({
  back,
  label,
  title,
  github,
}: {
  back: () => void;
  label: string;
  title: string;
  github: string | null;
}): ReactNode => (
  <>
    <Button variant="subtle" onClick={back} ref={focused}>
      {label}
    </Button>
    <Group gap="md" align="center">
      <Title order={2}>{title}</Title>
      {github !== null && <Anchor href={github}>{text('ui.details.github')}</Anchor>}
    </Group>
  </>
);
