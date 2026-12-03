import type { ReactNode } from 'react';
import Link from '@docusaurus/Link';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import Layout from '@theme/Layout';
import styles from './index.module.css';

const plugin = `/plugin marketplace add CedarLoom/cedarloom#stable
/plugin install cl-workflow@cedarloom`;

const check = `cd my-project
npx @cedarloom/cli doctor`;

const open = `npx @cedarloom/app`;

const global = `npm i -g @cedarloom/cli @cedarloom/app`;

function Install(): ReactNode {
  return (
    <section className={styles.section}>
      <Heading as="h2" id="install">
        Install
      </Heading>
      <p>You need Git and Node.js 22 (22.18 or later) or Node.js 24.3 or later.</p>
      <ol className={styles.steps}>
        <li>
          Add the <Link href="https://cedarloom.github.io/cedarloom/">cl-workflow plugin</Link>, if Claude Code does not
          have it yet. Type these two lines into the Claude Code prompt, not into your terminal:
          <CodeBlock language="text">{plugin}</CodeBlock>
          <code>/plugin install</code> opens a panel: pick a scope there, such as the project, and the plugin installs.
        </li>
        <li>
          In the folder of your project, a Git repository, check that everything is in place. Each line says{' '}
          <code>pass</code>, <code>warn</code>, <code>fail</code> or <code>skipped</code>. After the lines,{' '}
          <code>doctor</code> prints notes, such as what to fix after a <code>warn</code> or <code>fail</code>.
          <CodeBlock language="bash">{check}</CodeBlock>
        </li>
        <li>
          See your project's checks, runs and workflows in your browser. The command opens a page on your computer and
          runs until you press Ctrl+C.
          <CodeBlock language="bash">{open}</CodeBlock>
        </li>
      </ol>
      <p>
        To run the commands by their short names, <code>cedarloom</code>, <code>cloom</code> and{' '}
        <code>cedarloom-app</code>, install them once:
      </p>
      <CodeBlock language="bash">{global}</CodeBlock>
      <p>
        <Link to="/getting-started">Getting started</Link> walks through the main tasks with the commands and what they
        print.
      </p>
    </section>
  );
}

function Next(): ReactNode {
  return (
    <section className={styles.section}>
      <Heading as="h2">What happens next</Heading>
      <ul className={styles.steps}>
        <li>
          A command that changes files first prints a plan: the files it would create, replace or delete. It changes
          nothing until you run the same command again with <code>--yes</code>. One exception: before its plan, a
          command that changes the project settles a step that a crashed run left half done, to the state the run's
          journal records, also without <code>--yes</code>.
        </li>
        <li>
          Each applied plan is saved as a run. <code>cedarloom runs list</code> shows the runs, and{' '}
          <code>cedarloom undo</code> takes one back.
        </li>
        <li>
          A workflow you copy, such as with <code>cedarloom workflows new careful --from full</code>, becomes a skill of
          the project: you start it in Claude Code with <code>/careful</code>.
        </li>
        <li>
          <Link to="/cli">Command line</Link>: <code>cedarloom</code> (or <code>cloom</code>) lists, copies, checks and
          edits workflows, and lists and undoes runs.
        </li>
        <li>
          <Link to="/web-ui">Web UI</Link>: <code>cedarloom-app</code> starts a server on your computer that shows the
          checks, the runs and the workflows in your browser.
        </li>
      </ul>
    </section>
  );
}

export default function Home(): ReactNode {
  return (
    <Layout description="See and change the workflows of the cl-workflow plugin for Claude Code in your project, with a plan before each change and an undo after it.">
      <header className={styles.hero}>
        <div className="container">
          <Heading as="h1">CedarLoom app</Heading>
          <p className={styles.lead}>
            See and change the workflows of the cl-workflow plugin in your project: the steps{' '}
            <Link href="https://code.claude.com/docs/en/overview">Claude Code</Link>, Anthropic's coding assistant,
            takes for a task, such as plan, build, test and review. It is for people who use that plugin and want a
            workflow of their own, for example one without the security review step.
          </p>
          <div className={styles.actions}>
            <Link className="button button--primary button--lg" to="#install">
              Install
            </Link>
            <Link className="button button--secondary button--lg" to="/cli">
              Commands
            </Link>
          </div>
        </div>
      </header>
      <main className="container">
        <Install />
        <Next />
      </main>
    </Layout>
  );
}
