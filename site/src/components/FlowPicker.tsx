import {createContext, type CSSProperties, Fragment, type ReactNode, useContext, useEffect, useState} from 'react';
import clsx from 'clsx';
import {usePluginData} from '@docusaurus/useGlobalData';
import type {Flow, FlowFacts, Row, View} from '../../scripts/flow-facts.mts';
import Icon, {type IconName} from './Icon';
import styles from './FlowPicker.module.css';

type Actor = NonNullable<View['actor']>;
type Choice = {flow: string; risk: string; level: string};
type Side = 'a' | 'b';

// The lanes of the diagram, top to bottom.
const LANES: Actor[] = ['human', 'watcher', 'agent', 'reviewer'];
const ICONS: Record<Actor, IconName> = {human: 'person', watcher: 'eye', agent: 'code', reviewer: 'search'};
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const listed = (names: string[]) => new Intl.ListFormat('en-GB').format(names);
const distinct = (texts: string[]) => [...new Set(texts)];

const useFacts = () => usePluginData('cedarloom-flows') as FlowFacts;
const flowOf = (facts: FlowFacts, id: string) => facts.flows.find((flow) => flow.id === id)!;
const stepsOf = (facts: FlowFacts, flow: Flow) => flow.runs.flatMap((run) => facts.steps[run]!);
// A choice's place in Row.at.
const placeOf = (facts: FlowFacts, {risk, level}: Omit<Choice, 'flow'>) => facts.risks.indexOf(risk) * facts.levels.length + facts.levels.indexOf(level);
const viewAt = (row: Row, place: number) => row.views[row.at[place]!]!;

// The two choices, in the address as ?flow=…&risk=…&autonomy=…, and flow2, risk2 and autonomy2 for the second. All values are always written,
// so a later change of a default breaks no link.
const start = (facts: FlowFacts): Record<Side, Choice> => ({
  a: {flow: facts.default, risk: 'medium', level: 'none'},
  b: {flow: facts.default, risk: 'medium', level: 'full'},
});
function linkOf({a, b}: Record<Side, Choice>, both: boolean): string {
  const query = new URLSearchParams({flow: a.flow, risk: a.risk, autonomy: a.level});
  if (both) for (const [key, value] of [['flow2', b.flow], ['risk2', b.risk], ['autonomy2', b.level]] as const) query.set(key, value);
  return `?${query}${both ? '#compare-two-choices' : ''}`;
}
type Choices = Record<Side, Choice> & {pick: (side: Side, change: Partial<Choice>, both: boolean) => void};
const Context = createContext<Choices | null>(null);
const useChoices = () => {
  const choices = useContext(Context);
  if (!choices) throw new Error('FlowPicker and FlowCompare need FlowChoices around them');
  return choices;
};

export function FlowChoices({children}: {children: ReactNode}): ReactNode {
  const facts = useFacts();
  const [chosen, setChosen] = useState(() => start(facts));
  // The page is built with the start choices; the ones of the link follow once it runs. Every choice has the same size, so nothing jumps.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const known = (key: string, all: string[], or: string) => (all.includes(query.get(key) ?? '') ? query.get(key)! : or);
    const read = (side: Choice, suffix: string): Choice => ({
      flow: known(`flow${suffix}`, facts.flows.map(({id}) => id), side.flow),
      risk: known(`risk${suffix}`, facts.risks, side.risk),
      level: known(`autonomy${suffix}`, facts.levels, side.level),
    });
    const {a, b} = start(facts);
    setChosen({a: read(a, ''), b: read(b, '2')});
  }, [facts]);
  const pick: Choices['pick'] = (side, change, both) => {
    const next = {...chosen, [side]: {...chosen[side], ...change}};
    setChosen(next);
    window.history.replaceState(window.history.state, '', linkOf(next, both));
  };
  return <Context value={{...chosen, pick}}>{children}</Context>;
}

// One of several texts, in one grid cell with all of them: the cell has the size of the largest at any width and font size, so a change moves nothing.
function Hold({all, now, className}: {all: ReactNode[]; now: number; className?: string}): ReactNode {
  return (
    <div className={clsx(styles.hold, className)}>
      {all.map((text, i) => (
        <div key={i} aria-hidden={i !== now || undefined}>
          {text}
        </div>
      ))}
    </div>
  );
}
function HoldText({all, now, className}: {all: string[]; now: string; className?: string}): ReactNode {
  const texts = distinct([...all, now]);
  return <Hold all={texts} now={texts.indexOf(now)} className={className} />;
}

