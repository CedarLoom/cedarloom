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
  type Cells,
  cellsFrom,
  cellsOf,
  cellsOfRounds,
  cellWrites,
  type From,
  STARTS,
  type Gate,
  gateOf,
  heldOf,
  type Idle,
  idleOf,
  looserCells,
  ownCells,
  type ReviewStep,
  roundsOf,
  type Start,
  startOf,
  stepPath,
  valuesWith,
} from './review-cells.ts';
import { aboutStep, fromStops, stepKey, stepName, valueOfStep } from './review-text.ts';
import { inOrder } from './setting-change.tsx';
import { SettingLine, SettingLines, SettingParts } from './setting-line.tsx';
import { namedBy, SettingName } from './setting-name.tsx';
import { OriginText } from './setting-origin.tsx';
import { AskedValues } from './setting-question.tsx';
import { isLooser } from './setting-rank.ts';
import { valueAt } from './setting-rows.ts';
import { type Stop, StopButtons, StopSlider } from './stop-slider.tsx';

/** Where the gates are set: the config a change is written to and read again before, and its write, which gives the refusal or null. */
export interface GatePlace {
  scope: Exclude<SettingScope, 'host'>;
  clone?: string | undefined;
  owner?: string;
  save: (write: { path: string[]; value: JsonValue }) => Promise<string | null>;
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
  reviewed: readonly string[];
  from: ChoiceRisk | null;
}

const keyOf = ({ path }: Gate): string => path.join('.');
const isOfStep =
  (step: ReviewStep) =>
  (gate: Gate): boolean =>
    gateOf(keyOf(gate))?.step === step;

