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
    text: 'Sizes each task. Before the first edit the agent picks the kind (software change, docs pass, research) and the depth (quick, standard, deep), then runs the planning, test, review and verify steps that depth needs.',
    commands: ['/cl-workflow:dev', '/cl-workflow:plan', '/cl-workflow:away'],
  },
  {
    name: 'cl-repo',
    icon: 'folder',
    text: "Sets up and maintains a repository for agents: agent instructions, the dev container, the project bot's policy, maintenance passes and audits. Each change is a plan item you approve first.",
    commands: ['/cl-repo:setup', '/cl-repo:maintain', '/cl-repo:audit'],
  },
  {
    name: 'cl-orchestration',
    icon: 'layers',
    text: "Works a repository's labeled issues through its project bot: a build chat per issue that reviews its change with fresh subagents, an approval only of a head that review cleared, and a merge only where the repository's written policy allows.",
    commands: ['/cl-orchestration:coordinate'],
  },
  {
    name: 'cl-skills',
    icon: 'tag',
    text: 'Single-purpose skills you start yourself. Each works with no other CedarLoom plugin installed; the bundle leaves this plugin out, so install it by name.',
    commands: ['/cl-skills:diagnose', '/cl-skills:e2e', '/cl-skills:grill', '/cl-skills:slice', '/cl-skills:zoom-out'],
  },
];

const install = `/plugin marketplace add CedarLoom/cedarloom#stable
/plugin install cedarloom@cedarloom`;

export default function Home(): ReactNode {
  return (
    <Layout description="CedarLoom gives Claude Code a workflow sized to the risk of each task, sets up repositories for agents and has a project bot per repository work its issues.">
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
            CedarLoom gives Claude Code a workflow: it sizes the planning, checks and review of each task to its risk,
            sets up and maintains your repositories for agents, and has a project bot per repository work its labeled
            issues.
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
          <Heading as="h2">The plugins</Heading>
          <p>
            They install from a marketplace one by one, or the first three together as the <code>cedarloom</code>
            bundle. There is no app or package to run.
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
          <Heading as="h2" id="install">
            Install
          </Heading>
          <p>In a Claude Code session, add the marketplace on its stable branch and install the bundle:</p>
          <CodeBlock language="text">{install}</CodeBlock>
          <p>
            Then run <code>/reload-plugins</code> and type <code>/cl-workflow:</code> to see the commands.
          </p>
          <p>
            You need Claude Code 2.1.330 or later, Node.js on the PATH, Git and the GitHub CLI; the project bots also
            need Orca. <Link to="/reference#install">Get started</Link> covers Codex, single plugins and updates.
          </p>
        </section>
        <section className={styles.section}>
          <Heading as="h2">First steps</Heading>
          <ol className={styles.steps}>
            <li>
              Once per repository, run <code>/cl-repo:setup</code> and set up the project bots it offers in Orca.
            </li>
            <li>Per task, describe it. The workflow picks the depth and the checks.</li>
            <li>
              Per issue, add the start label (<code>cl:ready-for-agent</code> by default) and the project bot picks it. It runs the{' '}
              <Link to="/lifecycle">lifecycle</Link> up to the merge; releases stay yours.
            </li>
          </ol>
        </section>
        <section className={styles.section}>
          <Heading as="h2">How an issue moves</Heading>
          <p>
            With <code>cl-orchestration</code>, the project bot takes a labeled issue from card to merge. You choose the
            work and release.
          </p>
          <Lifecycle />
        </section>
      </main>
    </Layout>
  );
}
