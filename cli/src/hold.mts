// The hold of an issue's start by its deferred label.
import { host, itemAt, labelsFor } from './plugin.mts';
import { labelled } from './pulls.mts';
import { wake } from './wake.mts';

// Adds (hold) or removes (release) the deferred label of the issue's repository, for an outside tracker's issue the one it builds in, as the watcher reads its config: while an open
// issue has it, the watcher's ready read holds its start, a queued issue's too, with that label as the reason.
// json: prints {"changed", "output"}, whether this call changed the label and the line it prints without.
export async function hold(issue: string, on: boolean, json: boolean) {
  const { home, n, repo } = await itemAt(issue);
  const [{ deferred }, item] = await Promise.all([labelsFor(repo), host<{ state: string; labels: { name: string }[] }>('issues', 'view', home, home, n)]);
  if (on && item.state !== 'OPEN') throw new Error(`${issue} is not open`);
  const say = (changed: boolean, output: string) => console.log(json ? JSON.stringify({ changed, output }) : output);
  if (labelled(item, deferred) === on) return say(false, `${issue}: ${on ? 'already holds' : 'holds no'} ${deferred}`);
  await host('issues', on ? 'addLabel' : 'removeLabel', home, home, n, deferred);
  say(true, `${issue}: ${on ? 'labelled' : 'unlabelled'} ${deferred}`);
  wake(json ? console.error : console.log);
}
