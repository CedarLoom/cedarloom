import type { Api } from './api.ts';
import { cloneQuery } from './config-clone.ts';
import { type Asked, dataOf, useAnswer } from './load.tsx';
import { isStepFlow } from './trigger-step.ts';

export type Flow = { id: string; name: string };
export type Flows = { flows: readonly Flow[]; chains: readonly Flow[] };

/**
 * The valid flows and chains a setting or a trigger may name, none without a client: none of the project's, and one that a
 * trigger's form wrote is that trigger's alone. `list` is the read they come from, whose failure leaves them out.
 */
export const useFlows = ({
  client,
  clone,
}: {
  client: Api | null;
  clone: string | undefined;
}): Flows & { list: Asked<unknown> } => {
  const list = useAnswer(
    ['flows', 'list', clone ?? null],
    client && (() => client.GET('/api/flows', { params: { query: cloneQuery(clone) } })),
  );
  const read = dataOf(list.answered);
  return {
    list,
    flows: (read?.templates ?? []).flatMap((f) =>
      'error' in f || f.layer === 'project' || isStepFlow(f.id) ? [] : [f],
    ),
    chains: (read?.chains ?? []).flatMap((f) => ('error' in f ? [] : [f])),
  };
};
