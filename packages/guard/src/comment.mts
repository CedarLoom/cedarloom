// Whether a call posts a comment, a note or a review text on a watched repository without the agent line (packages/shared/src/thread.mts): an agent
// posts under the owner's login, so without the line the watcher takes the text for the owner's words (packages/watcher/src/watch.mts requests).
import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { program, SPLIT } from '@cedarloom/config/guard-names';
import { AGENT_LINE, byAgent } from '@cedarloom/shared/thread';
import { actionOf } from './action-log.mts';
import { readCalls } from './calls.mts';
import { unwrap } from './unwrap.mts';

// A path that takes a comment, a note, a review or a reply, on any tracker's API.
const ENDPOINT = /\/(?:comments?|notes|discussions|threads|reviews)(?:\/[\w-]+)?(?:\/(?:replies|notes|comments|events))?\/?(?:\?|$)/i;
const MUTATIONS = /\b(?:add(?:Comment|DiscussionComment|PullRequestReview\w*)|submitPullRequestReview|update(?:IssueComment|PullRequestReview(?:Comment)?)|(?:comment|note)(?:Create|Update)|(?:create|update)Note|createDiffNote|createDiscussion)\b/;
// A request's text: a body, content or text field, or a file that may hold one.
const FIELD = /(?:^|[^\w-])(?:body|content|text)\\?["']?\s*:?[:=]|^--input\b|=?@/;
// A short option may follow others in one word (gh pr review -cb).
const TEXT = /^(?:-[acerw]*[bFm]|--(?:body|body-file|message)(?:=|$))/;
const CLOSING = /^(?:-d?[cw]|--(?:comment|with-msg)(?:=|$))/;

// shortcut: a comment is told by the call's words, not by each CLI's grammar; a CLI that takes one as another command's plain
// argument (tea pr reject) passes. Read that command where an agent's comment comes through.
function posts(words: string[]): boolean {
  const kind = actionOf(words)?.kind;
  if (kind === undefined) return false;
  const has = (option: RegExp) => words.some((w) => option.test(w));
  // tea and fj take the text as a plain word.
  if (/^(?:tea|fj) .*\bcomment$/.test(kind)) return true;
  if (/ (?:comment|note|review)$/.test(kind)) return has(TEXT);
  if (/ (?:close|reopen)$/.test(kind)) return has(CLOSING);
  if (/ update$/.test(kind)) return has(/^--discussion(?:=|$)/);
  if (/ (?:create|edit|new)$/.test(kind)) return false;
  return has(FIELD) && !has(/^DELETE$/i) && (has(ENDPOINT) || has(MUTATIONS));
}

// Whether text holds the agent line as a line of its own, or as one in a string of its JSON.
function carries(text: string): boolean {
  if (byAgent(text)) return true;
  try {
    const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : v !== null && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
    return strings(JSON.parse(text)).some(byAgent);
  } catch { return false; }
}
// The files a call reads its text from (-F <path>, --body-file=<path>, body=@<path>, -d@<path>), - for stdin.
const files = (words: string[]) => words.flatMap((w, i) =>
  /^(?:-[acerw]*F|--(?:body-file|input))$/.test(words[i - 1] ?? '') && !w.includes('=') ? [w] : [/^--(?:body-file|input)=(.+)$/s.exec(w)?.[1] ?? /^(?:-d|(?:--?[\w-]+=)?[\w.[\]-]+=)?@(.+)$/s.exec(w)?.[1] ?? /^-[acerw]*F([^=]+)$/s.exec(w)?.[1] ?? []].flat());
// A file's text, none where it cannot be read. No host takes a comment over 1 MiB, so a bigger file holds none.
function fileText(name: string, folder: string): string {
  try {
    // O_NONBLOCK: a named pipe must not hold the open.
    const fd = openSync(resolve(folder, name), constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const file = fstatSync(fd);
      return file.isFile() && file.size <= 1 << 20 ? readFileSync(fd, 'utf8') : '';
    } finally { closeSync(fd); }
  } catch { return ''; }
}
// How often text holds the agent line: as a line of its own, which a closing quote may end, and, in a request, also as one in a JSON or GraphQL string.
const LINES = new RegExp(`^[ \\t]*${AGENT_LINE}[ \\t]*(?=["'\\r\\n]|$)`, 'gm');
const QUOTED = new RegExp(`(?:\\\\n|")${AGENT_LINE}(?:\\\\n|\\\\?")`, 'g');
const lines = (text: string, request: boolean) => [...text.matchAll(LINES), ...(request ? text.matchAll(QUOTED) : [])].length;
// A call to an API, not a CLI's own comment command.
const isRequest = (words: string[]) => words[1] === 'api' || !/^(?:gh|glab|gt|tea|fj|az|acli)$/.test(program(words[0] ?? ''));

// The names a repository's name or URL may stand for: its path, and the path without its first parts, as a host's name or subpath reads as a
// GitLab group does.
function named(repo: string | undefined): string[] {
  const parts = /^(?:https:\/\/[^/]+\/)?([\w.-]+(?:\/[\w.-]+)+)$/.exec(repo ?? '')?.[1]?.replace(/\.git$/, '').split('/') ?? [];
  return parts.slice(1).map((_, i) => parts.slice(i).join('/'));
}
// The names of the repository a call names as an option, a URL or an API path, else none.
function repoOf(words: string[]): string[] {
  const flag = /^(?:tea|fj)$/.test(program(words[0] ?? '')) ? /^(?:-[rR]|--repo)$/ : /^(?:-R|--repo)$/;
  for (const [i, w] of words.entries()) {
    const [, repo] = /^(?:https:\/\/[^/]+)?\/?(?:api\/v\d\/)?repos\/([\w.-]+\/[\w.-]+)\//.exec(w) ?? /^https:\/\/[^/]+\/([\w.-]+(?:\/[\w.-]+)+?)\/(?:-\/)?(?:issues|work_items|pull|pulls|merge_requests)\/\d/.exec(w) ?? /^(?:https:\/\/[^/]+\/)?\/?(?:api\/v4\/)?projects\/([\w.-]+(?:%2F[\w.-]+)+)\//i.exec(w) ?? [];
    const option = named(flag.test(w) ? words[i + 1] : /^(?:-R|--repo=)(.+)$/.exec(w)?.[1]);
    const found = option.length ? option : named(repo?.replaceAll(/%2F/gi, '/'));
    if (found.length) return found;
  }
  return [];
}

// The assignment with which a session posts a comment its user dictated, which counts as the user's own.
const DICTATED = 'CEDARLOOM_DICTATED=1';
// A program's name in its place, so the shell reading tells the assignment before a call from a mention in a text.
const MARK = 'dictated';
const key = (words: string[]) => JSON.stringify(words.map((w) => w.replaceAll(SPLIT, '').replaceAll(DICTATED, MARK)));
// The calls the assignment stands before.
const dictations = (command: string) => new Set(command.includes(DICTATED)
  ? readCalls(command.replaceAll(DICTATED, MARK)).calls.filter(([name]) => name === MARK).map((words) => key([unwrap(words.slice(1))].flat())) : []);

// The calls of command that post an agent's comment without the line. watches: whether the watcher reads a
// repository; of undefined, whether it reads any, as a call that may reach another repository than origin counts as one it reads. In a
// worker CedarLoom started (CEDARLOOM_WORKER) nobody dictates.
export function unmarked(command: string, calls: string[][], folder: string, watches: (repo?: string) => boolean, origin: () => string | undefined, env: NodeJS.ProcessEnv): string[][] {
  // The shell's readings give a call more than once.
  const posting = [...new Map(calls.filter(posts).map((words) => [JSON.stringify(words), words])).values()];
  if (!posting.length) return [];
  const elsewhere = /\bGH_REPO=/.test(command) || calls.some((words) => /^(?:cd|pushd)$/.test(program(words[0] ?? '')));
  // A GraphQL call names no repository, only an id.
  const watched = (words: string[]) => {
    const own = repoOf(words), set = named(env['GH_REPO']);
    if (own.length) return own.some((repo) => watches(repo));
    if (elsewhere || (isRequest(words) && words.some((w) => MUTATIONS.test(w)))) return watches();
    return set.length ? set.some((repo) => watches(repo)) : watches(origin());
  };
  // The agent lines the command holds beside the texts in its calls' own words, in a here-document or variable: each the mark of one
  // text, which calls that name the same file or variable share.
  const request = posting.some(isRequest);
  let marks = lines(command, request) - posting.flat().reduce((n, w) => n + lines(w, request), 0);
  const dictated = env['CEDARLOOM_WORKER'] ? new Set() : dictations(command);
  const covered = new Set<string>();
  return posting.filter((words) => {
    const read = files(words);
    if (words.some((w) => carries(w.replace(/^-d|^(?:--?)?[\w-]+=/, '')) || (isRequest(words) && MUTATIONS.test(w) && lines(w, true) > 0)) || read.some((f) => carries(fileText(f, folder)))) return false;
    if (!watched(words) || dictated.has(key(words))) return false;
    const from = [...read.map((f) => (f === '-' ? f : resolve(folder, f))), ...words.filter((w) => /[$`]/.test(w))];
    const source = JSON.stringify(from);
    if (covered.has(source)) return false;
    if (from.length > 0 && marks-- > 0) {
      // Each call reads its own stdin, which /dev and /proc name too.
      if (!from.some((f) => /^(?:-$|\/(?:dev|proc)\/)/.test(f))) covered.add(source);
      return false;
    }
    return true;
  });
}
