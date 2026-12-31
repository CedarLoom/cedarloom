import {
  type GuardList,
  type SettingsRead,
  settingFields,
  type TaskNames,
  type WatcherOverview,
} from '@cedarloom/core';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { CircleDot, FolderGit2, GitPullRequest, Inbox, KeyRound, ShieldCheck, Workflow } from 'lucide-react';
import { type Outcome, outcomeOf } from './action.tsx';
import type { Api } from './api.ts';
import { useAttention } from './attention.tsx';
import { restartText, type Updated, updateCli } from './cli-update.tsx';
import type { PaletteCommand } from './command-palette.ts';
import { configKey } from './config-clone.ts';
import { type Links, ownerOf, shortRepoOf, useLinks } from './github-page.ts';
import { type InboxPick, inboxRows } from './inbox-rows.ts';
import { keyOf, layerOf } from './guard-pane.tsx';
import { dataOf, useAnswer } from './load.tsx';
import { jobKind } from './starts.tsx';
import { REREAD_MS } from './palette-actions.tsx';
import { text } from './message.ts';
import { attentionFix } from './row-actions.ts';
import type { WatchedRepos } from './watched-repos.ts';
import { settingIn } from './settings-topics.ts';

// The Inbox rows Suggested shows first, problems before warnings.
const NEEDED = 3;

type Jobs = WatcherOverview['inProgress'];

const groupOf = (group: 'projects' | 'pulls' | 'issues' | 'jobs' | 'keys' | 'rules' | 'inbox'): string =>
  text('ui.palette.group', { group });

const taskHref = (links: Links, repo: string, number: number, pr: number | null): string | undefined =>
  links.page(repo, number, pr === null ? 'issue' : 'pullRequest') ?? undefined;

// The pull request of each task, else its issue, once each, with the title a running job gives it; each opens on its host, where known.
const taskEntries = (tasks: TaskNames['tasks'], jobs: Jobs, links: Links): PaletteCommand[] => {
  const titles = new Map<string, string>(
    jobs.flatMap(({ repo, numbers, titles: named }) =>
      numbers.map((number, at): [string, string] => [`${repo}#${String(number)}`, named[at] ?? '']),
    ),
  );
  const seen = new Map<string, PaletteCommand>();
  for (const { repo, issue, pr, outcome } of tasks) {
    const number = pr ?? issue;
    const ref = `${repo}#${String(number)}`;
    if (number === null || seen.has(ref)) continue;
    const title = titles.get(ref) ?? '';
    seen.set(ref, {
      id: `item:${ref}`,
      label: title === '' ? ref : `${ref} ${title}`,
      group: groupOf(pr === null ? 'issues' : 'pulls'),
      kind: 'issue',
      keywords: outcome ?? undefined,
      icon: pr === null ? <CircleDot size={16} aria-hidden /> : <GitPullRequest size={16} aria-hidden />,
      href: taskHref(links, repo, number, pr),
    });
  }
  return [...seen.values()];
};

// Each running job by its title, found by its id, repository and status too; it opens its pull request or issue.
const jobEntries = (jobs: Jobs, links: Links): PaletteCommand[] =>
  jobs.flatMap((running) => {
    const { job, repo, numbers, titles, status } = running;
    const [number] = numbers;
    if (number === undefined) return [];
    return [
      {
        id: `job:${job}`,
        label: `${titles[0] ?? job} (${repo}#${String(number)})`,
        group: groupOf('jobs'),
        kind: 'item' as const,
        keywords: `${job} ${status}`,
        icon: <Workflow size={16} aria-hidden />,
        href: links.page(repo, number, jobKind(running, 0)) ?? undefined,
      },
    ];
  });

// Each setting of the user config and of host.json, found by its title and key, which opens its row in Settings.
const keyEntries = (read: SettingsRead | null, open: (key: string) => void): PaletteCommand[] => {
  if (read === null) return [];
  const fields = [...settingFields(read, 'user'), ...settingFields(read, 'host')];
  const titles = new Map(fields.map(({ path, node }) => [path.join('.'), node.title]));
  return [...titles].map(([key, title]) => ({
    id: `key:${key}`,
    label: title === undefined ? key : `${title} (${key})`,
    group: groupOf('keys'),
    kind: 'item' as const,
    icon: <KeyRound size={16} aria-hidden />,
    navigates: true,
    run: () => open(key),
  }));
};

// Each rule of the guard, found by its id and what it stops; it opens in Settings. Two own rules may have one id.
const ruleEntries = (guard: GuardList | null, open: (rule: GuardList['rules'][number]) => void): PaletteCommand[] =>
  (guard?.rules ?? []).map((rule) => ({
    id: `rule:${keyOf(rule)}`,
    label: `${rule.id}: ${rule.description}`,
    group: groupOf('rules'),
    kind: 'item' as const,
    icon: <ShieldCheck size={16} aria-hidden />,
    navigates: true,
    run: () => open(rule),
  }));

