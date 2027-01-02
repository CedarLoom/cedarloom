import { type PlanAnswer, type QuestionLetter, shellLine } from '@cedarloom/core';
import { useLinks } from './github-page.ts';
import { Button, Code, Text, Textarea, Title } from '@mantine/core';
import { type ReactNode, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { ApprovalProof, isMerged, useGatePull } from './approval-proof.tsx';
import type { Attention } from './attention.tsx';
import { MarkButtons } from './attention-marks.tsx';
import { StatusBadge } from './badge.tsx';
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
      <PullLink repo={gate.repo} number={gate.pr}>
        {text('ui.inbox.pull')}
      </PullLink>
    )}
  </Text>
);

// What a step says and what does it: its command, and the control that runs it or opens its page.
const StepBody = ({ client, ask: { row, step }, attention }: { client: Api; ask: Ask; attention: Attention }) => {
  const links = useLinks();
  // A gate has none, and a plan with its text is answered by its own buttons.
  if (row === null || step?.textHash !== undefined) return null;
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

// A plan's risk and how long it has waited, which its sheet on a phone shows nowhere else.
const PlanFacts = ({ ask: { step, since } }: { ask: Ask }): ReactNode => (
  <Text size="sm" c="dimmed" component="div" className="inbox-links">
    {step?.risk !== undefined && (
      <StatusBadge kind="risk" status={step.risk}>
        {text('ui.choices.risk', { risk: step.risk })}
      </StatusBadge>
    )}
    {since !== null && <When time={since} />}
  </Text>
);

// The whole text of the ticket, said to be new where it changed since this card showed it or since an answer.
const PlanText = ({ ask, answers }: { ask: Ask; answers: Answers }): ReactNode => {
  const hash = ask.step?.textHash;
  const [first, setFirst] = useState(hash);
  if (first === undefined && hash !== undefined) setFirst(hash);
  return (
    <>
      {((first !== undefined && hash !== first) || answers.isPassedOver(ask)) && (
        <Text size="sm" fw={600} role="status">
          {text('ui.inbox.text-changed')}
        </Text>
      )}
      <Text size="sm" component="div" className="inbox-plan-text">
        {ask.step?.text}
      </Text>
    </>
  );
};

const LookAgain = ({ ask, answers }: { ask: Ask; answers: Answers }): ReactNode =>
  answers.isPassedOver(ask) && (
    <Text size="sm" fw={600}>
      {text('ui.inbox.look-again')}
    </Text>
  );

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
      {ask.kind === 'plan' && <PlanFacts ask={ask} />}
      {ask.reason !== null && <Text size="sm">{ask.reason}</Text>}
      {ask.kind === 'plan' ? <PlanText ask={ask} answers={answers} /> : <LookAgain ask={ask} answers={answers} />}
      {ask.gate !== null && <ApprovalProof client={client} gate={ask.gate} />}
      <Options {...props} />
      <StepBody client={client} ask={ask} attention={attention} />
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
      sending={sent?.state === 'giving' && (sent.answer === 'approve' || sent.answer === 'reject') ? sent.answer : null}
      decided={gone}
      decide={decide}
    />
  );
};

// The field for the words of a change, which has its place from the start.
const PlanChange = ({
  words,
  setWords,
  off,
  send,
}: {
  words: string | null;
  setWords: (words: string) => void;
  off: boolean;
  send: (words: string) => void;
}): ReactNode => {
  const said = words?.trim() ?? '';
  return (
    <form
      className="inbox-plan-change"
      data-none={words === null || undefined}
      onSubmit={(event) => {
        event.preventDefault();
        if (!off && said !== '') send(said);
      }}
    >
      <Textarea
        key={String(words !== null)}
        ref={words === null ? undefined : focusedInPlace}
        aria-label={text('ui.inbox.plan-words')}
        placeholder={text('ui.inbox.plan-words')}
        rows={2}
        maxLength={10_000}
        value={words ?? ''}
        onChange={({ currentTarget }) => setWords(currentTarget.value)}
      />
      <Button type="submit" size="xs" disabled={off || said === ''}>
        {text('ui.inbox.plan-send')}
      </Button>
    </form>
  );
};

type PlanProps = PartProps & { words: string | null; setWords: (words: string | null) => void; fresh: boolean };

// Build, Change and Not now of a plan. A new text takes no press for half a second, so none accepts what was not read.
const PlanButtons = ({ shown, answers, answered, focusTitle, words, setWords, fresh }: PlanProps): ReactNode => {
  const { ask } = shown;
  const settled = useSettled(!fresh);
  const off = !settled || !takes(shown, answers);
  const press = async (choice: PlanAnswer['choice'], said?: string): Promise<void> => {
    focusTitle();
    const given = await answers.give([ask], said === undefined ? { choice } : { choice, words: said });
    if (given !== null) answered(ask, given);
  };
  return (
    <div className="inbox-plan-answer">
      <div className="inbox-actions">
        <Button size="xs" disabled={off} onClick={() => void press('build')}>
          {text('ui.inbox.plan-act', { choice: 'build' })}
        </Button>
        <Button
          size="xs"
          variant="default"
          disabled={off}
          aria-expanded={words !== null}
          onClick={() => setWords(words ?? '')}
        >
          {text('ui.inbox.plan-act', { choice: 'change' })}
        </Button>
        <Button size="xs" variant="default" disabled={off} onClick={() => void press('hold')}>
          {text('ui.inbox.plan-act', { choice: 'hold' })}
        </Button>
      </div>
      <PlanChange words={words} setWords={setWords} off={off} send={(said) => void press('change', said)} />
    </div>
  );
};

// A plan's buttons while it takes an answer. The words stay here, so they outlast a new text.
const PlanDecide = (props: PartProps): ReactNode => {
  const { shown, answers } = props;
  const [words, setWords] = useState<string | null>(null);
  const hash = shown.ask.step?.textHash;
  const [first] = useState(hash);
  if (hash === undefined || shown.gone || answers.isDone(shown.ask)) return null;
  return <PlanButtons key={hash} {...props} words={words} setWords={setWords} fresh={hash !== first} />;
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
      <PlanDecide {...props} />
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