// The words of a change of a step.
const wordsOf =
  (step: ReviewStep, gates: readonly Gate[], floor: ChoiceRisk | undefined) =>
  ({ value, undo, isAsked }: Said): string =>
    text('ui.settings.steps.said', {
      said: isAsked ? 'asked' : 'saved',
      undo: String(undo),
      name: stepName(step),
      value: valueOfStep(step, valuesWith(gates, cellsOf(value)), floor),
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
    value: heldOf(ownCells(gates)),
    hidden: false,
    effects: gates[0]?.field?.effects ?? [],
    resolved: undefined,
  };
  return useAskedChange(client, field, {
    clone: place.clone,
    rate: (from, to) => looserCells(gates, cellsOf(from), cellsOf(to)),
    heldIn: (values) =>
      heldOf(
        Object.fromEntries(
          gates.flatMap(({ risk, path }) => {
            const held = valueAt(values[place.scope], path);
            return held === undefined ? [] : [[risk, held]];
          }),
        ),
      ),
    write: (over, value) => inOrder(cellWrites(gates, cellsOf(over), cellsOf(value)), place.save),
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

// Why the place cannot take `cells`, as a repository's own file only checks more than the settings before it.
const refusedIn = (gates: readonly Gate[], cells: Cells): string | null =>
  gates[0]?.field?.scope === 'project' && looserCells(gates, {}, cells) !== null
    ? text('ui.settings.steps.refused')
    : null;

// Starts the change to `cells`, or takes the question back where the control already shows them.
const pickOf =
  ({ change }: Pick<ControlProps, 'change'>) =>
  (isShown: boolean, cells: Cells): void => {
    if (!isShown) change.start(heldOf(cells) ?? null, true);
    else if (change.asked !== null) change.cancel();
  };

// The number of fix rounds, one for all the risks of the row.
const Rounds = ({ id, gates, change, values, asked }: ControlProps): ReactNode => {
  const { minimum = 0, maximum = 5 } = gates[0]?.field?.node ?? {};
  const now = roundsOf(values);
  const stops = Array.from({ length: maximum - minimum + 1 }, (_, at): Stop => {
    const rounds = minimum + at;
    return {
      value: String(rounds),
      label: String(rounds),
      refused: rounds === now ? null : refusedIn(gates, cellsOfRounds(gates, rounds)),
    };
  });
  return (
    <div className="review-rounds">
      <StopButtons
        headedBy={namedBy(id)}
        describedBy={`${id}-about`}
        stops={stops}
        value={now === null ? null : String(now)}
        asked={asked === null ? null : String(roundsOf(asked))}
        disabled={change.saving.sending || gates.some(({ field }) => field === null)}
        pick={(value) => pickOf({ change })(value === String(now), cellsOfRounds(gates, Number(value)))}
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
}: Pick<ControlProps, 'id' | 'gates' | 'floor' | 'change'> & { start: Start }): ReactNode => (
  <NativeSelect
    size="xs"
    mt="xs"
    label={text('ui.settings.steps.others')}
    aria-describedby={`${id}-title`}
    value={below}
    disabled={from === null || from === floor || change.saving.sending}
    data={BELOW.map((value) => ({ value, label: text('ui.settings.steps.below', { below: value }) }))}
    onChange={(event) => {
      // Not every browser focuses a control that is clicked, and the focus comes back to where the question began.
      event.currentTarget.focus();
      const picked = BELOW.find((one) => one === event.currentTarget.value);
      if (picked !== undefined && from !== null)
        pickOf({ change })(picked === below, cellsFrom('recheck', gates, { from, below: picked }));
    }}
  />
);

// The risk a step starts from, and for the check after fixes when the others are checked.
const Starts = ({
  step,
  ...props
}: ControlProps & { step: Exclude<ReviewStep, 'fixRounds' | 'criticalFixRounds'> }): ReactNode => {
  const { id, gates, floor, change, values, asked } = props;
  const start = startOf(values, floor);
  const cellsAt = (from: From): Cells => cellsFrom(step, gates, { ...start, from });
  const refused = (from: From): string | null => {
    if (from === start.from) return null;
    // The line above the control says this one.
    return floor !== undefined && STARTS.indexOf(from) < STARTS.indexOf(floor) ? '' : refusedIn(gates, cellsAt(from));
  };
  return (
    <>
      <StopSlider
        startsAt
        headedBy={namedBy(id)}
        describedBy={`${id}-about`}
        stops={fromStops(refused)}
        value={start.from}
        asked={asked === null ? null : startOf(asked, floor).from}
        disabled={change.saving.sending || gates.some(({ field }) => field === null)}
        pick={(value) => {
          const from = STARTS.find((one) => one === value);
          if (from !== undefined) pickOf({ change })(from === start.from, cellsAt(from));
        }}
      />
      {step === 'recheck' && <Below id={id} start={start} gates={gates} floor={floor} change={change} />}
    </>
  );
};

const Control = ({ step, ...props }: ControlProps): ReactNode =>
  step === 'fixRounds' || step === 'criticalFixRounds' ? (
    <Rounds step={step} {...props} />
  ) : (
    <Starts step={step} {...props} />
  );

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
  elsewhere: SettingScope | null;
}): ReactNode => (
  <>
    <SteadyLine id={`${id}-about`} {...aboutStep(step, values, startOf(values, floor))} />
    <strong>
      <SteadyLine
        shown={idle === null ? '' : text('ui.settings.steps.idle', { why: idle })}
        all={['', 'flow', 'review'].map((why) => (why === '' ? '' : text('ui.settings.steps.idle', { why })))}
      />
    </strong>
    {elsewhere !== null && text('ui.project.elsewhere', { place: elsewhere })}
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
  const inForce = valueOfStep(step, Object.fromEntries(gates.map((gate) => [gate.risk, gate.inForce])), floor);
  const isOther = own.length > 0 && inForce !== valueOfStep(step, valuesWith(gates, ownCells(gates)), floor);
  const [first = '', ...others] = gates.map(keyOf);
  return (
    <>
      <OriginText
        from={own.length > 0 ? 'here' : shared}
        owner={owner}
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

interface LineProps extends Pick<StepsProps, 'client' | 'place' | 'gates' | 'current'> {
  step: ReviewStep;
  floor: ChoiceRisk | undefined;
  idle: Idle;
}

const StepLine = ({ step, floor, idle, ...props }: LineProps): ReactNode => {
  const { place, gates, current } = props;
  const id = useId();
  const change = useStepChange(props, step, gates);
  const words = wordsOf(step, gates, floor);
  const values = valuesWith(gates, cellsOf(change.value));
  const asked = change.asked === null ? null : valuesWith(gates, cellsOf(change.asked.value));
  const nameOf = (cells: Cells): string => valueOfStep(step, cells, floor);
  const key = stepKey(step);
  return (
    <SettingLine label={key} current={gates.some((gate) => keyOf(gate) === current)}>
      <SettingParts
        name={<SettingName id={id} title={stepName(step)} settingKey={key} />}
        about={
          <About
            {...{ id, step, values, floor, idle }}
            elsewhere={gates.some(({ field }) => field === null) ? place.scope : null}
          />
        }
        state={<State step={step} gates={gates} floor={floor} owner={place.owner} />}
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

// The rows of `steps` that have a gate to show.
const Lines = ({
  steps,
  gates,
  shown,
  reviewed,
  from,
  ...props
}: StepsProps & { steps: readonly ReviewStep[] }): ReactNode => {
  const byGate = gates
    .filter((gate) => isOfStep('review')(gate) && reviewed.includes(gate.risk) && Number(gate.inForce) > 0)
    .map(({ risk }) => risk);
  // From which risk up a second agent does review: as it is set to, where the gate does not skip it.
  const floor = byGate.find((risk) => from === null || STARTS.indexOf(risk) >= STARTS.indexOf(from));
  const own = steps
    .map((step) => ({ step, gates: gates.filter(isOfStep(step)) }))
    .filter((one) => one.gates.some((gate) => shown.has(keyOf(gate))));
  return (
    own.length > 0 && (
      <SettingLines>
        {own.map((one) => (
          <StepLine
            key={one.step}
            {...props}
            {...one}
            floor={one.step === 'securityReview' || one.step === 'recheck' ? floor : undefined}
            idle={idleOf(one.step, one.gates, { byFlow: reviewed, byGate })}
          />
        ))}
      </SettingLines>
    )
  );
};

const isShown = ({ gates, shown }: Pick<StepsProps, 'gates' | 'shown'>, isRare: boolean): boolean =>
  gates.some((gate) => shown.has(keyOf(gate)) && isOfStep('review')(gate) === isRare);

/** The steps around a review, one row each over the gates of all risks; while no ticket is reviewed they say so, and `set` holds what changes that. */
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
        <Lines {...props} steps={['spec', 'securityReview', 'recheck', 'fixRounds', 'criticalFixRounds']} />
      </section>
    )
  );
};

/** The gate `review` alone and the `rules` that pick flows, folded away, as the slider of the second agent is the one to use. */
export const RareSteps = ({
  forceOpen,
  startOpen = false,
  rules = false,
  ...props
}: StepsProps & { forceOpen: boolean; startOpen?: boolean; rules?: ReactNode }): ReactNode => {
  const id = useId();
  return (
    (isShown(props, true) || Boolean(rules)) && (
      <FoldSection
        id={id}
        title={
          <Title order={3} size="h5" id={id}>
            {text('ui.settings.steps.rare')}
          </Title>
        }
        note=""
        startOpen={startOpen || gateOf(props.current ?? '')?.step === 'review'}
        forceOpen={forceOpen}
      >
        <Lines {...props} steps={['review']} />
        {rules}
      </FoldSection>
    )
  );
};

/** The gates of the user config, whose `fields` they are. */
export const userGates = (fields: readonly SettingField[]): Gate[] =>
  fields.flatMap((field) => {
    const risk = gateOf(field.path.join('.'))?.risk;
    if (risk === undefined) return [];
    const inherited = field.node.default ?? null;
    return [
      { risk, field, path: field.path, inherited, inForce: field.value ?? inherited, origin: 'default' as const },
    ];
  });
