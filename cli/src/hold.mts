// The hold of an issue's start by its deferred label.
import { host, labelsFor } from './plugin.mts';
import { labelled } from './pulls.mts';
import { wake } from './wake.mts';

// Adds (hold) or removes (release) the deferred label of the issue's repository, as the watcher reads its config: while an open
// issue has it, the watcher's ready read holds its start, a queued issue's too, with that label as the reason.
export async function hold(issue: string, on: boolean) {
  const [repo = '', n = ''] = issue.split('#');
  const [{ deferred }, item] = await Promise.all([labelsFor(repo), host<{ state: string; labels: { name: string }[] }>('issues', 'view', repo, repo, Number(n))]);
  if (on && item.state !== 'OPEN') throw new Error(`${issue} is not open`);
  if (labelled(item, deferred) === on) return console.log(`${issue}: ${on ? 'already holds' : 'holds no'} ${deferred}`);
  await host('issues', on ? 'addLabel' : 'removeLabel', repo, repo, Number(n), deferred);
  console.log(`${issue}: ${on ? 'labelled' : 'unlabelled'} ${deferred}`);
  wake();
}
