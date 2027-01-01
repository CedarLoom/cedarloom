import { Anchor, Button, Group, Title } from '@mantine/core';
import { type NavigateOptions, useNavigate, useRouter } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { focused } from './load.tsx';
import { text } from './message.ts';

/** The way back from a details page: through the history, else to `fallback`. */
export const useBack = (fallback: NavigateOptions): (() => void) => {
  const { history } = useRouter();
  const navigate = useNavigate();
  return () => {
    if (history.canGoBack()) history.back();
    else void navigate(fallback);
  };
};

/** The head of a details page: the way back, which takes the focus, then the title, if it has one, and its GitHub page. */
export const DetailHead = ({
  back,
  label,
  title,
  github,
}: {
  back: () => void;
  label: string;
  title: string | null;
  github: string | null;
}): ReactNode => (
  <>
    <Button variant="subtle" onClick={back} ref={focused}>
      {label}
    </Button>
    {title !== null && (
      <Group gap="md" align="center">
        <Title order={2}>{title}</Title>
        {github !== null && (
          <Anchor className="lone-link" href={github}>
            {text('ui.details.github')}
          </Anchor>
        )}
      </Group>
    )}
  </>
);
