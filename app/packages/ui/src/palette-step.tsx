import { Button, Group, Loader, Stack, Text } from '@mantine/core';
import { type ReactNode, type RefObject, useCallback, useRef, useState } from 'react';
import { type Outcome, SentAnswer } from './action.tsx';
import type { PaletteCommand } from './command-palette.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { refusalText } from './load.tsx';
import { text } from './message.ts';

/** An entry whose request the palette shows in place of its list: asked, being sent, or what it answered. */
export interface PaletteStep {
  command: PaletteCommand;
  phase: 'ask' | 'sending' | Outcome;
}

/**
 * The step the palette shows and its moves: `begin` asks first where the entry asks, else sends; `back` returns to the
 * list and its search field; `clear` drops it, as a new query or closing does.
 */
export const usePaletteStep = (input: RefObject<HTMLInputElement | null>) => {
  const [step, setStep] = useState<PaletteStep | null>(null);
  // Counts the steps begun, so the late answer of one the owner left shows nowhere.
  const current = useRef(0);
  const send = async (
    command: PaletteCommand,
    run: (shown: (interim: Outcome) => void) => Promise<Outcome>,
  ): Promise<void> => {
    const own = ++current.current;
    setStep({ command, phase: 'sending' });
    try {
      // An answer the request gives before it ends, such as an update's while the app restarts, shows until the last.
      const phase = await run((interim) => {
        if (current.current === own) setStep({ command, phase: interim });
      });
      if (current.current === own) setStep({ command, phase });
    } catch (error) {
      if (current.current === own) setStep({ command, phase: { failed: refusalText(undefined) } });
      throw error;
    }
  };
  const begin = (command: PaletteCommand): void => {
    if (command.send === undefined) return;
    current.current++;
    if (command.send.ask === null) void send(command, command.send.run);
    else setStep({ command, phase: 'ask' });
  };
  const confirm = (): void => {
    if (step?.command.send !== undefined) void send(step.command, step.command.send.run);
  };
  const clear = useCallback((): void => {
    current.current++;
    setStep(null);
  }, []);
  const back = (): void => {
    clear();
    input.current?.focus();
  };
  return { step, begin, confirm, back, clear };
};

/** The step in the list's fixed space: the question with Confirm and Cancel, a running line, or the outcome with Back. */
export const StepPanel = ({
  step: { command, phase },
  confirm,
  back,
}: {
  step: PaletteStep;
  confirm: () => void;
  back: () => void;
}): ReactNode => {
  const ask = command.send?.ask ?? null;
  if (ask !== null && (phase === 'ask' || phase === 'sending'))
    return (
      <ConfirmBox
        label={command.label}
        prompt={ask}
        sending={phase === 'sending'}
        confirmLabel={text('ui.settings.confirm')}
        onConfirm={confirm}
        onCancel={back}
      >
        {null}
      </ConfirmBox>
    );
  if (phase === 'ask' || phase === 'sending')
    return (
      <Group gap="xs" role="status">
        <Loader size="xs" />
        <Text size="sm">{text('ui.palette.running', { label: command.label })}</Text>
      </Group>
    );
  return (
    <Stack gap="xs" align="flex-start">
      <Text size="sm" fw={500}>
        {command.label}
      </Text>
      <SentAnswer sent={phase} focus />
      <Button size="xs" variant="default" onClick={back}>
        {text('ui.palette.back')}
      </Button>
    </Stack>
  );
};
