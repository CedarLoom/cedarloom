import { printable, printableJson } from '@cedarloom/core';
import { Box, Button, Code, Stack, Text } from '@mantine/core';
import { createContext, type ReactNode, type RefObject, use, useEffect, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { useReadOnly } from './client-context.ts';
import { RunLines, type RunState, useExtensionRun } from './extension-run.tsx';
import { SidePane, useLost } from './frame.tsx';
import { Failed, focused } from './load.tsx';
import { text } from './message.ts';

type Shown = Extract<RunState['lines'][number], { commit: string }>;

const TryContext = createContext<((pull: string) => void) | null>(null);

/** Asks in the side column whether to run `pull`, an open pull request as owner/repo#n; nothing where the app only reads. */
export const TryChange = ({ pull }: { pull: string }): ReactNode => {
  const open = use(TryContext);
  const readOnly = useReadOnly();
  const lost = useLost();
  if (open === null || readOnly) return null;
  return (
    <Button size="compact-sm" variant="default" disabled={lost} onClick={() => open(pull)}>
      {text('ui.try.action')}
    </Button>
  );
};

// The author, the commit and each command, as the config names it.
const Facts = ({ shown: { title, author, commit, commands } }: { shown: Shown }): ReactNode => (
  <Stack gap={4} align="flex-start">
    <Text size="sm" fw={600}>
      {printable(title)}
    </Text>
    <Text size="sm">{text('ui.pull.author', { author })}</Text>
    <Text size="sm">
      {text('ui.try.commit')} <Code>{printable(commit)}</Code>
    </Text>
    <Text size="sm">{text('ui.try.commands')}</Text>
    {commands.map((command, at) => (
      <Code key={at}>{printableJson(JSON.stringify(command))}</Code>
    ))}
  </Stack>
);

type Step = 'start' | 'stop' | 'again';
type Run = Pick<ReturnType<typeof useExtensionRun>, 'lines' | 'running'> & {
  outcome: { shown?: string; failed?: string };
};

const stepOf = ({ running, outcome }: Run, going: boolean): Step => {
  if (going) return 'stop';
  return !running && (outcome.failed !== undefined || outcome.shown !== undefined) ? 'again' : 'start';
};

interface Tried {
  run: Run;
  shown: Shown | undefined;
  step: Step;
}

// How the try ended or why it cannot be read, else how long it goes on.
const Ended = ({ outcome: { failed, shown } }: Pick<Run, 'outcome'>): ReactNode => {
  if (failed !== undefined) return <Failed message={failed} focus={false} />;
  return (
    <Text size="sm" role="status" {...(shown === undefined && { c: 'dimmed' })}>
      {text(shown === undefined ? 'ui.try.hint' : 'ui.try.ended')}
    </Text>
  );
};

// Two areas of a fixed height, there before what fills them, so nothing below them moves. Why nothing could be read, as a missing
// setting, takes the place of the facts.
const Parts = ({
  run: { lines, outcome },
  shown,
  step,
  log,
}: Tried & { log: RefObject<HTMLDivElement | null> }): ReactNode => (
  <Stack gap="sm">
    <Text size="sm" tabIndex={-1} ref={focused}>
      {text('ui.try.ask')}
    </Text>
    <Box className="live-log try-facts" tabIndex={0} role="group" aria-label={text('ui.try.facts')}>
      {shown !== undefined && <Facts shown={shown} />}
      {shown === undefined &&
        (outcome.failed === undefined ? (
          <Text size="sm" c="dimmed">
            {/* A run that ended without a question found a preview, which its lines link. */}
            {text(outcome.shown === undefined ? 'ui.try.reading' : 'ui.try.preview')}
          </Text>
        ) : (
          <Failed message={outcome.failed} focus={false} />
        ))}
    </Box>
    <RunLines
      action={text('ui.try.action')}
      lines={lines.filter((line) => 'progress' in line)}
      ref={log}
      waiting={text('ui.try.waiting', { step })}
    />
    <Ended outcome={shown === undefined ? {} : outcome} />
  </Stack>
);

// The try in the side column, with its one button at the foot.
const TryPane = ({
  pull,
  busy,
  act,
  close,
  ...tried
}: Tried & { pull: string; busy: boolean; act: () => void; close: () => void }): ReactNode => {
  const log = useRef<HTMLDivElement>(null);
  return (
    <SidePane
      title={text('ui.try.of', { pull })}
      onClose={close}
      foot={
        <Button
          size="xs"
          fullWidth
          loading={busy}
          disabled={tried.step === 'start' && tried.shown === undefined}
          onClick={() => {
            // The button is off until the answer, so the focus waits where the progress shows.
            log.current?.focus({ preventScroll: true });
            act();
          }}
        >
          {text('ui.try.step', { step: tried.step })}
        </Button>
      }
    >
      <Parts {...tried} log={log} />
    </SidePane>
  );
};

// The one try of the page: which pull request, whether its column is open and whether its commands were started.
const useTry = (client: Api) => {
  const [asked, setAsked] = useState<{ pull: string; open: boolean; turn: number } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [stopping, setStopping] = useState(false);
  const run = useExtensionRun({
    client,
    begin: (ref: string) => client.POST('/api/pulls/try', { body: { ref } }),
  });
  const going = confirmed && run.running;
  // A question nobody sees any more waits for nothing; one that was started goes on.
  const dropped = asked?.open === false && run.running && !confirmed;
  useEffect(() => {
    if (dropped) void run.stop();
  }, [dropped]);
  const begin = async (ref: string): Promise<void> => {
    setConfirmed(false);
    setStopping(false);
    if (run.running) await run.stop();
    await run.start(ref);
  };
  const at = run.lines.findLastIndex((line) => 'commit' in line);
  const shown = run.lines.find((line): line is Shown => 'commit' in line);
  const step = stepOf(run, going);
  return {
    asked,
    run,
    shown,
    step,
    busy: run.sending || (going && stopping),
    open: (pull: string): void => {
      const turn = (asked?.turn ?? 0) + 1;
      // A try that goes shows for any pull request, with its Stop, and one that ended says how before it starts again.
      const stays = asked !== null && (going || (asked.pull === pull && (confirmed || asked.open)));
      setAsked({ pull: stays ? asked.pull : pull, open: true, turn });
      if (!stays) void begin(pull);
    },
    close: (): void => setAsked((last) => last && { ...last, open: false }),
    act: (): void => {
      if (step === 'again' && asked !== null) void begin(asked.pull);
      else if (step === 'stop') {
        setStopping(true);
        void run.stop().then((taken) => taken || setStopping(false));
      } else if (shown !== undefined) {
        setConfirmed(true);
        void run.reply(shown.commit, at).then((taken) => taken || setConfirmed(false));
      }
    },
  };
};

/** The pages, and beside them the pull request that is being tried, which goes on as the page changes. */
export const Trying = ({ client, children }: { client: Api; children: ReactNode }): ReactNode => {
  const { asked, open, close, ...tried } = useTry(client);
  const opener = useRef<Element | null>(null);
  return (
    <>
      <TryContext
        value={(pull) => {
          opener.current = document.activeElement;
          open(pull);
        }}
      >
        {children}
      </TryContext>
      {asked?.open === true && (
        <TryPane
          key={asked.turn}
          pull={asked.pull}
          {...tried}
          close={() => {
            // The page that opened it may be gone, and its button with it.
            if (opener.current?.isConnected === false) document.getElementById('main')?.focus({ preventScroll: true });
            close();
          }}
        />
      )}
    </>
  );
};
