import { answerId, type OwnerAnswer, TITLE_LENGTH } from '@cedarloom/core';
import { Button, Code, Group, Stack, Text } from '@mantine/core';
import { type ReactNode, useEffect, useState } from 'react';
import type { Api } from './api.ts';
import { QuestionBox } from './question.tsx';
import { WithFindings } from './findings.tsx';
import { useLinks } from './github-page.ts';
import { PageLink } from './page-link.tsx';
import { RefusedWhy } from './refused-why.tsx';
import { useLost } from './frame.tsx';
import { type HeldAnswer, refusedText, useHeldAnswers } from './held-answers.ts';
import { Listing } from './listing.tsx';
import { type Answered, dataOf, Failed, focusedInPlace, useAnswer, useFailureOf } from './load.tsx';
import { text } from './message.ts';
import type { components } from './openapi.d.ts';
import { gateTask, isCritical, type OpenGate, openGates } from './open-gates.ts';
import { useRequest } from './request.ts';
import { Section } from './section.tsx';
import { When } from './when.tsx';

export type Decision = Extract<OwnerAnswer, { kind: 'gate' }>['decision'];

const DECISIONS: readonly Decision[] = ['approve', 'reject'];

const keyOf = (gate: OpenGate): string => `${gateTask(gate)} ${gate.head}`;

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

const FACTS_GAP = 8;

// Scrolls `pane` to the facts, or as far as the buttons need, which stick within the question alone.
const scrollToFacts = (
  pane: Element,
  { facts, question, buttons }: Record<'facts' | 'question' | 'buttons', Element>,
): void => {
  const box = pane.getBoundingClientRect();
  const least = question.getBoundingClientRect().top + buttons.getBoundingClientRect().height - box.bottom;
  pane.scrollTop += Math.max(facts.getBoundingClientRect().top - box.top - FACTS_GAP, least);
};

// Where large text makes a card scroll, brings its facts to the top as it asks; a side column scrolls the card it holds.
const factsInSight = (head: HTMLElement | null): void => {
  const card = head?.closest('.inbox-card-parts');
  const facts = card?.querySelector('.inbox-facts');
  const [question, buttons] = [head?.parentElement, head?.nextElementSibling];
  if (card == null || facts == null || question == null || buttons == null) return;
  scrollToFacts(card.closest('.side-pane-body') ?? card, { facts, question, buttons });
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
    disabled={[useLost(), !useSettled()].includes(true)}
    inPlace
    confirmLabel={text('ui.gates.confirm')}
    onConfirm={send}
    onCancel={cancel}
  >
    <Code className="gate-head" ref={factsInSight}>
      {gate.head}
    </Code>
  </QuestionBox>
);

// In place of the buttons of a gate cedarloom takes no answer at: why, and the pull request, which the owner merges there.
const Unanswerable = ({ gate }: { gate: OpenGate }): ReactNode => {
  const page = useLinks().page(gate.repo, gate.pr, 'pullRequest');
  return (
    <Stack gap={4} align="flex-start">
      <Text size="sm" role="note">
        {text('ui.gates.refused')}
      </Text>
      {page !== null && (
        <Button component="a" href={page} target="_blank" rel="noreferrer" size="xs">
          {text('ui.gates.open')}
        </Button>
      )}
    </Stack>
  );
};

/**
 * Approve and Reject of a gate; approving a critical one asks first, in their place, and then goes out at once (`now`).
 * `sending` is the decision on its way, `decided` keeps both off once one was taken. A gate cedarloom would refuse any answer
 * at has neither, only the way to its pull request. Without a connection a critical one cannot be approved.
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
  const lost = useLost();
  if (typeof gate.refusal === 'string') return <Unanswerable gate={gate} />;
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
          disabled={sending !== null || decided || (lost && decision === 'approve' && isCritical(gate.risk))}
          onClick={() => press(decision)}
          ref={asking === 'back' && decision === 'approve' ? focusedInPlace : undefined}
        >
          {text('ui.gates.act', { decision })}
        </Button>
      ))}
    </Group>
  );
};

// The decision on `gate` the server or this browser holds, by the id it is taken back with, or sent, or why it did not count.
const decidedOf = (
  list: readonly HeldAnswer[],
  gate: OpenGate,
): { decided: Decision | null; refused: string | null; refusal?: HeldAnswer['refusal']; held?: string } => {
  const held = list.find(({ id }) => id === answerId({ kind: 'gate', ...gate }));
  if (held?.answer.kind !== 'gate') return { decided: null, refused: null };
  const refused = refusedText(held);
  return refused === null
    ? { decided: held.answer.decision, refused, ...(['held', 'kept'].includes(held.state) && { held: held.id }) }
    : { decided: null, refused, refusal: held.refusal };
};

// The buttons of one gate and what became of the last press: made, with its Undo while it can be taken back, or why cedarloom refused it.
const Actions = ({ client, gate }: { client: Api; gate: OpenGate }): ReactNode => {
  const { list, give, takeBack } = useHeldAnswers(client);
  const deciding = useRequest(({ decision, now }: { decision: Decision; now: boolean }) =>
    give([gateAnswer(gate, decision, gateTask(gate))], now),
  );
  const taking = useRequest((id: string) => takeBack([id]));
  const { decided, refused, refusal, held } = decidedOf(list, gate);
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
        <Text size="xs" c="var(--cl-danger-text)" role="alert" component="div" className="failed">
          <RefusedWhy refusal={failed === refused ? refusal : null} said={failed} />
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
const GateTable = ({ client, gates }: { client: Api; gates: readonly OpenGate[] }): ReactNode => {
  const links = useLinks();
  return (
    <Listing
      columns={['task', 'head', 'risk', 'opened', 'action']}
      empty={text('ui.empty')}
      rows={gates.map((gate): [string, ...ReactNode[]] => [
        keyOf(gate),
        <PageLink
          key="task"
          href={links.page(gate.repo, gate.pr, 'pullRequest')}
          target="_blank"
          rel="noreferrer"
          size="sm"
        >
          {gateTask(gate)}
        </PageLink>,
        <Code key="head" title={gate.head}>
          {gate.head.slice(0, 7)}
        </Code>,
        gate.risk === null ? text('ui.tasks.none') : text('ui.choices.risk', { risk: gate.risk }),
        <When key="opened" time={gate.openedAt} />,
        <Actions key="action" client={client} gate={gate} />,
      ])}
    />
  );
};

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
  const failure = useFailureOf()(answered);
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
