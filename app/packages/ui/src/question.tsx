import './question.css';
import { Box, Button, Group, Stack, Text } from '@mantine/core';
import { createContext, type ReactNode, use, useState } from 'react';
import { createPortal } from 'react-dom';
import { SidePane } from './frame.tsx';
import { focused, focusedInPlace } from './load.tsx';
import { text } from './message.ts';

/** The foot of the side column a question stands in, where its buttons go; null where it stands in the page. */
const FootContext = createContext<HTMLElement | null>(null);

interface Asked {
  label: string;
  prompt: string;
  sending: boolean;
  disabled?: boolean;
  /** The confirm button warns, as for an action that deletes. */
  danger?: boolean;
  /** Cancel stays off, as while what the confirm button started still runs. */
  locked?: boolean;
  /** The focus on the prompt scrolls nothing, as where the caller scrolls a pane of its own to the box. */
  inPlace?: boolean;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}

// A question's buttons: under it in the page, or in the foot of the side column it stands in, Cancel first there.
const Buttons = ({
  sending,
  disabled = false,
  danger = false,
  locked = false,
  confirmLabel,
  onConfirm,
  onCancel,
}: Omit<Asked, 'label' | 'prompt' | 'inPlace' | 'children'>): ReactNode => {
  const foot = use(FootContext);
  const confirm = (
    <Button size="xs" loading={sending} disabled={disabled} color={danger ? 'red.9' : undefined} onClick={onConfirm}>
      {confirmLabel}
    </Button>
  );
  const cancel = (
    <Button size="xs" variant="default" disabled={sending || locked} onClick={onCancel}>
      {text('ui.feature.cancel')}
    </Button>
  );
  return foot === null ? (
    <Group gap="xs">
      {confirm}
      {cancel}
    </Group>
  ) : (
    createPortal(
      <>
        {cancel}
        {confirm}
      </>,
      foot,
    )
  );
};

/**
 * A question where it stands, as in a dialog or a card: focuses `prompt`, renders `children` (command or change list), and offers
 * confirm and cancel buttons while locking Cancel during `sending`. In a `QuestionPane`, the buttons stand in its foot.
 */
export const QuestionBox = ({ label, prompt, inPlace = false, children, ...buttons }: Asked): ReactNode => (
  <Box className="question-box" role="group" aria-label={label}>
    <Stack gap="xs" align="flex-start">
      <Text size="sm" tabIndex={-1} ref={inPlace ? focusedInPlace : focused} style={{ overflowWrap: 'anywhere' }}>
        {prompt}
      </Text>
      {children}
      <Buttons {...buttons} />
    </Stack>
  </Box>
);

/** The side column of a question, whose `QuestionBox` has its buttons in the foot. */
export const QuestionPane = ({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}): ReactNode => {
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  return (
    <SidePane title={title} onClose={onClose} foot={<Group gap="xs" ref={setFoot} />}>
      <FootContext value={foot}>{children}</FootContext>
    </SidePane>
  );
};

/** A question of the page in the side column, so it moves nothing; Escape cancels it unless it is being sent. */
export const Question = (asked: Asked): ReactNode => (
  <QuestionPane
    title={asked.label}
    onClose={() => {
      if (!asked.sending) asked.onCancel();
    }}
  >
    <QuestionBox {...asked} />
  </QuestionPane>
);
