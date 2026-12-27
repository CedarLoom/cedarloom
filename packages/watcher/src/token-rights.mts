// The repositories whose provider's token lacks a right its host named in a 403: one step of the owner's for the token, and none of their steps
// is tried again, nor holds a slot, until the watcher starts anew, with a new token.
import { notice } from '@cedarloom/contracts/notify';
import { lackedRights, rightsText } from '@cedarloom/providers/registry';
import { type Memory, namesOf, note, pending } from './common.mts';

// Read for a team's reviewers alone, which a poll goes on without.
const OPTIONAL = 'read:organization';
// Whether repo waits for a new token; tracker: its outside issue tracker, where it has one.
export const lacksRights = (repo: string, tracker?: string): boolean => lackedRights.size > 0
  && [...Object.values(namesOf(repo)), ...(tracker === undefined ? [] : [namesOf(tracker).issues])].some((name) => [...lackedRights.get(name)?.rights ?? []].some((right) => right !== OPTIONAL));
// Says each such token once, as the owner's step (cedarloom todo) with a notice, and again as another right turns out to be missing.
export function noteRights(memory: Pick<Memory, 'seen'>) {
  for (const { token, rights } of lackedRights.values()) {
    const at = `${token} rights`, line = rightsText(token, rights);
    if (memory.seen.get(at) !== line) pending.push(notice('token rights', `CedarLoom: ${line}`));
    note(memory, at, line, 'error', 'owner');
  }
}
