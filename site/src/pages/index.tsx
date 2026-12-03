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

type PluginCard = {name: string; icon: IconName; text: string; commands: string[]};

const plugins: PluginCard[] = [
  {
    name: 'cl-workflow',
    icon: 'plan',
    text: 'Decides before the first edit how much planning, testing and review a task needs, then runs those steps. Also stops Claude Code from merging, releasing or pushing to your main branch.',
    commands: ['/cl-workflow:plan', '/cl-workflow:away'],
  },
  {
    name: 'cl-repo',
    icon: 'folder',
    text: 'Prepares a repository for agents: instructions, a dev container, audits of docs and code. Each change is a plan item you approve first.',
    commands: ['/cl-repo:setup', '/cl-repo:maintain', '/cl-repo:audit'],
  },
  {
    name: 'cl-orchestration',
    icon: 'layers',
    text: 'Optional. A project bot that works your labeled GitHub issues in Orca and has fresh review subagents check each change. It approves what the review cleared and merges only where your settings allow.',
    commands: ['/cl-orchestration:coordinate'],
  },
  {
    name: 'cl-skills',
    icon: 'tag',
    text: 'Commands you start yourself, such as finding the cause of a bug or testing a flow in the browser. Each works on its own. The bundle installs it too.',
    commands: ['/cl-skills:diagnose', '/cl-skills:e2e', '/cl-skills:grill', '/cl-skills:slice', '/cl-skills:zoom-out'],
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
            CedarLoom is a set of plugins; there is no separate app to run.
          </p>
          <ol className={styles.steps}>
            <li>
              Start Claude Code in any project and type these two lines at its prompt, one at a time:
              <CodeBlock language="text">{install}</CodeBlock>
            </li>
            <li>
              Run <code>/reload-plugins</code>, or start a new session. Type <code>/cl-workflow:</code> to see the new
              commands.
            </li>
            <li>
              Ask for a change as you normally would, for example <code>Fix the broken link in the README</code>.
            </li>
            <li>
              Optional, once per repository: run <code>/cl-repo:setup</code>. It proposes agent instructions and a dev
              container for the repository, and changes nothing until you approve.
            </li>
          </ol>
          <p>
            Codex, single plugins, updates and the full requirements: <Link to="/reference#install">Get started</Link>.
          </p>
        </section>
        <section className={styles.section}>
          <Heading as="h2">What happens next</Heading>
          <p>
            Before Claude edits anything, it decides how much checking the task needs (its depth) and writes one line
            you can check, such as <code>Depth: standard (bug)</code>:
          </p>
          <ul>
            <li>
              <strong>quick</strong>, a one-sentence change: edit, run the checks, commit.
            </li>
            <li>
              <strong>standard</strong>, one behavior or a bug: plan, run the tests, one review before the push.
            </li>
            <li>
              <strong>deep</strong>, a new feature or anything risky: a detailed plan, then build and review in
              rounds.
            </li>
          </ul>
          <p>
            At the end you get a report with each check and its result. Releases stay with you on GitHub, and so do merges unless you set up the optional project bot.
          </p>
        </section>
        <section className={styles.section}>
          <Heading as="h2">The plugins</Heading>
          <p>
            The <code>cedarloom</code> bundle installs all four. You can also install them one by one.
          </p>
          <div className={styles.cards}>
            {plugins.map((p) => (
              <article key={p.name} className={styles.card}>
                <Heading as="h3" className={styles.cardTitle}>
                  <span className={styles.cardIcon}>
                    <Icon name={p.icon} />
                  </span>
                  <code>{p.name}</code>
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
          <Heading as="h2">Optional: let a bot work your issues</Heading>
          <p>
            With <code>cl-orchestration</code> and <a href="https://github.com/stablyai/orca">Orca</a>, an app that
            runs many agent sessions, a project bot works your GitHub issues. It takes each issue you label{' '}
            <code>cl:ready-for-agent</code> and carries it to a reviewed pull request. You pick the work and do the releases. Setup:{' '}
            <Link to="/reference#let-a-bot-work-your-issues-optional">Get started</Link>. Each step:{' '}
            <Link to="/lifecycle">Lifecycle</Link>.
          </p>
          <Lifecycle />
        </section>
      </main>
    </Layout>
  );
}