// What an update shows in the palette: its output and the restart that follows it, or why it failed. A restart under way
// names the step to start the app by hand, since the palette may close before the restart ends.
const outcomeOfUpdate = (updated: Updated): Outcome => {
  // The palette has no room for the changes: it says where they show and take the yes.
  if ('rewrite' in updated) return { failed: `${updated.failed}. ${text('ui.migrate.elsewhere')}` };
  if ('failed' in updated) return { failed: updated.failed };
  if (!('restart' in updated)) return { shown: updated.output };
  const { restart } = updated;
  const note =
    restart.kind === 'restarting'
      ? text('ui.palette.restarting', { version: restart.version, step: restart.step })
      : restartText(restart);
  return { shown: `${updated.output}\n${note}` };
};

// An Inbox row in the palette: it opens its owner link, confirms and sends its CLI fix or the update in place, else shows it
// in the Inbox.
const inboxEntry = (
  { group, item }: ReturnType<typeof inboxRows>[number],
  reads: Parameters<typeof attentionFix>[1],
  { client, queries, links }: { client: Api; queries: QueryClient; links: Links },
  show: (group: InboxPick | undefined) => void,
): PaletteCommand => {
  const command: PaletteCommand = {
    id: `inbox:${item.code}:${JSON.stringify(item.params)}`,
    label: text(item.code, item.params),
    group: groupOf('inbox'),
    kind: 'item',
    ephemeral: true,
    icon: <Inbox size={16} aria-hidden />,
  };
  const fix = attentionFix(item, reads, links);
  if (fix?.kind === 'owner') command.href = fix.url;
  else if (fix?.kind === 'cli') {
    const body = fix.fix;
    command.send = {
      ask: text('ui.palette.fix-ask', { action: text('ui.fix.cli', { label: fix.label }) }),
      run: () =>
        outcomeOf(
          () => client.POST('/api/fix', { body }),
          ({ output }) => output,
        ),
    };
  } else if (fix?.kind === 'update') {
    // As Update CedarLoom: an update that leaves the app at another version restarts it, and the page follows.
    command.send = {
      ask: text('ui.palette.fix-ask', { action: text('ui.cli.update') }),
      run: async (shown) =>
        outcomeOfUpdate(await updateCli(client, queries, (updated) => shown(outcomeOfUpdate(updated)))),
    };
  } else {
    command.navigates = true;
    command.run = () => show(group === 'problems' ? group : undefined);
  }
  return command;
};

// Each watched repository in the Projects group, sorted alphabetically; picking one opens it there.
const projectEntries = (watched: WatchedRepos, open: (repo: string) => void): PaletteCommand[] =>
  (dataOf(watched.answered)?.repos ?? [])
    .map(({ repo }) => repo)
    .toSorted((a, b) => a.localeCompare(b))
    .map((repo) => ({
      id: `project:${repo}`,
      label: repo,
      group: groupOf('projects'),
      kind: 'item' as const,
      icon: <FolderGit2 size={16} aria-hidden />,
      navigates: true,
      run: () => open(repo),
    }));

/**
 * The palette's entities, read while it is open: watched projects, pull requests and issues of the tasks, running jobs,
 * settings keys, the guard's rules and the Inbox's rows, each Inbox row doing what its own action does there; and the first Inbox rows,
 * which need the owner now.
 */
export const usePaletteEntities = (
  client: Api,
  watched: WatchedRepos,
  opened: boolean,
): { projects: PaletteCommand[]; entities: PaletteCommand[]; needed: PaletteCommand[] } => {
  const navigate = useNavigate();
  const queries = useQueryClient();
  const links = useLinks();
  // While open, the Inbox's own reads, so its rows and checks are those the Inbox shows.
  const attention = useAttention(client, opened);
  const { reads } = attention;
  const settings = dataOf(
    useAnswer(configKey('settings', undefined), opened ? () => client.GET('/api/settings') : null, REREAD_MS).answered,
  );
  // The list of the Guards page under its key.
  const guard = dataOf(
    useAnswer(['guard', null], opened ? () => client.GET('/api/guard', { params: { query: {} } }) : null, REREAD_MS)
      .answered,
  );
  const names = dataOf(
    useAnswer(['tasks', 'names'], opened ? () => client.GET('/api/tasks/names', { params: { query: {} } }) : null)
      .answered,
  );
  const jobs = reads.overview?.inProgress ?? [];
  const inbox = inboxRows(attention.layout, reads).map((row) =>
    inboxEntry(row, reads, { client, queries, links }, (group) => void navigate({ to: '/inbox', search: { group } })),
  );
  const projects = projectEntries(
    watched,
    (repo) =>
      void navigate({ to: '/projects/$owner/$repo', params: { owner: ownerOf(repo), repo: shortRepoOf(repo) } }),
  );
  const entities = [
    ...inbox,
    ...taskEntries(names?.tasks ?? [], jobs, links),
    ...jobEntries(jobs, links),
    // The row it opens scrolls to itself.
    ...keyEntries(settings, (key) => void navigate({ ...settingIn(key, undefined), resetScroll: false })),
    ...ruleEntries(
      guard,
      (rule) =>
        void navigate({
          to: '/settings/$topic',
          params: { topic: 'guards' },
          search: { place: undefined, rule: rule.id, layer: layerOf(rule) },
        }),
    ),
  ];
  return { projects, entities, needed: inbox.slice(0, NEEDED) };
};
