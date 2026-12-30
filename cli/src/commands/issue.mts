// cedarloom issue: files, reads and edits issues through the configured issue provider.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { REFINE_FLOW } from '@cedarloom/config/triggers';
import { isLeftAlone, modeOf, whoseWork } from '@cedarloom/shared/order';
import { repoArg, scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { forward } from '../forward.mts';
import { host, pluginScript } from '../plugin.mts';
import { run } from '../process.mts';
import { startIn } from '../repositories.mts';
import { wake } from '../wake.mts';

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

// The longest title of an idea, in characters.
const TITLE = 80;
// Files text, a rough idea, as one issue in repo: its first line, without a heading's # and cut to TITLE, the title, the whole text the
// body, without the ready check. With plan it adds the refine label, so the watcher drafts the spec, and wakes the watcher. Where the
// watcher would not start that, it files nothing; where the label fails once the issue is filed, the error says so.
async function issueIdea(repo: string, text: string, plan: boolean) {
  const body = text.replace(/\r\n?/g, '\n').trim();
  const line = Array.from((body.split('\n')[0] ?? '').replace(/^#+\s/, '').trim());
  if (!line.length) throw new Error('not filed: the first line of --idea, the title, is empty');
  const title = line.length > TITLE ? `${line.slice(0, TITLE - 3).join('').trimEnd()}...` : line.join('');
  const start = plan ? await startIn(repo, 'refine') : undefined;
  if (start) {
    const mode = modeOf(start.cfg, start.name);
    const { flow } = start.cfg.flow.triggers['refine']!, refusals = [...start.refusals];
    // As the watcher holds it (heldByMode in the plugin's packages/config/src/triggers.mts).
    if (mode !== 'active' && flow !== REFINE_FLOW) refusals.push(`${start.name} is in work mode ${mode}, which does not start ${flow}, the flow of the trigger refine: cedarloom mode ${start.name} active`);
    else if (mode === 'off' && !isLeftAlone(start.cfg, start.name)) refusals.push(`${start.name} is in work mode ${mode}: cedarloom mode ${start.name} maintain`);
    if (refusals.length) throw new Error(`${repo}: not filed, planning cannot start:\n${refusals.join('\n')}`);
  }
  const link = await host<string>('issues', 'create', repo, repo, title, [], body);
  console.log(link);
  if (!start) return;
  const { cfg, name } = start, label = cfg.labels.refine, n = /\/(\d+)\/?$/.exec(link)?.[1];
  try {
    if (n === undefined) throw new Error('its link names no issue number');
    await host('issues', 'addLabel', name, name, Number(n), label);
  } catch (e) {
    throw new Error(`${link}: filed but unplanned, the label ${label} was not added: ${(e as Error).message}\nto plan it, add the label; the same command again would file a second issue`, { cause: e });
  }
  console.log(`${name}#${n}: labelled ${label}`);
  if (whoseWork(cfg, name) === 'mine') console.log(`whoseWork is mine for ${name}: your watcher plans the issue once it is assigned to its login`);
  wake();
}

const NEW = 'issue new <owner/repo> <file> | issue new <owner/repo> --idea <text> [--plan]';
// issue's arguments: new <owner/repo> <file>, new <owner/repo> --idea <text> [--plan], or view|edit|split|block forwarded to the plugin's packages/providers/src/tracker/issue.mts.
function issueArgs(args: string[]): Issue {
  const [sub, ...rest] = args;
  if (sub === 'new') {
    const s = scan(rest, { idea: { value: 'text' }, plan: {} }, NEW, { max: 2 });
    const [repo, file] = s.positionals, idea = s.one('idea');
    if ((file === undefined) === (idea === undefined) || (s.has('plan') && idea === undefined)) throw new Usage(NEW);
    return idea === undefined ? { name: 'issue new', repo: repoArg(repo), file: resolve(file!) } : { name: 'issue new', repo: repoArg(repo), idea, plan: s.has('plan') };
  }
  if (sub && ['view', 'edit', 'split', 'block'].includes(sub)) {
    if (!rest.length) throw new Usage(`issue ${sub}: missing arguments`);
    return { name: 'issue', args: [sub, ...rest] };
  }
  throw new Usage(`${NEW} | issue view <ref> [--json] | issue edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]... [--milestone <name> | --clear-milestone] [--json] | issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json] | issue block <ref> <blocker> [--remove] [--json]`);
}

type Issue = { name: 'issue new'; repo: string; file: string } | { name: 'issue new'; repo: string; idea: string; plan: boolean } | { name: 'issue'; args: string[] };
export default command({
  help: { order: 190, text: `  issue new <owner/repo> <file>    file an issue: the file's first line the title, the rest the body, which must pass the ready
                                   check of a spec; prints the issue's link, else the failures, and files nothing
  issue new <owner/repo> --idea <text> [--plan]
                                   file a rough idea without that check: its first line, shortened, the title, the whole text the body;
                                   --plan adds the refine label and wakes the watcher, which drafts the spec, or files nothing where it would not
  issue view <ref> [--json]        read an issue, its comments and blockers through the configured IssueProvider
  issue edit <ref> [--title <text>] [--body <text> | --body-file <file>] [--add-label <name>]... [--remove-label <name>]...
             [--milestone <name> | --clear-milestone] [--json]
                                   edit an issue's title, body, labels or milestone through the configured IssueProvider
  issue split <ref> <file>... [--chain] [--block-parent] [--label <name>]... [--json]
                                   create split issues from draft files and optionally add blocked-by edges through the configured IssueProvider
  issue block <ref> <blocker> [--remove] [--json]
                                   add or remove a blocked-by dependency on an issue through the configured IssueProvider` },
  parse: issueArgs,
  run: (c) => {
    if (c.name === 'issue') return forward(pluginScript('packages/providers/src/tracker/issue.mts'), c.args);
    return 'idea' in c ? issueIdea(c.repo, c.idea, c.plan) : issueNew(c.repo, c.file);
  },
  action: (c) => (c.name === 'issue new' ? { command: c.name, target: c.repo } : undefined),
});
