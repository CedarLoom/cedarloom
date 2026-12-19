// An issue claim of a worker outside the watcher: `cedarloom claim` sets the session label and posts one agent comment with the owner and
// the time; posting it again is the heartbeat. The watcher releases a claim nothing tracks and nobody renewed for sessionHours.
import { agentPost, byAgent } from '../watcher/thread.mjs';

export const OWNER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CLAIM = /^CedarLoom claim by `([^`\n]+)` at (\S+)\.$/m;

export const claimComment = (owner: string, at: Date) => agentPost(`CedarLoom claim by \`${owner}\` at ${at.toISOString()}.`);
export const releaseComment = (owner: string) => agentPost(`CedarLoom released the claim of \`${owner}\`.`);
export const staleComment = (hours: number, session: string, ref: string) => agentPost(`CedarLoom released this issue: it had \`${session}\` with no CedarLoom worker or flow run on it and no heartbeat for ${hours} hours, so the worker that set the label is taken as gone. To hold it again, run \`cedarloom claim ${ref} --owner <name>\` at least every ${hours} hours.`);

// Comments of an author tied to the repository (a post's association) count; anyone else may type the agent line.
const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR'];
// The owner and the heartbeat of the newest claim comment of posts (oldest first) written since the session label was last added
// (labelled): an earlier claim ended with its label. The heartbeat is the comment's own time, never the one it names.
export function claimOf(posts: { body: string; at: string; association: string }[], labelled: string): { owner: string; at: string } | null {
  for (const p of posts.toReversed()) {
    if (Date.parse(p.at) < Date.parse(labelled)) return null;
    const owner = TRUSTED.includes(p.association) && byAgent(p.body) ? CLAIM.exec(p.body)?.[1] : undefined;
    if (owner !== undefined) return { owner, at: p.at };
  }
  return null;
}

// Whether a claim outlived its worker: nothing tracks it (tracked: a worker, a flow run or a take) and the later of its label time and
// its heartbeat is hours old. Without a readable time it counts as new.
export function staleClaim(c: { tracked: boolean; labelled: string | null; beat: string | null; hours: number; now: number }): boolean {
  const times = [c.labelled, c.beat].map((t) => Date.parse(t ?? '')).filter(Number.isFinite);
  return !c.tracked && times.length > 0 && c.now - Math.max(...times) >= c.hours * 60 * 60_000;
}