function Who({view, none}: {view: View; none: string}): ReactNode {
  return (
    <>
      <span className={clsx(styles.chip, view.actor === 'human' && styles.human, !view.actor && styles.out)}>
        <Icon name={view.actor ? ICONS[view.actor] : 'ban'} />
        {view.actor ? capital(view.actor) : none}
      </span>{' '}
      {view.asks && <span className={clsx(styles.chip, styles.human)}>? may ask the human</span>}{' '}
    </>
  );
}
const Says = ({says}: {says: string[]}): ReactNode =>
  says.join(' ').split('cl:needs-human').map((text, i) => (
    <Fragment key={i}>
      {i > 0 && <code>cl:needs-human</code>}
      {text}
    </Fragment>
  ));
// What a row without an actor says: the risk leaves a step out, an event has nobody.
const NONE = {step: 'Left out', event: 'Nobody'};

function Rows({rows, place, first}: {rows: Row[]; place: number; first?: number}): ReactNode {
  return rows.map((row, i) => {
    const view = viewAt(row, place);
    return (
      <li key={row.name}>
        {first !== undefined && <span className={clsx(styles.disc, !view.actor ? styles.gone : view.sometimes && styles.sometimes)}>{first + i}</span>}
        <b>{row.name}</b>
        <Hold
          now={row.at[place]!}
          all={row.views.map((v) => (
            <>
              <Who view={v} none={first === undefined ? NONE.event : NONE.step} />
              <Says says={v.says} />
            </>
          ))}
        />
      </li>
    );
  });
}

function Steps({choice}: {choice: Choice}): ReactNode {
  const facts = useFacts();
  const flow = flowOf(facts, choice.flow), place = placeOf(facts, choice);
  let next = 1;
  return (
    <>
      {flow.runs.map((run, i) => {
        const rows = facts.steps[run]!, first = next;
        next += rows.length;
        return (
          <Fragment key={run}>
            {flow.runs.length > 1 && <h3>{`Run ${i + 1}: ${flowOf(facts, run).name}`}</h3>}
            <ol start={first}>
              <Rows rows={rows} place={place} first={first} />
            </ol>
          </Fragment>
        );
      })}
      <h3>When something comes up</h3>
      <ul>
        <Rows rows={flow.events} place={place} />
      </ul>
    </>
  );
}

// Lanes are rows and steps are columns, so the drawing has one height for one step and for eighteen.
function Diagram({choice}: {choice: Choice}): ReactNode {
  const facts = useFacts();
  const place = placeOf(facts, choice);
  const steps = stepsOf(facts, flowOf(facts, choice.flow)).map((row, i) => ({name: row.name, i, view: viewAt(row, place)}));
  const run = steps.flatMap(({name, i, view}) => (view.actor ? [{name, i, view, actor: view.actor, lane: LANES.indexOf(view.actor)}] : []));
  // Two units per column and per lane; a disc is at the odd ones.
  const path = run.map(({i, lane}, k) => (k ? `H${2 * i}V${2 * lane + 1}H${2 * i + 1}` : `M${2 * i + 1} ${2 * lane + 1}`)).join('');
  const asks = run.filter(({view}) => view.asks).map(({i, lane}) => `M${2 * i + 1} ${2 * lane + 1}V1`).join('');
  const together = run.filter(({view}) => view.together);
  return (
    <div className={styles.lanes} style={{'--n': steps.length} as CSSProperties} aria-hidden="true">
      {LANES.map((actor, i) => (
        <span key={actor} className={clsx(styles.lane, actor === 'human' && styles.human)} style={{gridRow: i + 2}}>
          <span>
            <Icon name={ICONS[actor]} />
            {capital(actor)}
          </span>
        </span>
      ))}
      {steps.map(({name, i, view}) => (
        <span key={name} className={clsx(styles.name, !view.actor && styles.gone)} style={{gridColumn: i + 2}}>
          <span>{name}</span>
        </span>
      ))}
      <svg className={styles.path} viewBox={`0 0 ${2 * steps.length} ${2 * LANES.length}`} preserveAspectRatio="none">
        <path d={path} />
        <path className={styles.asks} d={asks} />
      </svg>
      {together[0] && <span className={styles.together} style={{gridColumn: `${together[0].i + 2} / span ${together.length}`, gridRow: together[0].lane + 2, '--span': together.length} as CSSProperties} />}
      {run.map(({name, i, view, actor, lane}) => (
        <Fragment key={name}>
          <span className={clsx(styles.disc, view.sometimes && styles.sometimes, actor === 'human' && styles.human)} style={{gridColumn: i + 2, gridRow: lane + 2}}>
            {i + 1}
          </span>
          {view.asks && (
            <span className={clsx(styles.disc, styles.question)} style={{gridColumn: i + 2, gridRow: 2}}>
              ?
            </span>
          )}
        </Fragment>
      ))}
    </div>
  );
}

