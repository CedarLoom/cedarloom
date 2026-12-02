import { isUtf8 } from 'node:buffer';
import { join } from 'node:path';
import { type Finding, type PlanOperation, planHash } from '@cedarloom/core';
import { isCredentials } from './agent-home.ts';
import { apply, fileKey, wayRefusal } from './apply.ts';
import { confirmed, type HomeOutcome, type HomeRequest, inHome } from './bot-home-run.ts';
import { listing } from './home-listing.ts';
import { fileAt, sha256 } from './project-files.ts';
import { operation } from './undo.ts';
import { inWriteRoots } from './write-roots.ts';

/** The folder of an agent home's snapshots, relative to the home. */
export const SNAPSHOTS = '.cedarloom/snapshots';

/** The ending of the file beside a snapshot's folder that marks the snapshot as complete. */
export const DONE = '.done';

/**
 * bots snapshot: copies every UTF-8 text file of the agent home, live files included, into a new snapshot folder of the
 * home as one run; a link or another file is skipped with bots.snapshot-skipped, the login file with
 * bots.credentials-skipped.
 */
export const snapshotBot = (request: HomeRequest): HomeOutcome =>
  inHome(request, ({ home, store }) => {
    const snapshot = request.clock.now().toISOString().replace(/[:.]/g, '-');
    const found = listing(join(request.account, home));
    const skipped: Finding[] = found.links.map((path) => ({
      code: 'bots.snapshot-skipped',
      severity: 'warning',
      params: { path: `${home}/${path}` },
    }));
    const operations: PlanOperation[] = [];
    // Each copy keeps its file's permission bits, so a private file stays private.
    const modes = new Map<number, number>();
    for (const relative of found.files.toSorted()) {
      const path = `${home}/${relative}`;
      // By the file key, as a case-insensitive disk takes `.CEDARLOOM` for `.cedarloom`.
      if (fileKey(relative).startsWith(`${SNAPSHOTS}/`) || !inWriteRoots(path, { agentHome: request.name })) continue;
      if (isCredentials(relative)) {
        skipped.push({ code: 'bots.credentials-skipped', severity: 'info', params: { path } });
        continue;
      }
      // A folder swapped for a link since the listing is skipped, so no text from outside the home is copied.
      const file = wayRefusal(request.account, path) === undefined ? fileAt(join(request.account, path)) : 'link';
      if (typeof file === 'object' && isUtf8(file.bytes)) {
        modes.set(operations.length, file.mode);
        operations.push(operation(`${home}/${SNAPSHOTS}/${snapshot}/${relative}`, null, file.bytes.toString('utf8')));
      } else skipped.push({ code: 'bots.snapshot-skipped', severity: 'warning', params: { path } });
    }
    // The last step, so a run that stops part way leaves a snapshot that restore refuses.
    if (operations.length > 0)
      operations.push(operation(`${home}/${SNAPSHOTS}/${snapshot}${DONE}`, null, `${snapshot}\n`));
    const plan = { planHash: planHash(operations, sha256), operations, skipped };
    // An empty home gives no snapshot folder to restore from.
    const taken = operations.length === 0 ? null : snapshot;
    // Without the copies' modes: an executable copy below the snapshots runs nowhere, and restore asks for it again.
    return confirmed(request, home, { action: 'snapshot', snapshot: taken, plan, findings: [] }, () =>
      apply(
        store,
        {
          root: request.account,
          kind: { agentHome: request.name },
          plan,
          modes,
          // Private folders, as a copy's privacy may come from a folder above it in the home.
          folderMode: 0o700,
          run: { kind: 'apply', action: 'bot.snapshot', subject: request.name, undoes: null, generatedFrom: [] },
        },
        request.at,
      ),
    );
  });
