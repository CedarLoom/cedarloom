import './review-steps.css';
import type { ChoiceRisk, JsonValue, SettingField, SettingScope } from '@cedarloom/core';
import { NativeSelect, Text, Title } from '@mantine/core';
import { type ReactNode, useId } from 'react';
import { SteadyLine } from './action-lines.tsx';
import type { Api } from './api.ts';
import { type AskedChange, AskedChangeQuestion, ChangeNote, type Said, useAskedChange } from './asked-change.tsx';
import { BackLink } from './back-link.tsx';
import { FoldSection } from './fold-section.tsx';
import { text } from './message.ts';
import { Overridden } from './overridden.tsx';
import {
  BELOW_KEY,
  type Cells,
  cellsFor,
  cellsOf,
  cellWrites,
  type From,
  type Gate,
  gateKey,
  heldOf,
  type Idle,
  idleOf,
  isRounds,
  looserCells,
  ownCells,
  type ReviewStep,
  roundsOf,
  type Start,
  startKey,
  startOf,
  STARTS,
  stepOf,
  stepPath,
  valuesWith,
} from './review-cells.ts';
import { aboutStep, fromStops, stepKey, stepName, valueOfStep } from './review-text.ts';
import { inOrder } from './setting-change.tsx';
import { JumpContext } from './setting-jump.ts';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { namedBy, SettingName } from './setting-name.tsx';
import { OriginText } from './setting-origin.tsx';
import { AskedValues } from './setting-question.tsx';
import { isLooser } from './setting-rank.ts';
import { valueAt } from './setting-rows.ts';
import { Share, useStanding } from './share-row.tsx';
import { type Stop, StopButtons, StopSlider } from './stop-slider.tsx';

/** Where the gates are set: the config a change is written to and read again before, and its write, which gives the refusal or null. */
export interface GatePlace {
  scope: Exclude<SettingScope, 'host'>;
  clone?: string | undefined;
  owner?: string;
  save: (write: { path: string[]; value: JsonValue }) => Promise<string | null>;
  /** What applies of a gate of a project without the user's own value and without cedarloom.json. */
  withoutFile?: (gate: Gate) => JsonValue | undefined;
}

interface StepsProps {
  client: Api;
  place: GatePlace;
  /** Every gate of the place, and the keys of those to show, as a search leaves them. */
  gates: readonly Gate[];
  shown: ReadonlySet<string>;
  /** The key the address names, whose row comes into view. */
  current?: string | undefined;
  /** The risks whose tickets can run a flow with a review, and the one from which on the second agent is set to review. */
  reviewed: readonly ChoiceRisk[];
  from: ChoiceRisk | null;
}

const keyOf = ({ path }: Gate): string => path.join('.');
const isOfStep =
  (step: ReviewStep) =>
  (gate: Gate): boolean =>
    stepOf(keyOf(gate)) === step;

// The words of a change of a step.
const wordsOf =
  (step: ReviewStep, gates: readonly Gate[], floor: ChoiceRisk | undefined) =>
  ({ value, undo, isAsked }: Said): string =>
    text('ui.settings.steps.said', {
      said: isAsked ? 'asked' : 'saved',
      undo: String(undo),
      name: stepName(step),
      value: valueOfStep(step, valuesWith(gates, cellsOf(step, value)), floor),
    });

// The gates of a step as one setting that is asked about, whose value is what the place holds of them.
const useStepChange = (
  { client, place }: Pick<StepsProps, 'client' | 'place'>,
  step: ReviewStep,
  gates: readonly Gate[],
): AskedChange => {
  const field: SettingField = {
    path: stepPath(step),
    scope: place.scope,
    node: {},
    value: heldOf(step, ownCells(gates)),
    hidden: false,
    effects: gates[0]?.field?.effects ?? [],
    resolved: undefined,
  };
  return useAskedChange(client, field, {
    clone: place.clone,
    rate: (from, to) => looserCells(gates, cellsOf(step, from), cellsOf(step, to)),
    // By its cells, so a comment beside them is no change.
    heldIn: (values) => heldOf(step, cellsOf(step, valueAt(values[place.scope], stepPath(step)))),
    write: (over, value) => inOrder(cellWrites(gates, cellsOf(step, over), cellsOf(step, value)), place.save),
  });
};

