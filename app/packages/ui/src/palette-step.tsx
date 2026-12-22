import { Button, Group, Loader, Stack, Text } from '@mantine/core';
import { type ReactNode, type RefObject, useCallback, useRef, useState } from 'react';
import { type Outcome, SentAnswer } from './action.tsx';
import type { PaletteCommand } from './command-palette.ts';
import { ConfirmBox } from './confirm-box.tsx';
import { text } from './message.ts';
import { useRequest } from './request.ts';

/** An entry whose request the palette shows in place of its list: asked or being sent, or what it answered. */
export interface PaletteStep {
  command: PaletteCommand;
  sending: boolean;
  outcome: Outcome | null;
}

/**
 * The step the palette shows and its moves: `begin` asks first where the entry asks, else sends; `back` returns to the
 * list and its search field; `clear` drops it, as a new query or closing does.
 */
export const usePaletteStep = (input: RefObject<HTMLInputElement | null>) => {
  const [command, setCommand] = useState<PaletteCommand | null>(null);
  // An answer the request gives before it ends, such as an update's while the app restarts, shows until the last.
  const [interim, setInterim] = useState<Outcome | null>(null);
  // Counts the steps begun, so the interim answer of one the owner left shows nowhere.
  const current = useRef(0);
  const request = useRequest(async (run: NonNullable<PaletteCommand['send']>['run']) => {
    const own = current.current;
    return run((shown) => {
      if (current.current === own) setInterim(shown);
    });
  });
  const { reset } = request;
  const clear = useCallback((): void => {
    current.current++;
    setCommand(null);
    setInterim(null);
    reset();
  }, [reset]);
  const begin = (next: PaletteCommand): void => {
    if (next.send === undefined) return;
    clear();
    setCommand(next);
    if (next.send.ask === null) void request.send(next.send.run);
  };
  const confirm = (): void => {
    if (command?.send !== undefined) void request.send(command.send.run);
  };
  const back = (): void => {
    clear();
    input.current?.focus();
  };
  const outcome = request.error === null ? (request.data ?? interim) : { failed: request.error };
  const step: PaletteStep | null = command === null ? null : { command, sending: request.sending, outcome };
  return { step, begin, confirm, back, clear };
};

/** The step in the list's fixed space: the question with Confirm and Cancel, a running line, or the outcome with Back. */
export const StepPanel = ({
  step: { command, sending, outcome },
  confirm,
  back,
}: {
  step: PaletteStep;
  confirm: () => void;
  back: () => void;
}): ReactNode => {
  const ask = command.send?.ask ?? null;
  if (ask !== null && outcome === null)
    return (
      <ConfirmBox
        label={command.label}
        prompt={ask}
        sending={sending}
        confirmLabel={text('ui.settings.confirm')}
        onConfirm={confirm}
        onCancel={back}
      >
        {null}
      </ConfirmBox>
    );
  if (outcome === null)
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
      <SentAnswer {...outcome} focus />
      <Button size="xs" variant="default" onClick={back}>
        {text('ui.palette.back')}
      </Button>
    </Stack>
  );
};
