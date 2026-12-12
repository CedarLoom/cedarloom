import {Fragment, type CSSProperties, type ReactNode} from 'react';
import clsx from 'clsx';
import Icon, {type IconName} from './Icon';
import styles from './Diagrams.module.css';

// Every diagram is lists and text in the page: each step, branch and message reads in order without the visuals.

// An outcome names its target step by title. next takes the connector to the following step, ahead skips past it,
// back returns to an earlier step; exit leaves the flow to a terminal that is not a step. Flow throws on any other target.
type Outcome =
  | {kind: 'next' | 'ahead' | 'back'; when: string; to: string; note?: string}
  | {kind: 'exit'; when: string; to: string; icon: IconName};
type Step = {icon: IconName; title: string; text?: string; you?: boolean; outcomes?: Outcome[]};

const branchIcon = (o: Outcome): IconName => (o.kind === 'exit' ? o.icon : o.kind === 'back' ? 'loop' : 'check');
const note = (o: Outcome) => (o.kind !== 'exit' && o.note ? `: ${o.note}` : '');

// The steps are the list; arcs, stems and exits are drawn beside it on the same grid columns and hidden from screen readers.
function Flow({steps, caption}: {steps: Step[]; caption: string}): ReactNode {
  const column = (title: string) => steps.findIndex((s) => s.title === title);
  steps.forEach((s, from) =>
    s.outcomes?.forEach((o) => {
      const to = column(o.to);
      const fits = {next: to === from + 1, ahead: to > from + 1, back: to >= 0 && to < from, exit: to < 0}[o.kind];
      if (!fits) throw new Error(`Flow: "${s.title}" to "${o.to}" is not a ${o.kind} outcome`);
    }),
  );
  const branches = steps.flatMap((s, from) =>
    (s.outcomes ?? []).filter((o) => o.kind !== 'next').map((o) => ({o, from})),
  );
  return (
    <figure className={styles.figure}>
      <div className={styles.flow} style={{'--n': steps.length} as CSSProperties}>
        <ol className={styles.steps}>
          {steps.map((s, i) => {
            const next = s.outcomes?.find((o) => o.kind === 'next');
            return (
              <li key={s.title} className={clsx(styles.step, s.you && styles.you)}>
                <span className={styles.disc}>
                  <Icon name={s.icon} />
                  <span className={styles.num}>{i + 1}</span>
                </span>
                <div className={styles.card}>
                  <p className={styles.title}>
                    {s.title}
                    {s.you && (
                      <span className={styles.youTag}>
                        <Icon name="person" /> you
                      </span>
                    )}
                  </p>
                  {s.text && <p className={styles.text}>{s.text}</p>}
                </div>
                {s.outcomes && (
                  <ul className={styles.outcomes}>
                    {s.outcomes.map((o) => (
                      <li
                        key={o.when}
                        className={
                          o.kind === 'next' ? styles.srOnly : clsx(styles.branch, o.kind === 'exit' && styles.stop)
                        }>
                        {o.kind !== 'next' && <Icon name={branchIcon(o)} />}
                        <span>
                          {o.when}
                          <span className={styles.srOnly}>, then </span>
                          <span aria-hidden="true"> → </span>
                          {o.to}
                          {note(o)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {next && (
                  <span className={styles.via} aria-hidden="true">
                    {next.when}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
        {branches.map(({o, from}) => {
          if (o.kind === 'exit') {
            return (
              <Fragment key={`${from} ${o.when}`}>
                <span className={styles.stem} style={{gridColumn: from + 1}} aria-hidden="true" />
                <div className={styles.exit} style={{gridColumn: from + 1}} aria-hidden="true">
                  {o.when}
                  <Icon name="arrow" className={styles.down} />
                  <span className={styles.terminal}>
                    <Icon name={o.icon} /> {o.to}
                  </span>
                </div>
              </Fragment>
            );
          }
          const to = column(o.to);
          const [lo, hi] = [Math.min(from, to), Math.max(from, to)];
          return (
            <div
              key={`${from} ${o.when}`}
              className={clsx(styles.arc, styles[o.kind])}
              style={{gridColumn: `${lo + 1} / ${hi + 2}`, '--span': hi - lo + 1} as CSSProperties}
              aria-hidden="true">
              <span>
                {o.when}
                {note(o)}
              </span>
            </div>
          );
        })}
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

// \u2011 is a non-breaking hyphen, so a narrow column never splits "re-review".
export function Lifecycle(): ReactNode {
  return (
    <Flow
      caption="An issue to release. Steps marked “you” are yours."
      steps={[
        {icon: 'tag', title: 'Issue', text: 'You give or approve the issues.', you: true},
        {icon: 'plan', title: 'Refine', text: 'The worker plans; open questions come to you.'},
        {icon: 'code', title: 'Build', text: 'A worker per issue.'},
        {
          icon: 'eye',
          title: 'Review',
          text: 'Fresh review subagents in the worker.',
          outcomes: [
            {kind: 'next', when: 'clean', to: 'Merge'},
            {kind: 'back', when: 'findings', to: 'Build', note: 'fix, then re\u2011review, same run'},
          ],
        },
        {icon: 'merge', title: 'Merge', text: 'The watcher, by its rules.'},
        {icon: 'flag', title: 'Release', text: 'Releases and tags stay yours.', you: true},
      ]}
    />
  );
}

export function ReviewLoop(): ReactNode {
  return (
    <Flow
      caption="Every pull request gets a fresh review in its build session; in the default flow, each fix gets a re-review by the reviewers that raised its findings, two fix rounds at most; critical changes get a re-check."
      steps={[
        {icon: 'code', title: 'Build session'},
        {
          icon: 'eye',
          title: 'Fresh review',
          outcomes: [
            {kind: 'next', when: 'Blocking or Important', to: 'Fix in the same run'},
            {kind: 'ahead', when: 'clean', to: 'Ready to merge'},
          ],
        },
        {icon: 'code', title: 'Fix in the same run'},
        {
          icon: 'eye',
          title: 'Scoped re\u2011review',
          outcomes: [
            {kind: 'next', when: 'clean', to: 'Ready to merge'},
            {kind: 'exit', when: 'findings', to: 'Owner decides', icon: 'person'},
          ],
        },
        {icon: 'merge', title: 'Ready to merge'},
      ]}
    />
  );
}

export function TrustCheck(): ReactNode {
  return (
    <Flow
      caption="Only text by trusted authors reaches workers and reviewers."
      steps={[
        {icon: 'text', title: 'Issue or pull request text'},
        {
          icon: 'shield',
          title: 'Trusted author?',
          outcomes: [
            {kind: 'next', when: 'yes', to: 'Worker and reviewer read it'},
            {kind: 'exit', when: 'no, or lookup failed', to: 'Left out and counted', icon: 'ban'},
          ],
        },
        {icon: 'eye', title: 'Worker and reviewer read it'},
      ]}
    />
  );
}

const kinds: [IconName, string][] = [
  ['code', 'Software change'],
  ['text', 'Docs pass'],
  ['search', 'Research'],
];

const riskClasses: [string, string[]][] = [
  ['routine', ['build', 'one review', 'up to 2 fix rounds']],
  ['elevated', ['build', 'one review', 'up to 2 fix rounds']],
  ['critical', ['spec', 'completion check', 'review rounds', 'security']],
];

export function RiskMap(): ReactNode {
  return (
    <figure className={styles.figure}>
      <div className={styles.riskMap}>
        <p className={styles.chip}>
          <Icon name="tag" /> Task
        </p>
        <Icon name="arrow" className={styles.joint} />
        <div className={styles.column}>
          <p className={styles.columnHead}>Kind</p>
          <ul className={styles.chips}>
            {kinds.map(([icon, name]) => (
              <li key={name} className={styles.chip}>
                <Icon name={icon} /> {name}
              </li>
            ))}
          </ul>
        </div>
        <Icon name="arrow" className={styles.joint} />
        <div className={styles.column}>
          <p className={styles.columnHead}>Risk class</p>
          <ul className={styles.riskClasses}>
            {riskClasses.map(([name, steps], level) => (
              <li key={name} className={styles.riskClass}>
                <span className={styles.meter} aria-hidden="true">
                  {riskClasses.map(([d], i) => (
                    <span key={d} className={clsx(i <= level && styles.filled)} />
                  ))}
                </span>
                <strong>{name}</strong>
                <ol className={styles.pills}>
                  {steps.map((st) => (
                    <li key={st}>{st}</li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <figcaption>Each task gets a kind, then a risk class that picks its flow.</figcaption>
    </figure>
  );
}

type Lane = 'you' | 'coordinator' | 'worker' | 'watcher';
const lanes: [Lane, string, IconName][] = [
  ['you', 'You', 'person'],
  ['coordinator', 'Coordinator', 'layers'],
  ['worker', 'Worker', 'code'],
  ['watcher', 'Watcher', 'eye'],
];
const laneIndex = (l: Lane) => lanes.findIndex(([key]) => key === l);
const laneName = (l: Lane) => lanes[laneIndex(l)][1];

// [from, to, text, reply]: a reply answers the message before it and is drawn dashed.
const messages: [Lane, Lane, string, boolean][] = [
  ['you', 'coordinator', 'issue numbers or a goal', false],
  ['coordinator', 'worker', 'brief, own worktree, in the configured runtime', false],
  ['worker', 'worker', 'build, fresh review subagents, open the pull request', false],
  ['worker', 'coordinator', 'pull request, summary, question', true],
  ['watcher', 'watcher', 'failed check or change request: a follow-up worker', false],
  ['watcher', 'watcher', 'merge on, checks green, no sensitive path: merge', false],
  ['watcher', 'you', 'a sensitive path or a refused merge: needs-owner', false],
];

export function BuildToMerge(): ReactNode {
  return (
    <figure className={styles.figure}>
      <div className={styles.exchange}>
        <ul className={styles.lanes}>
          {lanes.map(([key, name, icon]) => (
            <li key={key} className={clsx(key === 'you' && styles.you)}>
              <span className={styles.laneDisc}>
                <Icon name={icon} />
              </span>
              {name}
            </li>
          ))}
        </ul>
        <ol className={styles.messages}>
          {messages.map(([from, to, text, reply], i) => {
            const a = laneIndex(from);
            const b = laneIndex(to);
            // A message to the sender's own lane is a box from that lane to the right edge.
            const style = (
              a === b
                ? {gridColumn: `${a + 1} / -1`, '--span': lanes.length - a}
                : {gridColumn: `${Math.min(a, b) + 1} / ${Math.max(a, b) + 2}`, '--span': Math.abs(a - b) + 1}
            ) as CSSProperties;
            return (
              <li
                key={text}
                style={style}
                className={clsx(a === b ? styles.self : a < b ? styles.right : styles.left, reply && styles.reply)}>
                <span className={styles.message}>
                  <span className={styles.seq}>{i + 1}</span>
                  <span className={styles.srOnly}>
                    {a === b ? `${laneName(from)}: ` : `${laneName(from)} to ${laneName(to)}${reply ? ', reply' : ''}: `}
                  </span>
                  {text}
                </span>
                <span className={styles.line} aria-hidden="true" />
              </li>
            );
          })}
        </ol>
      </div>
      <figcaption>Build to merge, top to bottom. Dashed arrows are replies.</figcaption>
    </figure>
  );
}