interface ControlProps {
  id: string;
  step: ReviewStep;
  gates: readonly Gate[];
  floor: ChoiceRisk | undefined;
  change: AskedChange;
  /** The values with the cells the place holds, and with those that are asked about. */
  values: Cells;
  asked: Cells | null;
}

// Starts the change to `cells`, or takes the question back where the control already shows them.
const pickOf =
  ({ step, change }: Pick<ControlProps, 'step' | 'change'>) =>
  (isShown: boolean, cells: Cells): void => {
    if (!isShown) change.start(heldOf(step, cells) ?? null, true);
    else if (change.asked !== null) change.cancel();
  };

// The number of fix rounds.
const Rounds = ({ id, step, gates, change, values, asked }: ControlProps): ReactNode => {
  const { minimum = 0, maximum = 5 } = gates[0]?.field?.node ?? {};
  const now = roundsOf(step, values);
  const stops = Array.from({ length: maximum - minimum + 1 }, (_, at): Stop => {
    const rounds = String(minimum + at);
    return { value: rounds, label: rounds };
  });
  return (
    <div className="review-rounds">
      <StopButtons
        headedBy={namedBy(id)}
        describedBy={`${id}-about`}
        stops={stops}
        value={String(now)}
        asked={asked === null ? null : String(roundsOf(step, asked))}
        disabled={change.saving.sending || gates.some(({ field }) => field === null)}
        pick={(value) => pickOf({ step, change })(value === String(now), cellsFor(gates, { [step]: Number(value) }))}
      />
    </div>
  );
};

const BELOW = ['blocking', 'never'] as const satisfies Start['below'][];

// When fixes are checked again below the risk from which on all of them are.
const Below = ({
  id,
  start: { from, below },
  gates,
  floor = 'low',
  change,
  values,
}: Pick<ControlProps, 'id' | 'gates' | 'floor' | 'change' | 'values'> & { start: Start }): ReactNode => (
  <NativeSelect
    size="xs"
    mt="xs"
    label={text('ui.settings.steps.others')}
    aria-describedby={`${id}-title`}
    value={below}
    disabled={from === floor || change.saving.sending}
    data={BELOW.map((value) => ({ value, label: text('ui.settings.steps.below', { below: value }) }))}
    onChange={(event) => {
      // Not every browser focuses a control that is clicked, and the focus comes back to where the question began.
      event.currentTarget.focus();
      const picked = BELOW.find((one) => one === event.currentTarget.value);
      if (picked !== undefined)
        pickOf({ step: 'recheck', change })(picked === below, cellsFor(gates, { ...values, [BELOW_KEY]: picked }));
    }}
  />
);

// The risk a step starts from, and for the check after fixes when the others are checked.
const Starts = ({ id, step, gates, floor, change, values, asked }: ControlProps): ReactNode => {
  const start = startOf(step, values, floor);
  const cellsAt = (from: From): Cells => cellsFor(gates, { ...values, [startKey(step)]: from });
  // The line above the control says why.
  const refused = (from: From): boolean =>
    from !== start.from && floor !== undefined && STARTS.indexOf(from) < STARTS.indexOf(floor);
  return (
    <>
      <StopSlider
        startsAt
        headedBy={namedBy(id)}
        describedBy={`${id}-about`}
        stops={fromStops(refused)}
        value={start.from}
        asked={asked === null ? null : startOf(step, asked, floor).from}
        disabled={change.saving.sending || gates.some(({ field }) => field === null)}
        pick={(value) => {
          const from = STARTS.find((one) => one === value);
          if (from !== undefined) pickOf({ step, change })(from === start.from, cellsAt(from));
        }}
      />
      {step === 'recheck' && <Below {...{ id, start, gates, floor, change, values }} />}
    </>
  );
};

const Control = (props: ControlProps): ReactNode =>
  isRounds(props.step) ? <Rounds {...props} /> : <Starts {...props} />;

