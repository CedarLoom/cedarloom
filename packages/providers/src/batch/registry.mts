// The batch providers' registry: the implementation a judge candidate's model names (contract.mts).
import type { BatchProvider } from '@cedarloom/contracts/batch';
import { runsOpenModels } from '@cedarloom/hosts/registry';
import { declaresBatch, extensionBatch } from './extension.mts';

// The provider and model a candidate's model names on agent, or null where no batch provider runs it: a model is
// <extension id>/<provider>/<org>/<repo> where an installed extension declares that batch provider, which packages/extensions/src/batch.mts verifies
// before it runs, else a hosted one.
export function batchOf(agent: string, model: string, env: NodeJS.ProcessEnv = process.env): { provider: BatchProvider; model: string } | null {
  const [id = '', name = '', org = '', repo = '', ...more] = model.split('/');
  if (!runsOpenModels(agent) || !repo || more.length || !declaresBatch(id, name, env)) return null;
  return { provider: extensionBatch(`${id}/${name}`), model: `${org}/${repo}` };
}
