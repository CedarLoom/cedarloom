// The two things a chat message can do (chat.mts), each in a process of its own: answer a question on its ticket, with the check `cedarloom
// answer` makes, and file an idea as a ticket. Neither merges, releases, removes or sets anything. `cedarloom history` lists both.
import { REPO_NAME } from '@cedarloom/contracts/names';
import { CHAT_SERVICES } from '@cedarloom/providers/chat/registry';
import { dispatchedWorker } from '@cedarloom/providers/session/dispatched';
import { checkAnswer } from '@cedarloom/shared/question';
import { redactShapes } from '@cedarloom/shared/redact';
import { sameRepo } from '@cedarloom/shared/repository';
import { OUTSIDE_LINE } from '@cedarloom/shared/thread';
import { wakeNow } from './commands/wake.mts';
import { type Config, labelsOf, loader, message, repositoryOf, trackerOf, watchEntries } from './common.mts';
import { recordAction } from './history.mts';
import { readTokens } from './provider-tokens.mts';

type Answer = { service: string; repo: string; n: number; question: string; letter: string; label: string };
type Idea = { service: string; idea: string };
export type Act = Answer | Idea;
// text: what the owner reads in the chat; again: nothing is known to be posted, so the same tap may try again.
export type Done = { text: string; again?: true };
// Why a message does nothing, now or later.
class Refusal extends Error {}

function answer({ repo, n, question, letter, label }: Answer): string {
  const read = trackerOf(repo).questionRead(repo, n, labelsOf(repo).needsHuman), checked = checkAnswer({ ...read, letter, question });
  if (!checked.ok) throw new Refusal(checked.reason);
  if (checked.label !== label) throw new Refusal(`option ${letter} no longer reads "${label}"`);
  const url = read.kind === 'Issue' ? trackerOf(repo).comment(read.repo, n, checked.body) : repositoryOf(repo).commentPullRequest(read.repo, n, checked.body);
  return `${letter} (${label})${url ? ` ${url}` : ''}`;
}

const TITLE = 80;
// The repository an idea names as its first word, where the watcher watches it or its owner, else the only one watched; and its text.
export function placeOf(idea: string, watch: Config['watch']): { repo: string; text: string } {
  const [, first = '', rest = ''] = /^(\S+)\s+([^]+)$/.exec(idea) ?? [], entries = [...watchEntries(watch).values()].map(([repo]) => repo), owners = Object.keys(watch.owners);
  const named = REPO_NAME.test(first) ? entries.find((repo) => sameRepo(repo, first)) ?? (owners.some((o) => o.toLowerCase() === first.split('/')[0]!.toLowerCase()) ? first : undefined) : undefined;
  if (named !== undefined) return { repo: named, text: rest };
  if (entries.length === 1 && !owners.length) return { repo: entries[0]!, text: idea };
  throw new Refusal('start with the repository, as in /idea owner/repo your idea; it has to be one CedarLoom watches');
}
function file({ service, idea }: Idea, { repo, text }: ReturnType<typeof placeOf>): string {
  const line = Array.from(redactShapes(text.split('\n')[0]!.trim())), title = line.length > TITLE ? `${line.slice(0, TITLE - 3).join('').trimEnd()}...` : line.join('');
  // A line that starts with a slash is a command on some hosts, which could close the ticket or label it as ready.
  const body = redactShapes(text).replace(/^(\s*)\//gm, '$1\\/');
  return trackerOf(repo).create(repo, title, [], `${body}\n\nAn idea sent from ${CHAT_SERVICES[service]?.title ?? service}. CedarLoom starts no work on it until you remove the last line of this text.\n\n${OUTSIDE_LINE}`);
}

export function doAct(act: Act): Done {
  const answers = 'letter' in act;
  let target = answers ? `${act.repo}#${act.n}` : 'chat', repo = answers ? act.repo : null, error: unknown, said = '';
  try {
    if (process.env['CEDARLOOM_WORKER'] || dispatchedWorker(process.env)) throw new Refusal("this session is a worker, and the answer is the owner's");
    const cfg = loader();
    // A service file gives the intake no token.
    readTokens(cfg, { seen: new Map() });
    if (answers) said = `Answered ${answer(act)}`;
    else {
      const place = placeOf(act.idea, cfg.watch);
      target = repo = place.repo;
      said = `Filed ${file(act, place)}`;
    }
  } catch (e) { error = e; }
  const reason = error === undefined ? null : message(error);
  // Its record and the wake change nothing about what was posted.
  try { recordAction({ actor: act.service, command: answers ? 'answer' : 'issue new', target, repo: repo !== null && REPO_NAME.test(repo) ? repo : null, outcome: reason === null ? 'ok' : 'refused', reason }); } catch (e) { console.error(`the action was not recorded: ${message(e)}`); }
  if (reason !== null) return { text: `${answers ? `${target}: not answered` : 'Not filed'}: ${redactShapes(reason)}`, ...(answers && !(error instanceof Refusal) ? { again: true } : {}) };
  if (answers) try { wakeNow(); } catch (e) { console.error(`the watcher was not woken: ${message(e)}`); }
  return { text: said };
}
