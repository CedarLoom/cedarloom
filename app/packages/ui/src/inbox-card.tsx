import { type QuestionLetter, shellLine } from '@cedarloom/core';
import { Code, Text, Title } from '@mantine/core';
import { type ReactNode, useState } from 'react';
import type { Api } from './api.ts';
import { ApprovalProof, isMerged, useGatePull } from './approval-proof.tsx';
import type { Attention } from './attention.tsx';
import { MarkButtons } from './attention-marks.tsx';
import { CopyLine } from './copy-line.tsx';
import { type Answers, type Sent, sentOf, type Shown, takes } from './inbox-answers.ts';
import type { Ask } from './inbox-asks.ts';
import { type Decision, GateButtons, type OpenGate, sendDecision, useSettled } from './inbox-gates.tsx';
import { None } from './listing.tsx';
import { Failed, focusedInPlace } from './load.tsx';
import { text } from './message.ts';
import { optionsOf, QuestionOptions, sendAnswer } from './owner-steps.tsx';
import { PullLink } from './pull-link.tsx';
import { RowAction } from './row-action.tsx';
import { attentionFix, ownerStepFix } from './row-actions.ts';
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
  const answer = sentOf(answers.sent, ask);
  if (answer?.state === 'done') {
    return answer.answer === 'approve' && ask.gate !== null ? (
      <ApprovedState client={client} gate={ask.gate} />
    ) : (
      text('ui.inbox.answer', { answer: answer.answer })
    );
  }
  if (answer !== undefined) return text('ui.inbox.answer', { answer: answer.state });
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
const StepBody = ({ client, ask: { row, step }, attention }: { client: Api; ask: Ask; attention: Attention }) => (
  <>
    {step !== null && 'command' in step && <CopyLine line={shellLine(step.command)} />}
    <div>
      <RowAction
        client={client}
        fix={step === null ? row && attentionFix(row.item, attention.reads) : ownerStepFix(step)}
      />
    </div>
  </>
);

/** What the card of an ask needs. */
export interface CardProps {
  client: Api;
  shown: Shown;
  answers: Answers;
  attention: Attention;
  /** How the card came: only one opened by a press on its row takes a press at once, any other after half a second. */
  by: 'list' | 'press' | 'answer';
  /** Called once an answer to the ask was taken. */
  answered: (ask: Ask) => void;
}

// The options of a step's question, each of which posts its letter as the owner's answer.
const Options = ({ client, shown, answers, answered }: CardProps): ReactNode => {
  const { step } = shown.ask;
  const question = step?.question;
  if (step === null || question === undefined || optionsOf(question).length === 0) return null;
  const press = async (letter: QuestionLetter): Promise<void> => {
    const request = (): Promise<string> => sendAnswer(client, { target: step.target, id: question.id, letter });
    if (await answers.send(shown.ask, 'answer', { request, reads: ['todo'] })) answered(shown.ask);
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

const Body = (props: CardProps): ReactNode => {
  const { client, shown, attention, by } = props;
  const { ask } = shown;
  return (
    <div className="inbox-card-body">
      <Text size="sm" c="dimmed" className="inbox-card-kind">
        {askLabel(ask)}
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
      {ask.gate !== null && <ApprovalProof client={client} gate={ask.gate} />}
      <Options {...props} />
      {ask.row !== null && <StepBody client={client} ask={ask} attention={attention} />}
    </div>
  );
};

// Approve and Reject of the ask's gate.
const Decide = ({ client, shown, answers, answered, gate }: CardProps & { gate: OpenGate }): ReactNode => {
  const { ask, gone } = shown;
  const sent = sentOf(answers.sent, ask);
  const decide = async (decision: Decision): Promise<void> => {
    const request = async (): Promise<string> => {
      await sendDecision(client, gate, decision);
      return '';
    };
    if (await answers.send(ask, decision, { request, reads: ['journal'] })) answered(ask);
  };
  return (
    <GateButtons
      gate={gate}
      sending={sent?.state === 'sending' && sent.answer !== 'answer' ? sent.answer : null}
      decided={sent?.state === 'done' || gone}
      decide={decide}
    />
  );
};

// What became of the answer: why it was refused, else its word and what cedarloom said.
const Outcome = ({ sent, state }: { sent: Sent | undefined; state: ReactNode }): ReactNode => {
  if (sent?.state === 'failed') return <Failed message={sent.said} focus />;
  return (
    <div>
      <Text size="sm" fw={600}>
        {state}
      </Text>
      {sent !== undefined && sent.said !== '' && <Code block>{sent.said}</Code>}
    </div>
  );
};

// The controls and what they answered, each a box of its own at the card's end, so none moves as another comes.
const Foot = (props: CardProps): ReactNode => {
  const { shown, answers, attention } = props;
  const { gate, row } = shown.ask;
  const sent = sentOf(answers.sent, shown.ask);
  const ended = sent?.state === 'done' || sent?.state === 'failed' || shown.gone;
  return (
    <>
      {ended && <Outcome sent={sent} state={<AskState {...props} />} />}
      {gate !== null && <Decide {...props} gate={gate} />}
      {row !== null && (
        <div className="inbox-actions">
          <MarkButtons marks={attention} item={row.item} />
        </div>
      )}
    </>
  );
};

/** One ask with its proof: title, reason and what it rests on in a part that scrolls, its controls in a foot that stays. */
export const AskCard = (props: CardProps): ReactNode => (
  // Switched off as one, so a press meant for the card before does nothing here.
  <fieldset
    className="inbox-card-parts"
    disabled={!useSettled(props.by === 'press')}
    aria-label={askLabel(props.shown.ask)}
  >
    <Body {...props} />
    <Foot {...props} />
  </fieldset>
);
