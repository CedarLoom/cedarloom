import { answerId, type OwnerAnswer, TITLE_LENGTH } from '@cedarloom/core';
import { Anchor, Button, Code, Group, Stack, Text } from '@mantine/core';
import { type ReactNode, useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { QuestionBox } from './question.tsx';
import { WithFindings } from './findings.tsx';
import { pageOf } from './github-page.ts';
import { type HeldAnswer, useHeldAnswers } from './held-answers.ts';
import { Listing } from './listing.tsx';
import { type Answered, dataOf, Failed, failureOf, focusedInPlace, refusalText, useAnswer } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { useRequest } from './request.ts';
import { Section } from './section.tsx';
import { When } from './when.tsx';

type Run = components['schemas']['RunList']['runs'][number];
export type Decision = Extract<OwnerAnswer, { kind: 'gate' }>['decision'];

/** The open owner gate of a pull request at the head it holds. */
export interface OpenGate {
  repo: string;
  pr: number;
  risk: Run['risk'];
  template?: Run['template'];
  head: string;
  openedAt: string;
}

const DECISIONS: readonly Decision[] = ['approve', 'reject'];

const keyOf = (gate: OpenGate): string => `${gateTask(gate)} ${gate.head}`;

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

/** Whether a gate of `risk` stands first and asks a second time: a critical one, and one of no known risk, which may be critical. */
export const isCritical = (risk: Run['risk']): boolean => risk === null || risk === 'critical';

/** The key of the pull request a gate holds, as owner/repo#n. */
export const gateTask = ({ repo, pr }: Pick<OpenGate, 'repo' | 'pr'>): string => `${repo}#${String(pr)}`;

/** The decision on `gate` at the head it holds, under the title the owner saw. */
export const gateAnswer = ({ repo, pr, head }: OpenGate, decision: Decision, title: string): OwnerAnswer => ({
  kind: 'gate',
  repo,
  pr,
  head,
  decision,
  title: title.slice(0, TITLE_LENGTH),
});

const SETTLE_MS = 500;

/** False for the first half second, so a second press meant for what stood here before does nothing; true at once with `now`. */
export const useSettled = (now = false): boolean => {
  const [settled, setSettled] = useState(now);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  return settled;
};

// The question before a critical merge: the pull request and the full commit.
const MergeQuestion = ({
  gate,
  sending,
  send,
  cancel,
}: {
  gate: OpenGate;
  sending: boolean;
  send: () => void;
  cancel: () => void;
}): ReactNode => (
  <QuestionBox
    label={text('ui.gates.confirm-title')}
    prompt={text('ui.gates.ask', { task: gateTask(gate) })}
    sending={sending}
    disabled={!useSettled()}
    inPlace
    confirmLabel={text('ui.gates.confirm')}
    onConfirm={send}
    onCancel={cancel}
  >
    <Code className="gate-head">{gate.head}</Code>
  </QuestionBox>
);

/**
 * Approve and Reject of a gate; approving a critical one asks first, in their place, and then goes out at once (`now`).
 * `sending` is the decision on its way, `decided` keeps both off once one was taken.
 */
export const GateButtons = ({
  gate,
  sending,
  decided,
  decide,
}: {
  gate: OpenGate;
  sending: Decision | null;
  decided: boolean;
  decide: (decision: Decision, now: boolean) => Promise<unknown>;
}): ReactNode => {
  // `back` once the question closed, so Approve takes the focus the question had.
  const [asking, setAsking] = useState<'no' | 'yes' | 'back'>('no');
  if (asking === 'yes' && !decided) {
    return (
      <MergeQuestion
        gate={gate}
        sending={sending !== null}
        send={() => void decide('approve', true).finally(() => setAsking('no'))}
        cancel={() => setAsking('back')}
      />
    );
  }
  const press = (decision: Decision): void => {
    if (decision === 'approve' && isCritical(gate.risk)) setAsking('yes');
    else void decide(decision, false);
  };
  return (
    <Group gap="xs">
      {DECISIONS.map((decision) => (
        <Button
          key={decision}
          size="xs"
          variant={decision === 'approve' ? 'filled' : 'default'}
          loading={sending === decision}
          disabled={sending !== null || decided}
          onClick={() => press(decision)}
          ref={asking === 'back' && decision === 'approve' ? focusedInPlace : undefined}
        >
          {text('ui.gates.act', { decision })}
        </Button>
      ))}
    </Group>
  );
};

// The decision on `gate` the server holds, by the id it is taken back with, or sent, or why cedarloom refused it.
const decidedOf = (
  list: readonly HeldAnswer[],
  gate: OpenGate,
): { decided: Decision | null; refused: string | null; held?: string } => {
  const held = list.find(({ id }) => id === answerId({ kind: 'gate', ...gate }));
  if (held?.answer.kind !== 'gate') return { decided: null, refused: null };
  return held.refusal === null
    ? { decided: held.answer.decision, refused: null, ...(held.state === 'held' && { held: held.id }) }
    : { decided: null, refused: refusalText(held.refusal) };
};

// The buttons of one gate and what became of the last press: made, with its Undo while it can be taken back, or why cedarloom refused it.
const Actions = ({ client, gate }: { client: Api; gate: OpenGate }): ReactNode => {
  const { list, give, takeBack } = useHeldAnswers(client);
  const deciding = useRequest(({ decision, now }: { decision: Decision; now: boolean }) =>
    give([gateAnswer(gate, decision, gateTask(gate))], now),
  );
  const taking = useRequest((id: string) => takeBack([id]));
  const { decided, refused, held } = decidedOf(list, gate);
  const failed = deciding.error ?? taking.error ?? refused;
  return (
    <Stack gap={4}>
      <GateButtons
        gate={gate}
        sending={deciding.sending ? (deciding.variables?.decision ?? null) : null}
        decided={decided !== null}
        decide={(decision, now) => deciding.send({ decision, now })}
      />
      {failed !== null && (
        <Text size="xs" c="var(--cl-danger-text)" role="alert">
          {failed}
        </Text>
      )}
      {decided !== null && (
        <Group gap="xs">
          <Text size="xs">{text('ui.gates.decided', { decision: decided })}</Text>
          <Button
            size="compact-xs"
            variant="default"
            disabled={held === undefined}
            onClick={() => held !== undefined && void taking.send(held)}
          >
            {text('ui.settings.undo', { key: 'none' })}
          </Button>
        </Group>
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
        {gateTask(gate)}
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

/** The run journal's open owner gates, the oldest first, with the answer they come from and what it could not read. */
export const useInboxJournal = (client: Api) => {
  const { answered, again } = useAnswer(['journal'], () => client.GET('/api/journal'), REFRESH_MS);
  const data = dataOf(answered);
  return {
    answered,
    again,
    gates: openGates(data?.runs ?? []),
    findings: data?.findings ?? [],
  };
};

/**
 * The open owner gates of the watcher's run journal kept by `keep`, each held until the owner approves or rejects the
 * pull request at the head the row shows; approving a critical gate asks first. A failed read says why, and findings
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