// What the step does, and that it changes no ticket now, whose room is kept.
const About = ({
  id,
  step,
  values,
  floor,
  idle,
  elsewhere,
}: Pick<ControlProps, 'id' | 'step' | 'values' | 'floor'> & {
  idle: Idle;
  elsewhere: boolean;
}): ReactNode => (
  <>
    <SteadyLine id={`${id}-about`} {...aboutStep(step, startOf(step, values, floor).from)} />
    <strong>
      <SteadyLine
        shown={idle === null ? '' : text('ui.settings.steps.idle', { why: idle })}
        all={['', 'flow', 'review'].map((why) => (why === '' ? '' : text('ui.settings.steps.idle', { why })))}
      />
    </strong>
    {elsewhere && text('ui.project.elsewhere')}
  </>
);

// Where the values come from, what holds in place of them where another config checks more, and who sets them otherwise.
const State = ({
  step,
  gates,
  owner,
  floor,
}: Pick<ControlProps, 'step' | 'gates' | 'floor'> & { owner: string | undefined }): ReactNode => {
  const own = gates.filter(({ field }) => field?.value !== undefined);
  const origins = new Set(gates.map(({ origin }) => origin));
  const [origin = 'default'] = origins;
  const shared = origins.size > 1 ? 'inherited' : origin;
  const inForce = valueOfStep(step, Object.fromEntries(gates.map((gate) => [gate.key, gate.inForce])), floor);
  const isOther = own.length > 0 && inForce !== valueOfStep(step, valuesWith(gates, ownCells(gates)), floor);
  const keys = gates.map(keyOf);
  const [first = '', ...others] = keys;
  return (
    <>
      <OriginText
        from={own.length > 0 ? 'here' : shared}
        owner={owner}
        standing={useStanding(keys)}
        looser={own.some(({ path, inherited, field }) => isLooser(path, inherited, field?.value))}
      />
      {isOther && (
        <Text size="xs" component="span">
          {text('ui.settings.steps.in-force', { value: inForce })}
        </Text>
      )}
      <Overridden settingKey={first} others={others} />
    </>
  );
};

// The question before a change that checks less, which leaves the focus on the control.
const StepQuestion = ({
  from,
  to,
  ...asked
}: Pick<Parameters<typeof AskedChangeQuestion>[0], 'change' | 'words'> & { from: string; to: string }): ReactNode => (
  <AskedChangeQuestion {...asked} values={<AskedValues from={from} to={[to]} />} staysOut />
);

// What gives the user's own values of a step in a project to the team.
const ShareStep = ({
  step,
  place,
  gates,
  value,
}: Pick<StepsProps, 'place' | 'gates'> & { step: ReviewStep; value: string }): ReactNode => (
  <Share
    name={stepName(step)}
    value={value}
    items={gates.map((gate) => ({
      key: keyOf(gate),
      inherited: place.withoutFile?.(gate),
      effects: gate.field?.effects ?? [],
    }))}
  />
);

interface LineProps extends Pick<StepsProps, 'client' | 'place' | 'gates'> {
  isCurrent: boolean;
  step: ReviewStep;
  floor: ChoiceRisk | undefined;
  idle: Idle;
}

const StepLine = ({ step, floor, idle, isCurrent, ...props }: LineProps): ReactNode => {
  const { place, gates } = props;
  const id = useId();
  const change = useStepChange(props, step, gates);
  const words = wordsOf(step, gates, floor);
  const values = valuesWith(gates, cellsOf(step, change.value));
  const asked = change.asked === null ? null : valuesWith(gates, cellsOf(step, change.asked.value));
  const nameOf = (cells: Cells): string => valueOfStep(step, cells, floor);
  const key = stepKey(step);
  return (
    <SettingLine label={key} current={isCurrent}>
      <SettingParts
        name={<SettingName id={id} title={stepName(step)} settingKey={key} />}
        about={<About {...{ id, step, values, floor, idle }} elsewhere={gates.some(({ field }) => field === null)} />}
        state={<State step={step} gates={gates} floor={floor} owner={place.owner} />}
        share={<ShareStep step={step} place={place} gates={gates} value={nameOf(values)} />}
        back={
          gates.some(({ field }) => field?.value !== undefined) && (
            <BackLink
              name={key}
              back={{ origin: place.scope === 'user' ? 'default' : 'level', value: nameOf(valuesWith(gates, {})) }}
              disabled={change.busy}
              onClick={() => change.start(null)}
            />
          )
        }
        question={
          asked !== null && (
            <StepQuestion key={nameOf(asked)} change={change} words={words} from={nameOf(values)} to={nameOf(asked)} />
          )
        }
      >
        <Control {...{ id, step, gates, floor, change, values, asked }} />
      </SettingParts>
      <ChangeNote change={change} name={key} words={words} />
    </SettingLine>
  );
};

