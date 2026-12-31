import { AGENT_NAMES, INSTALL_PAGES, KnownAgent } from '@cedarloom/core';
import { Anchor, Button, Code, Stack, Text } from '@mantine/core';
import { type ReactNode, useEffect, useRef } from 'react';
import { SentAnswer } from './action.tsx';
import type { Api } from './api.ts';
import { CopyLine } from './copy-line.tsx';
import { useColumn } from './extension-actions.tsx';
import { RunLines, RunReply, useExtensionRun } from './extension-run.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { QuestionBox, QuestionPane } from './question.tsx';

type Agent = components['schemas']['Accounts']['agents'][number];
type SignIn = NonNullable<Agent['signIn']>;
type AgentName = (typeof KnownAgent.options)[number];

// The code a sign-in page shows, in a masked field that empties once it is sent.
const CODE = { type: 'string', minLength: 1, maxLength: 512, pattern: '^\\S+$', writeOnly: true };
const REFRESH = ['accounts'];

/** The page that says how to install an agent's program. */
export const InstallAgent = ({ agent }: { agent: AgentName }): ReactNode => (
  <Anchor size="sm" href={INSTALL_PAGES[agent]} target="_blank" rel="noreferrer">
    {text('ui.machine.get', { agent: AGENT_NAMES[agent] })}
  </Anchor>
);

/** Whether an agent is signed in to its own account, or why that is unread, and the command to run by hand where the app cannot. */
export const SignInState = ({
  agent,
  signIn: { state, why, command, app },
}: {
  agent: string;
  signIn: SignIn;
}): ReactNode => {
  const known = KnownAgent.safeParse(agent).data;
  return (
    <>
      <Text size="sm">
        {state === 'unread'
          ? text('ui.accounts.unknown', { why: why ?? '' })
          : text('ui.sign-in.state', { state: state.replace('-', '_') })}
      </Text>
      {state === 'not-installed' && known !== undefined && <InstallAgent agent={known} />}
      {!app && state !== 'not-installed' && (
        <Stack gap={4}>
          <Text size="sm" c="dimmed">
            {text('ui.sign-in.by-hand')}
          </Text>
          <CopyLine line={command} />
        </Stack>
      )}
    </>
  );
};

// The confirmation, which stays while the agent's command runs: its link, the field for a code while it asks, and Stop.
const SignInAsk = ({
  client,
  agent,
  command,
  onCancel,
  onBusy,
}: {
  client: Api;
  agent: AgentName;
  command: string;
  onCancel: () => void;
  onBusy: (busy: boolean) => void;
}): ReactNode => {
  const run = useExtensionRun({
    client,
    refresh: REFRESH,
    begin: () => client.POST('/api/accounts/{agent}/sign-in', { params: { path: { agent } }, body: { confirm: true } }),
  });
  const lines = useRef<HTMLDivElement>(null);
  const busy = run.sending || run.running;
  useEffect(() => onBusy(busy), [busy, onBusy]);
  const { shown, ...outcome } = run.outcome;
  return (
    <>
      <QuestionBox
        label={text('ui.sign-in.of', { agent })}
        prompt={text('ui.sign-in.ask', { agent })}
        sending={run.sending}
        locked={run.running}
        confirmLabel={text(run.running ? 'ui.extension.stop' : 'ui.sign-in.button')}
        onConfirm={() => void (run.running ? run.stop() : run.start(undefined))}
        onCancel={onCancel}
      >
        <Code fz="xs">{command}</Code>
        <RunLines action={text('ui.sign-in.button')} lines={run.lines} ref={lines} />
        <RunReply
          action={text('ui.sign-in.code')}
          lines={run.lines}
          asking={run.asking}
          schema={CODE}
          command={command}
          sending={run.sending}
          onSend={(value, ask) => void run.reply(value, ask).then((taken) => taken && lines.current?.focus())}
        />
      </QuestionBox>
      <SentAnswer {...outcome} {...(shown === undefined ? {} : { shown: text('ui.sign-in.done', { agent }) })} />
    </>
  );
};

/** The button that asks to sign in to an agent's own account, and its question in the side column. */
export const useSignIn = (
  client: Api,
  { agent, signIn }: Pick<Agent, 'agent' | 'signIn'>,
): { button: ReactNode; question: ReactNode } => {
  const { turn, ask, leave, onBusy } = useColumn();
  const known = KnownAgent.safeParse(agent).data;
  if (known === undefined || signIn?.app !== true || signIn.state === 'not-installed')
    return { button: null, question: null };
  return {
    button: (
      <Button variant="default" size="xs" aria-label={text('ui.sign-in.of', { agent })} onClick={() => void ask()}>
        {text('ui.sign-in.button')}
      </Button>
    ),
    question: turn !== null && (
      <QuestionPane key={turn} title={text('ui.sign-in.of', { agent })} onClose={leave}>
        <SignInAsk client={client} agent={known} command={signIn.command} onCancel={leave} onBusy={onBusy} />
      </QuestionPane>
    ),
  };
};