function FlowSelect({side, both}: {side: Side; both: boolean}): ReactNode {
  const facts = useFacts();
  const {[side]: choice, pick} = useChoices();
  return (
    <select value={choice.flow} onChange={(e) => pick(side, {flow: e.target.value}, both)}>
      {facts.flows.map(({id, name}) => (
        <option key={id} value={id}>
          {name}
          {id === facts.default && ' (default)'}
        </option>
      ))}
    </select>
  );
}
function Radios({of, legend, all}: {of: 'risk' | 'level'; legend: ReactNode; all: string[]}): ReactNode {
  const {a, pick} = useChoices();
  return (
    <fieldset>
      <legend>{legend}</legend>
      <div className={clsx(styles.scale, of === 'risk' && styles.risks)}>
        {all.map((value) => (
          <label key={value}>
            <input type="radio" name={`flow-picker-${of}`} value={value} checked={a[of] === value} onChange={() => pick('a', {[of]: value}, false)} />
            {value}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// Which steps the human acts in, and which may ask the human.
function humanLine(facts: FlowFacts, flow: Flow, place: number): string {
  const steps = stepsOf(facts, flow).map((row) => ({name: row.name, view: viewAt(row, place)}));
  const acts = steps.filter(({view}) => view.actor === 'human').map(({name}) => name);
  const asked = steps.filter(({view}) => view.asks).map(({name}) => name);
  const parts = [acts.length ? `acts in ${listed(acts)}` : '', asked.length ? `may be asked in ${listed(asked)}` : ''].filter(Boolean);
  return parts.length ? `The human ${parts.join(' and ')}.` : 'No step waits for the human.';
}

/** The picker: the first choice, its diagram and its steps. Without JavaScript, the default flow at every level as a table. */
export function FlowPicker(): ReactNode {
  const facts = useFacts();
  const choices = useChoices();
  const {a} = choices;
  const flow = flowOf(facts, a.flow), place = placeOf(facts, a), risk = facts.risks.indexOf(a.risk);
  const places = facts.risks.flatMap((r) => facts.levels.map((level) => placeOf(facts, {risk: r, level})));
  const count = (f: Flow) => {
    const own = stepsOf(facts, f).length;
    return `${f.name}: ${own} ${own === 1 ? 'step' : 'steps'}.${own > stepsOf(facts, flowOf(facts, facts.default)).length ? ' Scroll the list to see all of it.' : ''}`;
  };
  return (
    <>
      <noscript>
        <style>{'[data-flow-picker], [data-flow-compare] { display: none; }'}</style>
        <DefaultFlow />
      </noscript>
      <div data-pagefind-ignore="all" data-flow-picker="">
        <div className={styles.picker} role="group" aria-label="Pick a flow">
          <div className={styles.controls}>
            <div>
              <label>
                Flow
                <FlowSelect side="a" both={false} />
              </label>
              <HoldText all={facts.flows.map(({about}) => about)} now={flow.about} />
            </div>
            <div>
              <Radios of="risk" legend="Risk level of the task" all={facts.risks} />
              <div className={clsx(styles.scale, styles.decides)} aria-hidden="true">
                <span>CedarLoom</span>
                {facts.risks.map((r, i) => {
                  const covered = facts.covers[i]![facts.levels.indexOf(a.level)]!;
                  return (
                    <span key={r} className={clsx(!covered && styles.asking, r === a.risk && styles.on)}>
                      {covered ? 'decides' : 'asks'}
                    </span>
                  );
                })}
              </div>
              <Radios of="level" legend={<>Autonomy level (<code>autonomy.level</code>)</>} all={facts.levels} />
            </div>
          </div>
          <div role="status">
            <HoldText className={styles.lead} all={facts.flows.flatMap((f) => places.map((p) => humanLine(facts, f, p)))} now={humanLine(facts, flow, place)} />
            <HoldText all={facts.flows.flatMap(({changes}) => changes)} now={flow.changes[risk]!} />
          </div>
          <div key={`diagram ${a.flow}`} className={styles.box} tabIndex={0} role="region" aria-label="Diagram of the steps, one lane per role. The list below says the same.">
            <Diagram choice={a} />
          </div>
          <div className={styles.key} aria-hidden="true">
            <span>
              <span className={styles.disc}>1</span> always runs
            </span>
            <span>
              <span className={clsx(styles.disc, styles.sometimes)}>1</span> runs only sometimes
            </span>
            <span>
              <span className={clsx(styles.disc, styles.question)}>?</span> the human may be asked
            </span>
          </div>
          <HoldText className={styles.count} all={facts.flows.map(count)} now={count(flow)} />
          {/* The hidden list of the default flow gives the window its height; the shown one lies over it and scrolls where it is longer. */}
          <div className={styles.window}>
            <div className={styles.size} aria-hidden="true" inert>
              <Steps choice={start(facts).a} />
            </div>
            <div key={`steps ${a.flow}`} className={styles.view} tabIndex={0} role="region" aria-label="Steps of the flow, and what happens when something comes up">
              <Steps choice={a} />
            </div>
          </div>
        </div>
        <p>
          <a href={linkOf(choices, false)}>Link to this choice</a>
        </p>
      </div>
    </>
  );
}

// The rows of two choices by name: those of A, and each one only B has after the one before it in B.
type Pair = {name: string; none: string; a?: View; b?: View; same: boolean};
function pairsOf(facts: FlowFacts, a: Choice, b: Choice): Pair[] {
  const rows = (choice: Choice) => {
    const flow = flowOf(facts, choice.flow), place = placeOf(facts, choice);
    return new Map([...stepsOf(facts, flow), ...flow.events].map((row) => [row.name, viewAt(row, place)]));
  };
  const [ofA, ofB] = [rows(a), rows(b)];
  const names = [...ofA.keys()];
  let last = -1;
  for (const name of ofB.keys()) {
    if (!ofA.has(name)) names.splice(last + 1, 0, name);
    last = names.indexOf(name);
  }
  const events = new Set(flowOf(facts, a.flow).events.map(({name}) => name));
  return names.map((name) => ({name, none: events.has(name) ? NONE.event : NONE.step, a: ofA.get(name), b: ofB.get(name), same: JSON.stringify(ofA.get(name)) === JSON.stringify(ofB.get(name))}));
}

function Compared({a, b}: Record<Side, Choice>): ReactNode {
  const facts = useFacts();
  const title = ({flow, risk, level}: Choice) => `${flowOf(facts, flow).name}, ${risk} risk, autonomy ${level}`;
  // Only the sentences the other side does not say; all of them where that would leave out what the other side adds.
  const cell = (view: View | undefined, other: View | undefined, none: string) => {
    if (!view) return <td>This flow has no such step.</td>;
    const own = view.says.filter((text) => !other?.says.includes(text));
    const all = !own.length && other?.says.some((text) => !view.says.includes(text));
    return (
      <td>
        <Who view={view} none={none} />
        <Says says={all ? view.says : own} />
      </td>
    );
  };
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">A: {title(a)}</th>
          <th scope="col">B: {title(b)}</th>
        </tr>
      </thead>
      {pairsOf(facts, a, b).map((pair) => (
        <tbody key={pair.name} className={clsx(!pair.same && styles.differs)}>
          <tr>
            <th scope="rowgroup" colSpan={2}>
              {pair.name} {pair.same ? <span className={styles.same}>Same in both</span> : <span className={styles.mark}>Differs</span>} {pair.same && <Who view={pair.a!} none={pair.none} />}
            </th>
          </tr>
          {!pair.same && (
            <tr>
              {cell(pair.a, pair.b, pair.none)}
              {cell(pair.b, pair.a, pair.none)}
            </tr>
          )}
        </tbody>
      ))}
    </table>
  );
}

function Selects({side}: {side: Side}): ReactNode {
  const facts = useFacts();
  const {[side]: choice, pick} = useChoices();
  return (
    <fieldset>
      <legend>Choice {capital(side)}</legend>
      <label>
        Flow
        <FlowSelect side={side} both />
      </label>
      {([['risk', 'Risk level', facts.risks], ['level', 'Autonomy level', facts.levels]] as const).map(([key, label, all]) => (
        <label key={key}>
          {label}
          <select value={choice[key]} onChange={(e) => pick(side, {[key]: e.target.value}, true)}>
            {all.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      ))}
    </fieldset>
  );
}

/** The comparison of the picker's choice with a second one. */
export function FlowCompare(): ReactNode {
  const facts = useFacts();
  const choices = useChoices();
  const {a, b} = choices, first = start(facts);
  const pairs = pairsOf(facts, a, b);
  return (
    <>
      <noscript>
        <p>The comparison needs JavaScript. The table above shows the autonomy levels side by side.</p>
      </noscript>
      <div data-pagefind-ignore="all" data-flow-compare="">
        <p>A is the choice above. Each row that differs has the word “Differs” and a bar at its left edge, and shows only what differs.</p>
        <div className={styles.picker} role="group" aria-label="Compare two choices">
          <div className={styles.sides}>
            <Selects side="a" />
            <Selects side="b" />
          </div>
          <div role="status">
            <HoldText all={['88 of 88 rows differ.']} now={`${pairs.filter(({same}) => !same).length} of ${pairs.length} rows differ.`} />
          </div>
          <div className={styles.window}>
            <div className={styles.size} aria-hidden="true" inert>
              <Compared a={first.a} b={first.b} />
            </div>
            <div key={`${a.flow} ${b.flow}`} className={styles.view} tabIndex={0} role="region" aria-label="Choice A and choice B, step by step">
              <Compared a={a} b={b} />
            </div>
          </div>
        </div>
        <p>
          <a href={linkOf(choices, true)}>Link to this comparison</a>
        </p>
      </div>
    </>
  );
}

// The default flow at every level: who acts, and from which risk on the human comes in at each autonomy level.
function DefaultFlow(): ReactNode {
  const facts = useFacts();
  const flow = flowOf(facts, facts.default);
  const from = (row: Row, level: string) => {
    const risks = facts.risks.filter((risk) => {
      const view = viewAt(row, placeOf(facts, {risk, level}));
      return view.actor === 'human' || view.asks;
    });
    if (risks.length === facts.risks.length) return 'every risk';
    return !risks.length ? 'never' : risks.length === 1 ? risks[0] : `${risks[0]} and up`;
  };
  return (
    <>
      <p>{`The table shows ${flow.name}, the default flow. ${flow.changes[0]} It only decides when the human comes in: to merge, to answer a question, or to take over.`}</p>
      <div className={styles.scroll} tabIndex={0} role="region" aria-label={`${flow.name} at every risk and autonomy level`}>
        <table>
          <thead>
            <tr>
              <th scope="col" rowSpan={2}>Step</th>
              <th scope="col" rowSpan={2}>Who acts</th>
              <th scope="col" rowSpan={2}>What it waits for, or what happens</th>
              <th scope="colgroup" colSpan={facts.levels.length}>The human comes in at this risk, with autonomy</th>
            </tr>
            <tr>
              {facts.levels.map((level) => (
                <th key={level} scope="col">{level}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...stepsOf(facts, flow), ...flow.events].map((row) => {
              // The first view of each who acts: the human's, then that of who acts in the human's place.
              const views = row.views.filter((view, i) => row.views.findIndex(({actor}) => actor === view.actor) === i);
              return (
                <tr key={row.name}>
                  <th scope="row">{row.name}</th>
                  <td>{views.map(({actor}) => capital(actor ?? NONE.event)).join(' or ')}</td>
                  <td>
                    {views.map((view) => (
                      <div key={view.actor}>
                        {views.length > 1 && <b>{capital(view.actor ?? NONE.event)}: </b>}
                        <Says says={view.says} />
                      </div>
                    ))}
                  </td>
                  {facts.levels.map((level) => (
                    <td key={level}>{from(row, level)}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p>
        At <code>full</code>, an agent still asks for what the human alone can do.
      </p>
    </>
  );
}
