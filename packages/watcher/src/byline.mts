// Who decides or runs a command, and on which computer, as the run journal and actions.jsonl keep it (docs/monitor.md#history): the
// account at the code host and a random id of this computer. Neither ever stops the entry it goes on: what cannot be read is left out.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Byline, isAccount, isComputer } from '@cedarloom/flow/journal';
import { repositoryWithin } from '@cedarloom/providers/registry';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { DIR, edited, namesFor } from './common.mts';

const COMPUTER = join(DIR, 'computer-id');
// A person waits for the command, so a host that does not answer holds it no longer than this.
const ACCOUNT_MS = 5000;

const kept = () => { try { const id = readFileSync(COMPUTER, 'utf8').trim(); return isComputer(id) ? id : undefined; } catch { return undefined; } };
// This computer's id, made at its first use.
function computerId(): string | undefined {
  try {
    const known = kept();
    if (known !== undefined) return known;
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    return edited(COMPUTER, () => {
      const id = kept() ?? randomUUID();
      writeFileAtomic(COMPUTER, `${id}\n`);
      return id;
    });
  } catch { return undefined; }
}

// The account the host's login acts as, or that of author, who wrote on an issue of repo; none where the issues are on another host.
function accountOf(repo: string | null, author?: string) {
  try {
    const names = namesFor(repo);
    if (author !== undefined && names.issues !== names.repository) return undefined;
    const account = repositoryWithin(names, ACCOUNT_MS).account(repo === null || author === undefined ? undefined : { repo, login: author });
    return isAccount(account) ? account : undefined;
  } catch { return undefined; }
}

// The byline of account, none where nobody is known.
export const bylineOf = (account?: Byline['account']): Byline => {
  const computer = computerId();
  return { ...(account ? { account } : {}), ...(computer === undefined ? {} : { computer }) };
};
// The byline of what is done here on repo, null for a command that names none.
export const byline = (repo: string | null): Byline => bylineOf(accountOf(repo));
// The byline of an answer read from issue comments of repo: its author's account, none where no comment gave it, and the computer that read it.
export const answerByline = (repo: string, author: string | undefined): Byline => bylineOf(author === undefined ? undefined : accountOf(repo, author));
