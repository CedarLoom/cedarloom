import type { ReactNode } from 'react';
import Link from '@docusaurus/Link';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import Layout from '@theme/Layout';
import styles from './index.module.css';

const plugin = `/plugin marketplace add CedarLoom/cedarloom#stable
/plugin install cl-workflow@cedarloom`;

const open = `cd my-project
npx @cedarloom/app`;

const global = `npm i -g @cedarloom/app`;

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
          In the folder of your project, a Git repository, see its checks, runs and workflows in your browser. The
          command opens a page on your computer and runs until you press Ctrl+C.
          <CodeBlock language="bash">{open}</CodeBlock>
        </li>
      </ol>
      <p>
        To run the app by its short name, <code>cedarloom-app</code>, install it once:
      </p>
      <CodeBlock language="bash">{global}</CodeBlock>
      <p>
        <Link to="/getting-started">Getting started</Link> walks through the checks and the views.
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
          <Link to="/web-ui">Web UI</Link>: <code>cedarloom-app</code> starts a server on your computer that shows the
          checks, the runs and the workflows in your browser.
        </li>
        <li>
          <Link href="https://github.com/CedarLoom/cedarloom/tree/main/cli">Command line</Link>: <code>cedarloom</code>{' '}
          copies, edits and switches off workflows and undoes runs.
        </li>
      </ul>
    </section>
  );
}

export default function Home(): ReactNode {
  return (
    <Layout description="See the workflows of the cl-workflow plugin for Claude Code in your project, with its checks and the runs that changed them.">
      <header className={styles.hero}>
        <div className="container">
          <Heading as="h1">CedarLoom app</Heading>
          <p className={styles.lead}>
            See the workflows of the cl-workflow plugin in your project in your browser: the steps{' '}
            <Link href="https://code.claude.com/docs/en/overview">Claude Code</Link>, Anthropic's coding assistant,
            takes for a task, such as plan, build, test and review. It is for people who use that plugin and want a
            workflow of their own, for example one without the security review step.
          </p>
          <div className={styles.actions}>
            <Link className="button button--primary button--lg" to="#install">
              Install
            </Link>
            <Link className="button button--secondary button--lg" to="/web-ui">
              Web UI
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
