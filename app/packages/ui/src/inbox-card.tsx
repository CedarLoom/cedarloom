import { type QuestionLetter, shellLine } from '@cedarloom/core';
import { useLinks } from './github-page.ts';
import { Button, Code, Text, Title } from '@mantine/core';
import { type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { ApprovalProof, isMerged, useGatePull } from './approval-proof.tsx';
import type { Attention } from './attention.tsx';
import { MarkButtons } from './attention-marks.tsx';
import { CopyLine } from './copy-line.tsx';
import { useLost } from './frame.tsx';
import { type Answers, type Given, type Sent, type Shown, takes } from './inbox-answers.ts';
import type { Ask } from './inbox-asks.ts';
import { type Decision, GateButtons, useSettled } from './inbox-gates.tsx';
import { isCritical, type OpenGate } from './open-gates.ts';
import { None } from './listing.tsx';
import { Failed, focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { optionsOf, QuestionOptions } from './owner-steps.tsx';
import { PullLink } from './pull-link.tsx';
import { RefusedWhy } from './refused-why.tsx';
import { RowAction } from './row-action.tsx';
import { attentionFix, ownerStepFix } from './row-actions.ts';
import { useRequest } from './request.ts';
import { ItemLink } from './starts.tsx';
import { When } from './when.tsx';

/** What an ask is, in words; an approval of no known risk says so. */
export const askLabel = ({ kind, gate }: Ask): string =>
  text('ui.inbox.ask', { kind: gate !== null && gate.risk === null ? 'unrated' : kind });

// Approved until the pull request is merged, then Merged.
const ApprovedState = ({ client, gate }: { client: Api; gate: OpenGate }): ReactNode => {
  const [merged, setMerged] = useState(false);
  const { answered } = useGatePull(client, gate, !merged);
  if (!merged && isMerged(answered)) setMerged(true);
  return text('ui.inbox.answer', { answer: merged ? 'merged' : 'approve' });
};

// How long an ask has waited, where a read says, and its mark; the dash only where it has neither.
const Waited = ({ ask, attention }: { ask: Ask; attention: Attention }): ReactNode => {
  const mark = ask.row === null ? 'new' : attention.stateOf(ask.row.item);
  const marked = mark === 'new' ? null : text('ui.attention.marked', { state: mark });
  if (ask.since === null) return marked ?? <None />;
  return (
    <>
      <When time={ask.since} />
      {marked !== null && `, ${marked}`}
    </>
  );
};

/** Where an ask stands: what became of its answer, else how long it has waited, where a read says, and its mark. */
export const AskState = ({
  client,
  shown: { ask, gone },
  answers,
  attention,
}: {
  client: Api;
  shown: Shown;
  answers: Answers;
  attention: Attention;
}): ReactNode => {
  const answer = answers.sentOf(ask);
  if (answer !== undefined && answers.isDone(ask)) {
    if (answer.state !== 'done') return text('ui.inbox.answer', { answer: answer.answer });
    return answer.answer === 'approve' && ask.gate !== null ? (
      <ApprovedState client={client} gate={ask.gate} />
    ) : (
      text('ui.inbox.answer', { answer: answer.answer })
    );
  }
  if (answer !== undefined)
    return text('ui.inbox.answer', { answer: answer.state === 'failed' ? 'failed' : 'sending' });
  if (gone) return text('ui.inbox.answer', { answer: 'gone' });
  return <Waited ask={ask} attention={attention} />;
};

// Where the ask stands on GitHub and in the app.
const Links = ({ ask: { ref, gate } }: { ask: Ask }): ReactNode => (
  <Text size="sm" className="inbox-links">
    {ref === null ? text('ui.steps.machine') : <ItemLink item={ref} />}
    {gate !== null && (
      <PullLink repo={gate.repo} number={gate.pr} url="">
        {text('ui.inbox.pull')}
      </PullLink>
    )}
  </Text>
);

// What a step says and what does it: its command, and the control that runs it or opens its page.
const StepBody = ({ client, ask: { row, step }, attention }: { client: Api; ask: Ask; attention: Attention }) => {
  const links = useLinks();
  return (
    <>
      {step !== null && 'command' in step && <CopyLine line={shellLine(step.command)} />}
      <div>
        <RowAction
          client={client}
          fix={step === null ? row && attentionFix(row.item, attention.reads, links) : ownerStepFix(step, links)}
        />
      </div>
    </>
  );
};

/** What the card of an ask needs. */
export interface CardProps {
  client: Api;
  shown: Shown;
  answers: Answers;
  attention: Attention;
  /** How the card came: only one opened by a press on its row takes a press at once, any other after half a second. */
  by: 'list' | 'press' | 'answer';
  /** Called once an answer to the ask was given, with how. */
  answered: (ask: Ask, given: Given) => void;
}

/** `focusTitle` gives the card's title the focus of a pressed button, which switches off or goes. */
type PartProps = CardProps & { focusTitle: () => void };

// The options of a step's question, each of which posts its letter as the owner's answer.
const Options = ({ shown, answers, answered, focusTitle }: PartProps): ReactNode => {
  const { step } = shown.ask;
  const question = step?.question;
  if (step === null || question === undefined || optionsOf(question).length === 0) return null;
  const press = async (letter: QuestionLetter): Promise<void> => {
    focusTitle();
    const given = await answers.give([shown.ask], letter);
    if (given !== null) answered(shown.ask, given);
  };
  return (
    <QuestionOptions
      target={step.target}
      question={question}
      disabled={!takes(shown, answers)}
      press={(letter) => void press(letter)}
    />
  );
};

const Body = (props: PartProps): ReactNode => {
  const { client, shown, answers, attention, by } = props;
  const { ask } = shown;
  // In the line it has anyway, so nothing moves as the connection breaks.
  const waits = useLost() && ask.gate !== null && isCritical(ask.gate.risk);
  return (
    <div className="inbox-card-body">
      <Text size="sm" c="dimmed" className="inbox-card-kind">
        {waits ? text('ui.inbox.needs-connection', { ask: askLabel(ask) }) : askLabel(ask)}
      </Text>
      <Title
        order={2}
        size="h4"
        tabIndex={-1}
        className="inbox-card-title"
        ref={by === 'list' ? undefined : focusedInPlace}
      >
        {ask.title}
      </Title>
      <Links ask={ask} />
      {ask.reason !== null && <Text size="sm">{ask.reason}</Text>}
      {answers.isPassedOver(ask) && (
        <Text size="sm" fw={600}>
          {text('ui.inbox.look-again')}
        </Text>
      )}
      {ask.gate !== null && <ApprovalProof client={client} gate={ask.gate} />}
      <Options {...props} />
      {ask.row !== null && <StepBody client={client} ask={ask} attention={attention} />}
    </div>
  );
};

// Approve and Reject of the ask's gate.
const Decide = ({ shown, answers, answered, focusTitle, gate }: PartProps & { gate: OpenGate }): ReactNode => {
  const { ask, gone } = shown;
  const sent = answers.sentOf(ask);
  const decide = async (decision: Decision, now: boolean): Promise<void> => {
    focusTitle();
    const given = await answers.give([ask], decision, now);
    if (given !== null) answered(ask, given);
  };
  return (
    <GateButtons
      gate={gate}
      sending={sent?.state === 'giving' && sent.answer !== 'answer' ? sent.answer : null}
      decided={gone}
      decide={decide}
    />
  );
};

// What became of the answer: why it was refused, else its word and what cedarloom said.
const Outcome = ({ sent, state }: { sent: Sent | undefined; state: ReactNode }): ReactNode => {
  if (sent?.state === 'failed')
    return <Failed message={<RefusedWhy refusal={sent.refusal} said={sent.said} />} focus />;
  return (
    <div>
      <Text size="sm" fw={600}>
        {state}
      </Text>
      {sent !== undefined && sent.said !== '' && <Code block>{sent.said}</Code>}
    </div>
  );
};

// Undo of a given answer, in the place of what gave it; off once the answer left, so nothing moves then.
const TakeBack = ({
  sent,
  answers,
  focusTitle,
}: { sent: Sent } & Pick<PartProps, 'answers' | 'focusTitle'>): ReactNode => {
  const taking = useRequest((id: string) => answers.takeBack([id]));
  const { id, state } = sent;
  return (
    <div className="inbox-actions">
      <Button
        size="xs"
        variant="default"
        disabled={(state !== 'held' && state !== 'kept') || id === null}
        onClick={() => {
          focusTitle();
          if (id !== null) void taking.send(id);
        }}
      >
        {text('ui.settings.undo', { key: 'none' })}
      </Button>
      <Text size="sm" c="dimmed">
        {text('ui.inbox.leaves', { state })}
      </Text>
      {taking.error !== null && <Failed message={taking.error} focus={false} />}
    </div>
  );
};

// The controls and what they answered, each a box of its own at the card's end, so none moves as another comes.
const Foot = (props: PartProps): ReactNode => {
  const { shown, answers, attention, focusTitle } = props;
  const { gate, row } = shown.ask;
  const sent = answers.sentOf(shown.ask);
  const given = answers.isDone(shown.ask);
  return (
    <>
      {(given || sent?.state === 'failed' || shown.gone) && <Outcome sent={sent} state={<AskState {...props} />} />}
      {given && sent !== undefined && <TakeBack sent={sent} answers={answers} focusTitle={focusTitle} />}
      {!given && gate !== null && <Decide {...props} gate={gate} />}
      {row !== null && (
        <div className="inbox-actions">
          <MarkButtons marks={attention} item={row.item} />
        </div>
      )}
    </>
  );
};

/** One ask with its proof: title, reason and what it rests on in a part that scrolls, its controls in a foot that stays. */
export const AskCard = (props: CardProps): ReactNode => {
  const card = useRef<HTMLFieldSetElement>(null);
  const parts = {
    ...props,
    focusTitle: () => focusedInPlace(card.current?.querySelector<HTMLElement>('.inbox-card-title') ?? null),
  };
  return (
    // Switched off as one, so a press meant for the card before does nothing here.
    <fieldset
      ref={card}
      className="inbox-card-parts"
      disabled={!useSettled(props.by === 'press')}
      aria-label={askLabel(props.shown.ask)}
    >
      <Body {...parts} />
      <Foot {...parts} />
    </fieldset>
  );
};