/** The rows of `steps` that have a gate to show. */
export const StepLines = ({
  steps,
  gates,
  shown,
  reviewed,
  from,
  current,
  ...props
}: StepsProps & { steps: readonly ReviewStep[] }): ReactNode => {
  const gateAt = STARTS.findIndex((one) => one === gates.find(isOfStep('review'))?.inForce);
  const byGate = reviewed.filter((risk) => STARTS.indexOf(risk) >= gateAt);
  // From which risk up a second agent does review: as it is set to, where the gate does not skip it.
  const floor = byGate.find((risk) => from === null || STARTS.indexOf(risk) >= STARTS.indexOf(from));
  const own = steps
    .map((step) => ({ step, gates: gates.filter(isOfStep(step)) }))
    .filter((one) => one.gates.some((gate) => shown.has(keyOf(gate))));
  return (
    own.length > 0 && (
      <SettingLines>
        {own.map((one) => {
          const isCurrent = one.gates.some((gate) => keyOf(gate) === current);
          return (
            // The row of a step comes into view for each of its settings.
            <JumpContext key={one.step} value={isCurrent ? stepKey(one.step) : undefined}>
              <StepLine
                {...props}
                {...one}
                isCurrent={isCurrent}
                floor={one.step === 'securityReview' || one.step === 'recheck' ? floor : undefined}
                idle={idleOf(one.step, { byFlow: reviewed, byGate })}
              />
            </JumpContext>
          );
        })}
      </SettingLines>
    )
  );
};

const isShown = ({ gates, shown }: Pick<StepsProps, 'gates' | 'shown'>, isRare: boolean): boolean =>
  gates.some((gate) => shown.has(keyOf(gate)) && isOfStep('review')(gate) === isRare);

/** The steps around a review, one row each; while no ticket is reviewed they say so, and `set` holds what changes that. */
export const ReviewSteps = ({ set, ...props }: StepsProps & { set: ReactNode }): ReactNode => {
  const isIdle = props.reviewed.length === 0;
  const lines = ['true', 'false'].map((idle) => text('ui.settings.steps.head', { idle }));
  return (
    isShown(props, false) && (
      <section aria-label={text('ui.settings.steps')}>
        <Title order={3} size="h5">
          {text('ui.settings.steps')}
        </Title>
        <div className="review-head" data-idle={isIdle || undefined}>
          <Text size="sm" component="div">
            <SteadyLine shown={text('ui.settings.steps.head', { idle: String(isIdle) })} all={lines} />
          </Text>
          {set}
        </div>
        <StepLines {...props} steps={['spec', 'securityReview', 'recheck', 'fixRounds', 'criticalFixRounds']} />
      </section>
    )
  );
};

/** The gate `review` alone, folded away, as the slider of the second agent is the one to use. */
export const RareSteps = ({ forceOpen, ...props }: StepsProps & { forceOpen: boolean }): ReactNode => {
  const id = useId();
  return (
    isShown(props, true) && (
      <FoldSection
        id={id}
        title={
          <Title order={3} size="h5" id={id}>
            {text('ui.settings.rare')}
          </Title>
        }
        note=""
        startOpen={false}
        forceOpen={forceOpen}
      >
        <StepLines {...props} steps={['review']} />
      </FoldSection>
    )
  );
};

/** The gates of the user config, whose `fields` they are. */
export const userGates = (fields: readonly SettingField[]): Gate[] =>
  fields.flatMap((field) => {
    const id = field.path.join('.');
    if (stepOf(id) === null) return [];
    const inherited = field.node.default ?? null;
    const inForce = field.value ?? inherited;
    return [{ key: gateKey(id), field, path: field.path, inherited, inForce, origin: 'default' as const }];
  });
