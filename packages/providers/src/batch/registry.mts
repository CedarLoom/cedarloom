// The batch providers' registry: the implementation a judge candidate's model names (contract.mts).
import { colab } from './colab.mts';
import type { BatchProvider } from '@cedarloom/contracts/batch';
import { declaresBatch, extensionBatch } from './extension.mts';

const PROVIDERS: Record<string, BatchProvider> = { colab };

// The provider and model a candidate's model names on agent, or null where no batch provider runs it.
export function batchOf(agent: string, model: string, env: NodeJS.ProcessEnv = process.env): { provider: BatchProvider; model: string } | null {
  if (agent !== 'opencode') return null;
  const parts = model.split('/');
  // An extension's <extension id>/<provider>/<org>/<repo> where an installed extension declares that batch provider, which
  // packages/extensions/src/batch.mts verifies before it runs, else a built-in's <provider>/<org>/<repo>; a hosted model of four parts is neither.
  if (parts.length === 4) {
    const [id = '', name = '', org = '', repo = ''] = parts;
    return declaresBatch(id, name, env) ? { provider: extensionBatch(`${id}/${name}`), model: `${org}/${repo}` } : null;
  }
  const [route = '', ...rest] = parts;
  const provider = rest.length && Object.hasOwn(PROVIDERS, route) ? PROVIDERS[route] : undefined;
  return provider ? { provider, model: rest.join('/') } : null;
}
