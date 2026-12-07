import type {ReactNode} from 'react';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import Layout from '@theme/Layout';
import ThemedImage from '@theme/ThemedImage';
import {Lifecycle} from '../components/Diagrams';
import Icon, {type IconName} from '../components/Icon';
import styles from './index.module.css';

type FeatureCard = {name: string; icon: IconName; text: string; commands: string[]};

const features: FeatureCard[] = [
  {
    name: 'Workflow',
    icon: 'plan',
    text: 'Decides before the first edit how much planning, testing and review a task needs, then runs those steps. Also stops Claude Code from merging pull requests, publishing releases and changing GitHub settings through gh.',
    commands: ['/spec', '/away'],
  },
  {
    name: 'Repository',
    icon: 'folder',
    text: 'Prepares a repository for agents: instructions, a dev container, audits of docs and code. Each change is a plan item you approve first.',
    commands: ['/setup', '/maintain', '/audit'],
  },
  {
    name: 'Orchestration',
    icon: 'layers',
    text: 'Optional. A coordinator session starts one worker per GitHub issue. A watcher follows up on their pull requests and merges only where your settings allow.',
    commands: ['/coordinate'],
  },
  {
    name: 'Rules',
    icon: 'tag',
    text: 'Adds the working rules to every session. Switched by features.rules in cedarloom.json.',
    commands: [],
  },
];

const install = `/plugin marketplace add CedarLoom/cedarloom#stable
/plugin install cedarloom@cedarloom`;

export default function Home(): ReactNode {
  return (
    <Layout description="CedarLoom makes Claude Code plan, test and review its own work, with more checks for a risky task than for a small one.">
      <header className={styles.hero}>
        <div className="container">
          <Heading as="h1" className={styles.title}>
            <ThemedImage
              className={styles.wordmark}
              alt="CedarLoom"
              sources={{light: useBaseUrl('/cedarloom-light.svg'), dark: useBaseUrl('/cedarloom-dark.svg')}}
            />
          </Heading>
          <p className={styles.lead}>
            CedarLoom makes Claude Code plan, test and review its own work before it hands a change to you. A risky
            task gets more checks than a small one. It is for developers who use Claude Code on GitHub
            repositories.
          </p>
          <div className={styles.actions}>
            <Link className="button button--primary button--lg" to="#install">
              Install
            </Link>
            <Link className="button button--secondary button--lg" to="/concepts">
              How it works
            </Link>
          </div>
        </div>
      </header>
      <main className={`container ${styles.main}`}>
        <section className={styles.section}>
          <Heading as="h2" id="install">
            Install
          </Heading>
          <p>
            You need Claude Code 2.1.330 or later, Node.js 22.18.0 or later in the 22 line, or 24.3.0 or later, Git and the GitHub CLI.
            CedarLoom is one plugin; there is no separate app to run.
          </p>
          <p>
            Tested on: the <code>cedarloom</code> plugin runs its tests on Linux and macOS with Node.js 22. Windows is
            untested.
          </p>
          <ol className={styles.steps}>
            <li>
              Start Claude Code in any project and type these two lines at its prompt, one at a time:
              <CodeBlock language="text">{install}</CodeBlock>
            </li>
            <li>
              Run <code>/reload-plugins</code>, or start a new session. Type <code>/cedarloom:</code> to see the new
              commands.
            </li>
            <li>
              Ask for a change as you normally would, for example <code>Fix the broken link in the README</code>.
            </li>
            <li>
              Optional, once per repository: run <code>/cedarloom:setup</code>. It proposes CedarLoom's settings, agent
              instructions and a dev container for the repository, and changes nothing until you approve.
            </li>
          </ol>
          <p>
            Codex, updates and the full requirements: <Link to="/reference#install">Get started</Link>.
          </p>
        </section>
        <section className={styles.section}>
          <Heading as="h2">What happens next</Heading>
          <p>
            Before Claude edits anything, it decides what a mistake could break (the risk class) and writes one line
            you can check, such as <code>Risk: elevated (dependency major)</code>:
          </p>
          <ul>
            <li>
              <strong>routine</strong> and <strong>elevated</strong>: build, one review, one fix, then the pull request
              and its checks until it is merged or handed off.
            </li>
            <li>
              <strong>critical</strong>, such as security, data or anything that cannot be undone: a spec with a spec
              check, up to 2 review rounds and a security pass.
            </li>
          </ul>
          <p>
            At the end you get a report with each check and its result. Releases stay with you on GitHub, and so do merges unless you turn them on for the optional watcher.
          </p>
        </section>
        <section className={styles.section}>
          <Heading as="h2">What the plugin holds</Heading>
          <p>
            The one <code>cedarloom</code> plugin holds all four parts. The <code>features</code> block in <code>cedarloom.json</code> switches its hooks.
          </p>
          <div className={styles.cards}>
            {features.map((p) => (
              <article key={p.name} className={styles.card}>
                <Heading as="h3" className={styles.cardTitle}>
                  <span className={styles.cardIcon}>
                    <Icon name={p.icon} />
                  </span>
                  {p.name}
                </Heading>
                <p>{p.text}</p>
                {p.commands.length > 0 && (
                  <ul className={styles.commands}>
                    {p.commands.map((c) => (
                      <li key={c}>
                        <code>{c}</code>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
          </div>
        </section>
        <section className={styles.section}>
          <Heading as="h2">Optional: workers for your issues</Heading>
          <p>
            With the orchestration part, run <code>/cedarloom:coordinate &lt;path&gt; &lt;issues or goal&gt;</code>.
            It starts one worker per issue, and each carries its issue to a reviewed pull request. The watcher follows
            up and merges by its rules. You pick the work and do the releases. Each step:{' '}
            <Link to="/lifecycle">Lifecycle</Link>.
          </p>
          <Lifecycle />
        </section>
      </main>
    </Layout>
  );
}
