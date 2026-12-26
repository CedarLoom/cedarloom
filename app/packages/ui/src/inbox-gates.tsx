import { Anchor, Button, Code, Group, Modal, Stack, Text } from '@mantine/core';
import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { WithFindings } from './findings.tsx';
import { pageOf } from './github-page.ts';
import { Listing } from './listing.tsx';
import { type Answered, dataOf, Failed, failureOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { accepted, useRequest } from './request.ts';
import { Section } from './section.tsx';
import { When } from './when.tsx';

type Run = components['schemas']['RunList']['runs'][number];
type Decision = components['schemas']['GateDecisionInput']['decision'];

/** The open owner gate of a pull request at the head it holds. */
interface OpenGate {
  repo: string;
  pr: number;
  risk: Run['risk'];
  template?: Run['template'];
  head: string;
  openedAt: string;
}

const DECISIONS: readonly Decision[] = ['approve', 'reject'];

const keyOf = ({ repo, pr, head }: OpenGate): string => `${repo}#${String(pr)} ${head}`;

const at = (time: string): number => Date.parse(time);

// The newest open owner gate of each pull request on the head of its newest owner gate, the oldest first: a gate on an
// older head, or of an older build of the pull request, stays open in the journal, but cedarloom resolves only gates of
// its head, and a run that ended takes no decision.
const openGates = (runs: readonly Run[]): OpenGate[] => {
  const all = runs.flatMap(({ repo, pr, risk, template, status, gates }) =>
    repo === null || pr === null || (status !== undefined && status !== 'open')
      ? []
      : Object.values(gates)
          .filter(({ kind }) => kind === 'owner')
          .map(({ status: state, headSha, openedAt }) => ({
            repo,
            pr,
            risk,
            template,
            head: headSha,
            openedAt,
            open: state === 'open',
          })),
  );
  const taskOf = ({ repo, pr }: OpenGate): string => `${repo.toLowerCase()}#${String(pr)}`;
  const newest = new Map<string, OpenGate & { open: boolean }>();
  for (const gate of all) {
    const seen = newest.get(taskOf(gate));
    if (seen === undefined || at(gate.openedAt) > at(seen.openedAt)) newest.set(taskOf(gate), gate);
  }
  const shown = new Map<string, OpenGate>();
  for (const { open, ...gate } of all) {
    const seen = shown.get(taskOf(gate));
    if (
      open &&
      gate.head === newest.get(taskOf(gate))?.head &&
      (seen === undefined || at(gate.openedAt) > at(seen.openedAt))
    )
      shown.set(taskOf(gate), gate);
  }
  return [...shown.values()].toSorted((a, b) => at(a.openedAt) - at(b.openedAt));
};

// Whether a decision on a gate of `risk` asks first: a critical gate does, and one of no known risk.
const asksFirst = (risk: Run['risk']): boolean => risk === null || risk === 'critical';

/** The question a decision asks first: the pull request and the full head it approves or rejects. */
const GateQuestion = ({ gate, decision }: { gate: OpenGate; decision: Decision }): ReactNode => (
  <Stack gap="xs">
    <Text size="sm">{text('ui.gates.ask', { decision, task: `${gate.repo}#${String(gate.pr)}` })}</Text>
    <Code block>{gate.head}</Code>
  </Stack>
);

// The dialog of a decision that asks first: the pull request and head, then the decision or Cancel.
const Confirm = ({
  gate,
  decision,
  send,
  cancel,
}: {
  gate: OpenGate;
  decision: Decision;
  send: () => void;
  cancel: () => void;
}): ReactNode => (
  <Modal
    opened
    onClose={cancel}
    title={text('ui.gates.confirm-title', { decision })}
    closeButtonProps={{ 'aria-label': text('ui.proposals.close-dialog') }}
  >
    <Stack gap="md">
      <GateQuestion gate={gate} decision={decision} />
      <Group gap="xs" justify="flex-end">
        <Button size="xs" color={decision === 'reject' ? 'red' : undefined} onClick={send}>
          {text('ui.gates.act', { decision })}
        </Button>
        <Button size="xs" variant="default" onClick={cancel}>
          {text('ui.feature.cancel')}
        </Button>
      </Group>
    </Stack>
  </Modal>
);

// Approve and Reject of one gate, the dialog of a press that asks first, and what became of the last press: made, or
// why cedarloom refused it. An answer reads the journal again.
const Actions = ({ client, gate }: { client: Api; gate: OpenGate }): ReactNode => {
  const [asking, setAsking] = useState<Decision | null>(null);
  const queries = useQueryClient();
  const deciding = useRequest(async (decision: Decision) => {
    const { repo, pr, head } = gate;
    accepted(await client.POST('/api/gate', { body: { repo, pr, head, decision } }));
    return decision;
  });
  const send = async (decision: Decision): Promise<void> => {
    setAsking(null);
    if (await deciding.send(decision)) await queries.invalidateQueries({ queryKey: ['journal'] });
  };
  const press = (decision: Decision): void => {
    if (!asksFirst(gate.risk)) {
      void send(decision);
      return;
    }
    deciding.reset();
    setAsking(decision);
  };
  const sending = deciding.sending ? deciding.variables : null;
  return (
    <Stack gap={4}>
      <Group gap="xs" wrap="nowrap">
        {DECISIONS.map((decision) => (
          <Button
            key={decision}
            size="xs"
            variant={decision === 'approve' ? 'filled' : 'default'}
            loading={sending === decision}
            disabled={deciding.sending || deciding.data !== undefined}
            onClick={() => press(decision)}
          >
            {text('ui.gates.act', { decision })}
          </Button>
        ))}
      </Group>
      {deciding.error !== null && (
        <Text size="xs" c="var(--cl-danger-text)" role="alert">
          {deciding.error}
        </Text>
      )}
      {deciding.data !== undefined && <Text size="xs">{text('ui.gates.decided', { decision: deciding.data })}</Text>}
      {asking !== null && (
        <Confirm gate={gate} decision={asking} send={() => void send(asking)} cancel={() => setAsking(null)} />
      )}
    </Stack>
  );
};

/** The open gates, each with its pull request, head, risk, age, and Approve and Reject. */
const GateTable = ({ client, gates }: { client: Api; gates: readonly OpenGate[] }): ReactNode => (
  <Listing
    columns={['task', 'head', 'risk', 'opened', 'action']}
    empty={text('ui.empty')}
    rows={gates.map((gate): [string, ...ReactNode[]] => [
      keyOf(gate),
      <Anchor key="task" href={pageOf(gate.repo, gate.pr)} target="_blank" rel="noreferrer" size="sm">
        {`${gate.repo}#${String(gate.pr)}`}
      </Anchor>,
      <Code key="head" title={gate.head}>
        {gate.head.slice(0, 7)}
      </Code>,
      gate.risk === null ? text('ui.tasks.none') : text('ui.choices.risk', { risk: gate.risk }),
      <When key="opened" time={gate.openedAt} />,
      <Actions key="action" client={client} gate={gate} />,
    ])}
  />
);

const REFRESH_MS = 60_000;

/**
 * The run journal, read while `shows`: where the Inbox shows its gates, its rows are `held` until the journal arrives,
 * so the gates never push them down; `repos` names each open owner gate's repository, `open` counts them, and `gated`
 * is true while a kept gate is open, the read failed, or it returned findings.
 */
export const useInboxJournal = (client: Api, shows: boolean) => {
  const answered = useAnswer(['journal'], shows ? () => client.GET('/api/journal') : null, REFRESH_MS).answered;
  const data = shows ? dataOf(answered) : null;
  const gates = openGates(data?.runs ?? []);
  const failure = shows ? failureOf(answered) : null;
  const findings = data?.findings ?? [];
  return {
    answered,
    held: shows && answered === null,
    repos: gates.map(({ repo }) => repo),
    open: gates.length,
    gated: (keep: (repo: string | null) => boolean): boolean =>
      failure !== null || findings.length > 0 || gates.some(({ repo }) => keep(repo)),
  };
};

/**
 * The open owner gates of the watcher's run journal kept by `keep`, each held until the owner approves or rejects the
 * pull request at the head the row shows; a critical gate asks first in a dialog. A failed read says why, and findings
 * from a partial read show below.
 */
export const InboxGates = ({
  client,
  answered,
  keep,
  templateId,
}: {
  client: Api;
  answered: Answered<components['schemas']['RunList']>;
  keep: (repo: string | null) => boolean;
  templateId?: string;
}): ReactNode => {
  const failure = failureOf(answered);
  const data = dataOf(answered);
  const [seen, setSeen] = useState(data);
  if (data !== null && data !== seen) setSeen(data);
  const findings = seen?.findings ?? [];
  const gates = openGates(seen?.runs ?? []).filter(
    ({ repo, template }) => keep(repo) && (templateId === undefined || template === templateId),
  );
  return (
    <Section title={text('ui.gates.title')}>
      {failure !== null && <Failed message={failure} focus={false} />}
      {/* Hidden, not removed: a row keeps the decision it sent while a later read fails. */}
      <div hidden={failure !== null}>
        <WithFindings findings={findings}>
          {gates.length > 0 && <GateTable client={client} gates={gates} />}
        </WithFindings>
      </div>
    </Section>
  );
};
