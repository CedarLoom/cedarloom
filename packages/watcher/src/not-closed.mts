// Closing an issue whose tracker may offer no closing step that fits: it then stays open and goes to the owner with the steps there are.
import { NoClosingStep } from '@cedarloom/contracts/no-closing-step';
import type { IssueProvider } from '@cedarloom/contracts/tracker';
import { agentPost, byAgent } from '@cedarloom/shared/thread';
import { label, trackerOf } from './common.mts';

const NOT_CLOSED = 'CedarLoom could not close this issue, so it waits for you:';
// Tells the owner on issue n of repo, unless its last comment does, that its close failed with e as no step its tracker offers fits: which
// steps there are, and said, the close's own comment. Any other e is thrown on.
export function tellNotClosed(tracker: IssueProvider, repo: string, n: number, e: unknown, said: string) {
  if (!(e instanceof NoClosingStep)) throw e;
  const last = tracker.lastComment(repo, n);
  if (!byAgent(last) || !last.startsWith(NOT_CLOSED)) tracker.comment(repo, n, agentPost(`${NOT_CLOSED} ${e.message}. Close it by the step you want.\n\n${said}`));
}
// Closes issue n of repo as completed with the comment said. False where no step its tracker offers fits: it stays open and goes to the owner.
export function closeCompleted(repo: string, n: number, said: string): boolean {
  try { trackerOf(repo).close(repo, n, { reason: 'completed', comment: agentPost(said) }); } catch (e) {
    tellNotClosed(trackerOf(repo), repo, n, e, said);
    label(repo, n, 'issue');
    return false;
  }
  return true;
}
