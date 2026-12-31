import { type AppRestart, ConfigMigration, issueUrl, Refusal } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Loader, Stack, Text } from '@mantine/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useMatches } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { useOptionalClient, useReadOnly } from './client-context.ts';
import { CopyLine } from './copy-line.tsx';
import { detectOs } from './github-page.ts';
import { text } from './message.ts';
import { RewriteChanges } from './rewrite-changes.tsx';

const refusalActionKind = (refusal: Refusal): 'update' | 'report' | 'login' | null => {
  if (refusal.code === 'cli.mismatch') return 'update';
  if (refusal.code === 'command.shape') return 'report';
  if (refusal.code === 'login.missing') return 'login';
  return null;
};

const Rewrite = ConfigMigration.pick({ changes: true, backups: true });
type Rewrite = Pick<ConfigMigration, 'changes' | 'backups'>;

/** What an update came to: its output, the restart that follows it, or why it failed, with the rewrite it waits for a yes to. */
export type Updated =
  { output: string } | { failed: string; rewrite?: Rewrite } | { output: string; restart: AppRestart };

type UpdateState = 'idle' | 'running' | Updated;

// How often and how long the page asks whether the restarted app answers, before it gives the step to start it by hand.
const RECONNECT_MS = 1000;
const RECONNECT_TRIES = 90;

/** Whether the app on the port shows `proof`, which only the app the restart started holds; a closed port answers nothing. */
const shows = async (client: Api, proof: string): Promise<boolean> => {
  try {
    return (await client.GET('/api/session/proof')).data?.proof === proof;
  } catch {
    return false;
  }
};

// Waits for the restarted app, then signs the page in there with the token it was handed: main.tsx reloads the page for a
// `#t=` fragment and exchanges it. False when the app never answered.
const reconnected = async (
  client: Api,
  restart: Extract<AppRestart, { kind: 'restarting' }>,
  tries = RECONNECT_TRIES,
): Promise<boolean> => {
  if (tries === 0) return false;
  await new Promise((done) => setTimeout(done, RECONNECT_MS));
  if (!(await shows(client, restart.proof))) return reconnected(client, restart, tries - 1);
  window.location.hash = `t=${restart.token}`;
  return true;
};

/** What follows the update when it left the app at another version: the restart under way, or the step to restart by hand. */
export const restartText = (restart: AppRestart): string =>
  restart.kind === 'restarting'
    ? text('ui.cli.restarting', { version: restart.version })
    : text('ui.cli.restart-manual', { version: restart.version, from: restart.from, step: restart.step });

const RestartNote = ({ restart }: { restart: AppRestart }): ReactNode =>
  restart.kind === 'restarting' ? (
    <Group gap="xs" wrap="nowrap">
      <Loader size="xs" />
      <Text size="sm" role="status">
        {restartText(restart)}
      </Text>
    </Group>
  ) : (
    <Text size="sm">{restartText(restart)}</Text>
  );

const refusedUpdate = (error: unknown): Updated => {
  const parsed = Refusal.safeParse(error);
  if (!parsed.success) return { failed: text('ui.unreachable') };
  const { code, params } = parsed.data;
  const failed = text(code, params);
  return code === 'config.rewrite' ? { failed, rewrite: Rewrite.parse(params) } : { failed };
};

/**
 * Runs `cedarloom update` through the app server, the only route that runs it, and gives `shown` its answer at once. When the
 * app stays, it then refreshes the views; when the update left the app at another version, the answer holds the restart,
 * and for one under way it waits for the restarted app and signs the page in there, which reloads it. `rewrite` says yes to
 * the rewrite of the config that a refused update named.
 */
export const updateCli = async (
  client: Api,
  queries: QueryClient,
  shown: (updated: Updated) => void,
  rewrite = false,
): Promise<Updated> => {
  try {
    const answer = await client.POST(rewrite ? '/api/cli/update/rewrite' : '/api/cli/update');
    if (!answer.response.ok || answer.data === undefined) {
      return refusedUpdate(answer.error);
    }
    const { output, restart } = answer.data;
    if (restart === null) {
      shown({ output });
      await queries.invalidateQueries();
      return { output };
    }
    shown({ output, restart });
    if (restart.kind === 'restarting' && !(await reconnected(client, restart))) {
      return { failed: text('ui.cli.restart-failed', { step: restart.step }) };
    }
    return { output, restart };
  } catch {
    return { failed: text('ui.unreachable') };
  }
};

/** The update's output, then the restart that follows it, or why it failed. */
const UpdateResult = ({ state }: { state: Exclude<UpdateState, string> }): ReactNode => (
  <>
    {'output' in state && state.output.trim() !== '' && (
      <Code block style={{ whiteSpace: 'pre-wrap' }}>
        {state.output}
      </Code>
    )}
    {'restart' in state && <RestartNote restart={state.restart} />}
    {'failed' in state && (
      <Text size="sm" c="var(--cl-danger-text)">
        {state.failed}
      </Text>
    )}
  </>
);

/** Button that runs the update with `updateCli` and shows its output, the restart that follows it, or its refusal. */
export const CliUpdateButton = ({ client }: { client: Api }): ReactNode => {
  const queries = useQueryClient();
  const readOnly = useReadOnly();
  const [state, setState] = useState<UpdateState>('idle');
  const run = async (rewrite = false): Promise<void> => {
    setState('running');
    setState(await updateCli(client, queries, setState, rewrite));
  };
  const rewrite = typeof state === 'object' && 'rewrite' in state ? state.rewrite : undefined;
  return (
    <Stack gap="xs" align="flex-start">
      <Button
        size="xs"
        variant="default"
        loading={state === 'running'}
        disabled={typeof state === 'object' && 'restart' in state}
        onClick={() => void run()}
      >
        {text('ui.cli.update')}
      </Button>
      {typeof state === 'object' && <UpdateResult state={state} />}
      {rewrite !== undefined && (
        <>
          <RewriteChanges {...rewrite} />
          {!readOnly && (
            <Group gap="xs">
              <Button size="xs" onClick={() => void run(true)}>
                {text('ui.migrate.update')}
              </Button>
              <Button size="xs" variant="default" onClick={() => setState('idle')}>
                {text('ui.migrate.no')}
              </Button>
            </Group>
          )}
        </>
      )}
    </Stack>
  );
};

/** A link to a new GitHub issue that names the document the app could not read. */
export const ReportLink = ({ params }: { params: Refusal['params'] }): ReactNode => {
  // The route's pattern, as its address may name a repository.
  const page = useMatches({ select: (matches) => matches.at(-1)?.routeId ?? '/' });
  return (
    <Anchor
      href={issueUrl(
        { app: String(params['app']), cli: String(params['version'] ?? 'unknown'), os: detectOs() },
        { params, page },
      )}
      target="_blank"
      rel="noreferrer"
    >
      {text('ui.cli.report')}
    </Anchor>
  );
};

/** The action for a refusal: an update button for a version mismatch, an issue report link for a shape the app cannot read, the
 *  command that logs in for a missing login. */
export const RefusalAction = ({ refusal }: { refusal: Refusal }): ReactNode => {
  const client = useOptionalClient();
  const kind = refusalActionKind(refusal);
  if (kind === 'update') return client === null ? null : <CliUpdateButton client={client} />;
  if (kind === 'login') return <CopyLine line={String(refusal.params['command'])} />;
  return kind === 'report' ? <ReportLink params={refusal.params} /> : null;
};
