import { WorkMode } from '@cedarloom/core';
import { Button, Loader, Menu, Stack, Text } from '@mantine/core';
import { Ban, ChevronDown, Eye, Hammer, type LucideIcon, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { text } from './message.ts';
import { accepted, useRequest } from './request.ts';

const ICONS: Record<WorkMode, LucideIcon> = { off: Ban, watch: Eye, fix: Wrench, build: Hammer };

// The four modes with what each does, the current one checked.
const Modes = ({ mode, pick }: { mode: WorkMode; pick: (next: WorkMode) => void }): ReactNode => (
  <Menu.RadioGroup value={mode}>
    {WorkMode.options.map((option) => {
      const Icon = ICONS[option];
      return (
        <Menu.RadioItem
          key={option}
          value={option}
          closeMenuOnClick
          // Not the group's onChange, which skips the checked mode: after a failed reread that can be an outdated one.
          onClick={() => pick(option)}
          rightSection={<Icon size={16} aria-hidden />}
        >
          <Text size="sm" fw={option === mode ? 700 : 400}>
            {text('ui.work-mode', { mode: option })}
          </Text>
          <Text size="xs" c="dimmed">
            {text('ui.work-mode.does', { mode: option })}
          </Text>
        </Menu.RadioItem>
      );
    })}
  </Menu.RadioGroup>
);

/** The work mode of a watched repository as an icon and its name, a button that opens the menu of the four modes, each with what it does; calls `done` after a change. */
export const WorkModeControl = ({
  client,
  repo,
  mode,
  done,
}: {
  client: Api;
  repo: string;
  mode: WorkMode;
  done: () => void;
}): ReactNode => {
  const change = useRequest(async (next: WorkMode) =>
    accepted(await client.POST('/api/watcher/mode', { body: { repo, workMode: next } })),
  );
  const pick = (next: WorkMode): void => {
    if (!change.sending) void change.send(next).then((answered) => answered && done());
  };
  const Current = ICONS[mode];
  return (
    <Stack gap={4} align="flex-start">
      <Menu position="bottom-start" withinPortal withInitialFocusPlaceholder={false}>
        <Menu.Target>
          <Button
            size="compact-xs"
            variant="default"
            // Not `loading`, which disables the button: the closing menu could not give it the focus back.
            aria-busy={change.sending}
            leftSection={change.sending ? <Loader size={12} aria-hidden /> : <Current size={12} aria-hidden />}
            rightSection={<ChevronDown size={12} aria-hidden />}
            aria-label={text('ui.work-mode.button', { mode, repo })}
          >
            {text('ui.work-mode', { mode })}
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Modes mode={mode} pick={pick} />
        </Menu.Dropdown>
      </Menu>
      <SentAnswer failed={change.error} />
    </Stack>
  );
};
