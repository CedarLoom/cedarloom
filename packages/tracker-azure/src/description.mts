// The description of a pull request, of which Azure DevOps takes 4,000 characters
// (https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/update): the rest of a longer text is a comment of the pull request.
import { AGENT_LINE, byAgent } from '@cedarloom/shared/thread';
import { type AzureIdentity, type AzurePr, type AzureThread, identityLogin } from './repository-api.mts';

const LIMIT = 4000;
const REST = '**Rest of the description**';
const NOTE = `_Azure DevOps takes ${LIMIT.toLocaleString('en-US')} characters here. The rest is in the comment that starts with "Rest of the description"._`;
const CLOSING = /^(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \t]+\S*#\d+$/i;

// The description for body, and the comment with its rest, null where all of it fits. The cut is at the last blank line outside a code
// block that leaves room for the note and the closing lines after it, else at a line or a word.
export function cutDescription(body: string): { description: string; rest: string | null } {
  if (body.length <= LIMIT) return { description: body, rest: null };
  const breaks: number[] = [], closing: { at: number; text: string }[] = [];
  let at = 0, fence = '';
  for (const line of body.split('\n')) {
    const text = line.trim(), mark = /^(?:`{3,}|~{3,})/.exec(text)?.[0];
    if (mark && !fence) fence = mark;
    else if (mark && text === mark && mark.startsWith(fence)) fence = '';
    else if (!fence && !text) breaks.push(at);
    else if (!fence && CLOSING.test(text)) closing.push({ at, text });
    at += line.length + 1;
  }
  const foot = (from: number) => ['', NOTE, closing.filter((c) => c.at >= from).map((c) => c.text).join('\n'), byAgent(body) ? AGENT_LINE : ''].filter((part, i) => i === 0 || part).join('\n\n');
  const room = LIMIT - foot(0).length;
  const end = breaks.findLast((b) => b > 0 && b <= room) ?? ([body.lastIndexOf('\n', room), body.lastIndexOf(' ', room)].find((b) => b > 0) ?? room);
  const rest = `${REST}\n\n${body.slice(end).replace(/^(?:[ \t\r]*\n)+/, '')}`;
  return { description: body.slice(0, end).trimEnd() + foot(end), rest: byAgent(rest) ? rest : `${rest}\n\n${AGENT_LINE}` };
}

export const isCut = (description: string | undefined): boolean => (description ?? '').includes(NOTE);

// The comment that holds the rest of pr's description, by the account that opened pr or the one signed in, whose edits post it: another's
// could add text to it. viewerId is asked only for a comment the opener did not write.
export function restOf(pr: AzurePr, threads: AzureThread[], viewerId: () => string | undefined): { thread: number; comment: number; content: string } | undefined {
  const opener = identityLogin(pr.createdBy);
  let viewer: string | undefined;
  const trusted = (author?: AzureIdentity) => (opener !== null && identityLogin(author) === opener) || (Boolean(author?.id) && author?.id === (viewer ??= viewerId()));
  return threads.flatMap((th) => {
    const first = th.comments?.[0];
    return first && !th.isDeleted && !first.isDeleted && first.content?.startsWith(REST) && trusted(first.author) ? [{ thread: th.id, comment: first.id, content: first.content }] : [];
  }).at(-1);
}

// A cut description with its rest in place of the note.
export const wholeDescription = (description: string, rest: string): string => `${description.slice(0, description.lastIndexOf(NOTE)).trimEnd()}\n\n${rest.slice(REST.length).replace(/^\s*\n/, '')}`;
