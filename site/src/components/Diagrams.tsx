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
      caption="An issue to a merged pull request. Steps marked “you” are yours; release and deploy stay with your project's CI/CD."
      steps={[
        {icon: 'plan', title: 'Plan', text: 'You write the issue and mark it ready; the watcher picks it.', you: true},
        {icon: 'code', title: 'Build', text: 'A worker per issue, in its own worktree.'},
        {
          icon: 'eye',
          title: 'Verify',
          text: "Fresh review subagents and the project's checks.",
          outcomes: [
            {kind: 'next', when: 'clean', to: 'Ship'},
            {kind: 'back', when: 'findings', to: 'Build', note: 'fix, then re\u2011review, two rounds at most'},
          ],
        },
        {
          icon: 'merge',
          title: 'Ship',
          text: 'The pull request; the watcher follows up and merges by its rules.',
          outcomes: [{kind: 'exit', when: 'merged', to: 'Release and deploy: your CI/CD', icon: 'flag'}],
        },
      ]}
    />
  );
}

// One ready issue at its turn in the start order: each check that fails holds it, and the log says why once.
export function StartDecision(): ReactNode {
  return (
    <Flow
      caption="How the watcher decides to start a ready issue. A held issue is read again later."
      steps={[
        {icon: 'layers', title: 'Order', text: 'Fixes and follow-ups first, then your queue, repository priority, cl:p label, age.'},
        {
          icon: 'shield',
          title: 'Ready check',
          text: 'Marked ready by a writer; the body passes the ready check.',
          outcomes: [
            {kind: 'next', when: 'passes', to: 'Blockers'},
            {kind: 'exit', when: 'fails', to: 'Skipped and logged', icon: 'ban'},
          ],
        },
        {
          icon: 'ban',
          title: 'Blockers',
          text: 'No open issue blocks it.',
          outcomes: [
            {kind: 'next', when: 'none', to: 'Overlapping files'},
            {kind: 'exit', when: 'blocked', to: 'Waits for its blockers', icon: 'loop'},
          ],
        },
        {
          icon: 'folder',
          title: 'Overlapping files',
          text: 'No open pull request, starting worker or issue picked before it changes a file it names.',
          outcomes: [
            {kind: 'next', when: 'free', to: 'Limits'},
            {kind: 'exit', when: 'taken', to: 'Waits for the holder', icon: 'pr'},
          ],
        },
        {
          icon: 'layers',
          title: 'Limits',
          text: 'Room under the worker cap and the host, owner and repository limits.',
          outcomes: [
            {kind: 'next', when: 'room', to: 'Start'},
            {kind: 'exit', when: 'full', to: 'Held to the next poll', icon: 'loop'},
          ],
        },
        {icon: 'code', title: 'Start', text: "A build worker on the issue's branch."},
      ]}
    />
  );
}

export function ConfigScopes(): ReactNode {
  return (
    <Flow
      caption="Each layer over the one before. trustedAuthors, sensitivePaths and hotFiles add up; a project config cannot switch a feature off, turn merge on or raise a limit."
      steps={[
        {icon: 'plan', title: 'Defaults', text: "The plugin's models.json and each key's default."},
        {icon: 'person', title: 'User config', text: 'This machine, in ~/.config/cedarloom; the only home of user-only keys.'},
        {icon: 'folder', title: 'Local config', text: "The user config's repos section for one repository, yours alone."},
        {
          icon: 'shield',
          title: 'Project config',
          text: 'cedarloom.json in the repository, shared with everyone.',
          outcomes: [{kind: 'exit', when: 'a user-only key or a wrong value', to: 'Refused whole', icon: 'ban'}],
        },
      ]}
    />
  );
}

export function ImproveLoop(): ReactNode {
  return (
    <Flow
      caption="Each layer must earn its tokens: the bench keeps a change only when it solves as many tasks at no more tokens per solved task."
      steps={[
        {icon: 'text', title: 'Measure', text: "Each job records its tokens and outcome in the watcher's task records."},
        {icon: 'check', title: 'Score', text: 'Task scores from the records; rubric scores with judge on.'},
        {icon: 'search', title: 'Tune', text: '/tune proposes three changes at most; with improve on, as draft pull requests.'},
        {
          icon: 'layers',
          title: 'Bench',
          text: 'Merged tasks, run with and without the change.',
          outcomes: [
            {kind: 'back', when: 'holds, you merge it', to: 'Measure', note: 'later tasks measure it'},
            {kind: 'exit', when: 'fails the rule', to: 'Dropped', icon: 'ban'},
          ],
        },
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

// [key, name, icon]: the lane keyed you is drawn as the reader's.
type Lane = [string, string, IconName];
// [from, to, text, reply]: a reply answers the message before it and is drawn dashed. Exchange throws on an unknown lane.
type Message = [string, string, string, boolean];

function Exchange({lanes, messages, caption}: {lanes: Lane[]; messages: Message[]; caption: string}): ReactNode {
  const laneIndex = (l: string) => {
    const i = lanes.findIndex(([key]) => key === l);
    if (i < 0) throw new Error(`Exchange: no lane "${l}"`);
    return i;
  };
  const laneName = (l: string) => lanes[laneIndex(l)][1];
  return (
    <figure className={styles.figure}>
      <div className={styles.exchange} style={{'--lanes': lanes.length} as CSSProperties}>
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
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

export function BuildToMerge(): ReactNode {
  return (
    <Exchange
      caption="Build to merge, top to bottom. Dashed arrows are replies."
      lanes={[
        ['you', 'You', 'person'],
        ['watcher', 'Watcher', 'eye'],
        ['worker', 'Worker', 'code'],
      ]}
      messages={[
        ['you', 'watcher', 'the ready label on an issue', false],
        ['watcher', 'worker', 'brief, own worktree, in the configured runtime', false],
        ['worker', 'worker', 'build, fresh review subagents, open the pull request', false],
        ['worker', 'watcher', 'pull request, summary, question', true],
        ['watcher', 'watcher', 'failed check or change request: a follow-up worker', false],
        ['watcher', 'watcher', 'merge on, checks green, no sensitive path: merge', false],
        ['watcher', 'you', 'a sensitive path or a refused merge: needs-owner', false],
      ]}
    />
  );
}

export function Architecture(): ReactNode {
  return (
    <Exchange
      caption="The parts at work, top to bottom: the CLI, the watcher and the adapters on your machine, the plugin in each host session, GitHub as the queue. The CedarLoom app and the Orca panel are optional views."
      lanes={[
        ['you', 'You', 'person'],
        ['watcher', 'Watcher', 'eye'],
        ['runtime', 'Runtime', 'layers'],
        ['session', 'Session', 'bot'],
        ['github', 'GitHub', 'pr'],
      ]}
      messages={[
        ['you', 'watcher', 'cedarloom start, from the CLI', false],
        ['watcher', 'github', 'each poll: pull requests, ready issues, alerts', false],
        ['watcher', 'runtime', "the adapter's start: worktree and brief", false],
        ['runtime', 'session', 'a host headless, or in a terminal, Orca, T3 Code, Herdr or Paseo', false],
        ['session', 'session', "the plugin's hooks, skills and agents: build and review", false],
        ['session', 'github', 'push, open the pull request', false],
        ['runtime', 'watcher', "each poll: the worker's status and result", false],
        ['watcher', 'github', 'follow-ups and merges, by its rules', false],
        ['watcher', 'you', 'its state, through the CLI, the CedarLoom app or the Orca panel', false],
      ]}
    />
  );
}
