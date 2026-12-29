// The keys of flow.gates set only for risk classes no flow with a review runs for, so they change no ticket: of the user config where it holds in
// no config read here (the folder here, each repository the user config names), and of a repository's own layers in that repository.
import { reviewedRisks } from '@cedarloom/config/review-choice';
import type { Risk } from '@cedarloom/shared/ranks';
import type { CheckModule } from '../doctor.mts';
import type { Resolved } from '../plugin.mts';
import { printable } from '../values.mts';

const GATE = /^flow\.gates\.(.+)$/;
// Whether the gate key changes work of one of the reviewed classes: the fix rounds name theirs, and any other can start at each class.
const changes = (key: string, reviewed: readonly Risk[]) => reviewed.some((risk) => (key === 'criticalFixRounds' ? risk === 'critical' : key !== 'fixRounds' || risk !== 'critical'));
type Gate = { key: string; layer: string; used: boolean };
function gatesOf({ flow, sources }: Resolved): Gate[] {
  // A trigger's flow no layer set is flow.default's, which flow.select comes before.
  const triggers = Object.fromEntries(Object.entries(flow.triggers).filter(([name]) => (sources[`flow.triggers.${name}.flow`] ?? 'default') !== 'default'));
  const reviewed = reviewedRisks({}, { ...flow, triggers });
  return Object.entries(sources).flatMap(([key, layer]) => {
    const gate = GATE.exec(key)?.[1];
    return gate === undefined || layer === 'default' ? [] : [{ key, layer, used: changes(gate, reviewed) }];
  });
}
// A gate as its line names it: an owner's section holds for each of its repositories, in any case of its name.
const nameIn = (repo: string, { key, layer }: Gate) => (layer === 'user' ? key : `${key} (${layer === 'owner' ? `owners.${repo.split('/')[0]?.toLowerCase()}` : layer === 'local' ? `repos.${repo}` : `cedarloom.json of ${repo}`})`);

export default {
  order: 65,
  async run({ resolved, watched }) {
    const here = await resolved();
    if (!here) return [];
    const read = await watched();
    const gates = [
      ...gatesOf(here).filter(({ layer }) => layer === 'user').map(({ key, used }) => ({ name: key, used })),
      ...read.flatMap(({ repo, config }) => (config instanceof Error ? [] : gatesOf(config).map((gate) => ({ name: nameIn(repo, gate), used: gate.used })))),
    ];
    const used = new Set(gates.filter((gate) => gate.used).map(({ name }) => name));
    const idle = [...new Set(gates.map(({ name }) => name))].filter((name) => !used.has(name));
    if (!idle.length) return [];
    const unread = read.flatMap(({ repo, config }) => (config instanceof Error ? [repo] : []));
    return [{ id: 'gates', status: 'warn', text: printable(`no flow with a review runs for a risk class of these gate settings, so they change no ticket: ${idle.join(', ')}. Choose which tickets a second agent reviews in the app's settings, or with cedarloom config set flow.default builtin/implement-review for all. The workflow skill in your own session reads them all the same${unread.length ? `. Not read: the config of ${unread.join(', ')}` : ''}`) }];
  },
} satisfies CheckModule;
