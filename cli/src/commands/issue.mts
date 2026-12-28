// cedarloom issue: files, reads and edits issues through the configured issue provider.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { repoArg, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { host, pluginScript } from '../plugin.mts';
import { run } from '../process.mts';

// Files one issue in repo from file: its first line, without a heading's #, the title, the lines after it the body, and prints its
// link. The body must pass the plugin's ready check of an issue (text.mts ready), else the command prints the failures and files
// nothing. The issue gets no label: cedarloom ready adds the ready label, and no command adds cl:removal-ok, which the guard keeps
// from every session.
async function issueNew(repo: string, file: string) {
  const [first = '', ...rest] = readFileSync(file, 'utf8').replace(/\r\n?/g, '\n').split('\n');
  const title = first.replace(/^#+\s/, '').trim();
  if (!title) throw new Error(`${file}: not filed, its first line, the title, is empty`);
  const body = rest.join('\n').replace(/^\s*\n/, '').trimEnd();
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-issue-'));
  try {
    writeFileSync(join(folder, 'body.md'), body);
    const checked = run(process.execPath, [pluginScript('skills/workflow/scripts/text.mts'), 'ready', join(folder, 'body.md')]);
    if (checked.status !== 0) throw new Error(`${file}: not filed, the body fails the ready check:\n${checked.stderr}`);
  } finally { rmSync(folder, { recursive: true, force: true }); }
  console.log(await host<string>('issues', 'create', repo, repo, title, [], body));
}

// issue's arguments: new <owner/repo> <file>, or view|edit|split|block forwarded to the plugin's packages/providers/src/tracker/issue.mts.
function issueArgs(args: string[]): Issue {
  const [sub, ...rest] = args;
  if (sub === 'new') {
    if (rest.length !== 2 || !rest[1]) throw new Usage('issue new <owner/repo> <file>');
    return { name: 'issue new', repo: repoArg(rest[0]), file: resolve(rest[1]) };
  }
  if (sub && ['view', 'edit', 'split', 'block'].includes(sub)) {
    if (!rest.length) throw new Usage(`issue ${sub}: missing arguments`);
    return { name: 'issue', args: [sub, ...rest] };
  }
  throw new Usage('issue new <owner/repo> <file> | issue view <ref> [--json] | issue edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]... [--milestone <name> | --clear-milestone] [--json] | issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json] | issue block <ref> <blocker> [--remove] [--json]');
}

type Issue = { name: 'issue new'; repo: string; file: string } | { name: 'issue'; args: string[] };
export default command({
  help: { order: 190, text: `  issue new <owner/repo> <file>    file an issue: the file's first line the title, the rest the body, which must pass the ready
                                   check of a spec; prints the issue's link, else the failures, and files nothing
  issue view <ref> [--json]        read an issue, its comments and blockers through the configured IssueProvider
  issue edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]...
             [--milestone <name> | --clear-milestone] [--json]
                                   edit an issue's title, body, labels or milestone through the configured IssueProvider
  issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]
                                   create split issues from draft files and optionally add blocked-by edges through the configured IssueProvider
  issue block <ref> <blocker> [--remove] [--json]
                                   add or remove a blocked-by dependency on an issue through the configured IssueProvider` },
  parse: issueArgs,
  run: (c) => (c.name === 'issue new' ? issueNew(c.repo, c.file) : forward(pluginScript('packages/providers/src/tracker/issue.mts'), c.args)),
  action: (c) => (c.name === 'issue new' ? { command: c.name, target: c.repo } : undefined),
});
