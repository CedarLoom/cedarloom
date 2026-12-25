import { lstatSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { debtOf, githubOf, isLate, type Debt, type DebtEntry } from './debt.mts';
import { sessionsOf } from './sessions.mts';

const PUBLIC_BENCHMARK_URL = 'https://ponytail.dev/#benchmark';
// Where the pinned package writes board.html without XDG_CONFIG_HOME; the board-folder setting names another folder.
export const DEFAULT_BOARD_FOLDER = '~/.config/ponytail/band';
// The oldest shortcuts a project card lists.
const LISTED = 5;
// The files a project card names of those it could not read.
const NAMED = 3;
// The published benchmark of the pinned package (its ponytail-gain skill): each figure against the same agent without ponytail.
// shortcut: copied from the package's text, as the extension runs without node_modules; update them with the pin.
const GAIN = [
  { label: 'Lines of code', value: '-53%' },
  { label: 'Output tokens', value: '-45%' },
  { label: 'Cost', value: '-26%' },
  { label: 'Time', value: '-41%' },
] as const;

type CardButton =
  | { readonly label: string; readonly url: string }
  | { readonly label: string; readonly copy: string }
  | { readonly label: string; readonly action: string };

interface Card {
  readonly title: string;
  readonly detail?: string;
  readonly stats?: readonly { readonly label: string; readonly value: string | number }[];
  readonly items?: readonly { readonly label: string; readonly detail?: string; readonly url?: string }[];
  readonly buttons?: readonly CardButton[];
}

export interface BoardsView {
  readonly cards: readonly Card[];
}

/** A watched repository with its clone, as CedarLoom passes it. */
export interface Repo {
  readonly repo: string;
  readonly clone: string;
}

/** True for a board folder the setting accepts: an absolute path, or one under HOME written as `~/...`. */
export function isBoardFolder(folder: string): boolean {
  return folder.startsWith('/') || folder.startsWith('~/');
}

/** The board's path in folder, with `~/` resolved against HOME; null when that needs a HOME that is not set or not absolute. */
export function boardPath(env: Readonly<Record<string, string | undefined>>, folder: string): string | null {
  if (!folder.startsWith('~/')) return join(folder, 'board.html');
  const home = env['HOME'];
  if (typeof home !== 'string' || home.length === 0 || !isAbsolute(home)) return null;
  return join(home, folder.slice(2), 'board.html');
}

export function isRegularFile(filePath: string): boolean {
  try {
    return lstatSync(filePath).isFile();
  } catch {
    return false;
  }
}

// The board card: Open board where the board is there and open-board can open it, which needs macOS, as CedarLoom runs
// extension code without the display xdg-open needs; Copy link always.
function boardCard(path: string | null, platform: NodeJS.Platform): Card {
  if (path === null) return { title: 'Local task board', detail: 'HOME is not set, so the board folder cannot be found.' };
  const ready = isRegularFile(path);
  return {
    title: 'Local task board',
    detail: ready ? 'Ready: the board of your agent sessions.' : 'Not generated yet: the band writes it as your agents work.',
    buttons: [
      ...(ready && platform === 'darwin' ? [{ label: 'Open board', action: 'open-board' }] : []),
      { label: 'Copy link', copy: pathToFileURL(path).href },
    ],
  };
}

const benchmarkCard: Card = {
  title: 'Public benchmark',
  detail: 'Ponytail 5 against the same agent without it: 39 tasks, 5 runs each.',
  stats: GAIN,
  buttons: [{ label: 'Open benchmark', url: PUBLIC_BENCHMARK_URL }],
};

const dayOf = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

// A shortcut as a card's item, linked to its line at commit on GitHub where the clone's origin is there.
const itemOf = (entry: DebtEntry, commit: string, github: string | null) => ({
  label: `${entry.file}:${entry.line}`,
  detail: entry.text,
  ...(github === null ? {} : { url: `${github}/blob/${commit}/${entry.file.split('/').map(encodeURIComponent).join('/')}#L${entry.line}` }),
});

// Why a read failed: that git did not start, the first line git wrote to standard error that is no warning, else the error's first line.
function whyOf(error: unknown): string {
  const { code, syscall, stderr: written } = error !== null && typeof error === 'object' ? error as { code?: unknown; syscall?: unknown; stderr?: unknown } : {};
  if (syscall === 'spawnSync git') return code === 'ENOENT' ? 'git was not found on the PATH CedarLoom runs with.' : `git could not start (${String(code)}).`;
  const stderr = typeof written === 'string' ? written : '';
  const message = error instanceof Error ? error.message : String(error);
  return [...stderr.split('\n'), ...message.split('\n')].map((line) => line.trim()).find((line) => line.length > 0 && !line.startsWith('warning:')) ?? '';
}

const LATE = 'Not read in time: the page stops reading clones before CedarLoom ends it at 30 seconds.';

// The band sessions of clone as figures, where the band keeps any, or why its ledger could not be read.
function sessionStats(band: string | null, clone: string): { stats: NonNullable<Card['stats']>; why: string } {
  try {
    const sessions = band === null ? null : sessionsOf(band, basename(clone));
    const stats = sessions === null ? [] : [{ label: 'Sessions', value: sessions.count }, { label: 'Session cost', value: `$${sessions.costUsd.toFixed(2)}` }];
    return { stats, why: '' };
  } catch (error) {
    return { stats: [], why: ` Sessions not read: ${whyOf(error)}` };
  }
}

const filesOf = (files: readonly string[]) => `${files.slice(0, NAMED).join(', ')}${files.length > NAMED ? ` and ${files.length - NAMED} more` : ''}`;

// What a project card says of its shortcuts, and of what a partial clone lacks to read them all.
function debtText({ entries, unread }: Debt): string {
  const listed = Math.min(entries.length, LISTED);
  const undated = [...new Set(entries.flatMap(({ file, time }) => (time === null ? [file] : [])))];
  const oldest = entries[0]?.time ?? null;
  let count = oldest === null ? `${listed} of them:` : `The oldest from ${dayOf(oldest)}; the ${listed} oldest:`;
  if (listed === 0) count = unread.length === 0 ? 'No shortcuts deferred.' : 'No shortcuts in the files read.';
  return [
    count,
    ...(unread.length === 0 ? [] : [`Not read, as this partial clone lacks their content: ${filesOf(unread)}.`]),
    ...(undated.length === 0 ? [] : [`Without a date, as their history could not be read: ${filesOf(undated)}.`]),
  ].join(' ');
}

// A watched repository's card and its count of shortcuts: the oldest shortcuts, and its band sessions where the band keeps any;
// a clone git cannot read, or not within left milliseconds, shows why, and counts none.
function projectCard({ repo, clone }: Repo, band: string | null, left: () => number): { card: Card; shortcuts: number } {
  try {
    const debt = debtOf(clone, left);
    const { commit, entries } = debt;
    const github = githubOf(clone, left);
    const sessions = sessionStats(band, clone);
    const card: Card = {
      title: repo,
      detail: `${debtText(debt)}${sessions.why}`,
      stats: [{ label: 'Shortcuts', value: entries.length }, ...sessions.stats],
      items: entries.slice(0, LISTED).map((entry) => itemOf(entry, commit, github)),
      buttons: github === null ? [] : [{ label: 'Open on GitHub', url: github }],
    };
    return { card, shortcuts: entries.length };
  } catch (error) {
    return { card: { title: repo, detail: isLate(error) ? LATE : `Not read: ${whyOf(error)}` }, shortcuts: 0 };
  }
}

/** What the boards view reads besides its settings: the environment, the platform, the clock and when it stops reading clones. */
export interface Reading {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly platform: NodeJS.Platform;
  readonly now: () => number;
  /** The time, as now gives it, after which no clone is read, so the view prints before CedarLoom's limit of 30 seconds ends it. */
  readonly until: number;
}

/**
 * The boards view: the local board, the public benchmark, and a card per watched repository CedarLoom passes, the one with
 * the most shortcuts first; a repository left when the time is up says so.
 */
export function buildBoardsView({ env, platform, now, until }: Reading, folder: string, repos: readonly Repo[]): BoardsView {
  const path = boardPath(env, folder);
  const band = path === null ? null : dirname(path);
  const projects = repos.length === 0
    ? [{ title: 'Projects', detail: 'No watched repository has a clone yet: CedarLoom lists each one it watches here.' }]
    : repos
      .map((repo) => (now() < until ? projectCard(repo, band, () => until - now()) : { card: { title: repo.repo, detail: LATE }, shortcuts: 0 }))
      .toSorted((a, b) => b.shortcuts - a.shortcuts)
      .map(({ card }) => card);
  return { cards: [boardCard(path, platform), benchmarkCard, ...projects] };
}
