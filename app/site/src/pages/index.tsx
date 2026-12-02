import type { ReactNode } from 'react';
import Link from '@docusaurus/Link';
import CodeBlock from '@theme/CodeBlock';
import Heading from '@theme/Heading';
import Layout from '@theme/Layout';
import styles from './index.module.css';

const build = `git clone https://github.com/CedarLoom/app.git
cd app
pnpm install --frozen-lockfile --ignore-scripts
pnpm run build`;

const names = `CEDARLOOM_APP="$PWD"
alias cedarloom='node "$CEDARLOOM_APP/packages/cli/bin/cedarloom.js"'
alias cloom='node "$CEDARLOOM_APP/packages/cli/bin/cedarloom.js"'
alias cedarloom-app='node "$CEDARLOOM_APP/packages/app/bin/cedarloom-app.js"'`;

const check = `cd ../my-project
cedarloom doctor`;

const open = `cedarloom-app`;

function Install(): ReactNode {
  return (
    <section className={styles.section}>
      <Heading as="h2" id="install">
        Install
      </Heading>
      <p>The app runs from a clone of its repository. You need:</p>
      <ul>
        <li>Node.js 26, pnpm 12 and Git</li>
        <li>
          the <Link href="https://cedarloom.github.io/cedarloom/">cl-workflow plugin</Link>, installed for the project
          you configure
        </li>
      </ul>
      <ol className={styles.steps}>
        <li>
          Clone and build the app.
          <CodeBlock language="bash">{build}</CodeBlock>
        </li>
        <li>
          Make the commands available by name: in bash or zsh, still in the <code>app</code> folder, run the lines
          below. To keep them, add them to <code>~/.zshrc</code>, or to <code>~/.bashrc</code> for bash (a bash login
          shell reads it only when its login file, such as <code>~/.bash_profile</code> or <code>~/.profile</code>,
          sources it), with the first line replaced by what <code>printf 'CEDARLOOM_APP=%q\n' "$PWD"</code> prints
          there.<CodeBlock language="bash">{names}</CodeBlock>
        </li>
        <li>
          In the folder of your project, check that everything is in place. The path fits a clone next to the project.
          <CodeBlock language="bash">{check}</CodeBlock>
        </li>
        <li>
          Open the web UI, or go on with the command line.
          <CodeBlock language="bash">{open}</CodeBlock>
        </li>
      </ol>
      <p>
        <Link to="/getting-started">Getting started</Link> walks through the main tasks with the commands and what they
        show.
      </p>
    </section>
  );
}

export default function Home(): ReactNode {
  return (
    <Layout description="The CedarLoom app designs, checks and writes the workflow definitions of a project for the CedarLoom Claude Code plugins, through a command line and a local web UI.">
      <header className={styles.hero}>
        <div className="container">
          <Heading as="h1">CedarLoom app</Heading>
          <p className={styles.lead}>
            The CedarLoom app designs, checks and writes the workflow definitions of your project for the CedarLoom
            Claude Code plugins, through a command line and a local web UI. Every change is shown as a plan before it is
            applied and can be undone.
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
        <section className={styles.section}>
          <Heading as="h2">Command line or web UI</Heading>
          <ul className={styles.steps}>
            <li>
              <Link to="/cli">Command line</Link>: <code>cedarloom</code> (or <code>cloom</code>) lists, shows, checks,
              edits and generates workflow definitions, and lists and undoes runs.
            </li>
            <li>
              <Link to="/web-ui">Web UI</Link>: <code>cedarloom-app</code> starts a server on your computer and shows
              the checks, the runs and the workflow definitions in your browser.
            </li>
          </ul>
        </section>
      </main>
    </Layout>
  );
}
