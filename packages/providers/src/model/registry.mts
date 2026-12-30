// The model providers' registry: the routes, the one each open model runs on now, which decides where an API key goes.
import { alibaba } from './alibaba.mts';
import type { Env, ModelProvider, RouteState } from '@cedarloom/contracts/model';
import { deepseek } from './deepseek.mts';
import { minimax } from './minimax.mts';
import { mistral } from './mistral.mts';
import { moonshotai } from './moonshotai.mts';
import { openaiCompatible } from './openai-compatible.mts';
import { openrouter } from './openrouter.mts';
import { zai } from './zai.mts';

// In the order a pick tries them: OpenRouter first, then the makers' APIs, then a self-hosted OpenAI-compatible endpoint.
export const MODEL_PROVIDERS: ModelProvider[] = [openrouter, deepseek, moonshotai, zai, minimax, alibaba, mistral, openaiCompatible];

// Each answer within PROBE_MS.
const PROBE_MS = 5_000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

const idOf = (p: ModelProvider, model: string) => (p.ids === 'any' ? model : p.ids[model]);

// The ids a route serves now, by its GET /models answer, or why it takes no model: an address that gets no key, a refused credential, a
// rate limit, an outage. A route with a probe must answer it too. Sends credentials only over https:// or loopback http://, and follows
// no redirect. Never throws, and no reason holds the key or the address.
async function served(p: ModelProvider, endpoint: { baseUrl: string; key?: string }, fetcher: typeof fetch): Promise<Set<unknown> | string> {
  let base: URL;
  try { base = new URL(endpoint.baseUrl); } catch { return 'its address is no URL'; }
  if (base.protocol !== 'https:' && base.protocol !== 'http:') return 'its address is no https:// or http:// URL';
  if ((endpoint.key || base.username || base.password) && base.protocol !== 'https:' && !LOOPBACK.has(base.hostname)) return 'its address needs https://, as it gets a key';
  const signal = AbortSignal.timeout(PROBE_MS);
  const ask = async (path: string) => {
    const target = new URL(base);
    target.pathname = `${target.pathname.replace(/\/+$/, '')}${path}`;
    return fetcher(target.href, { headers: endpoint.key ? { authorization: `Bearer ${endpoint.key}` } : {}, redirect: 'error', signal });
  };
  try {
    const answers = await Promise.all(['/models', ...(p.probe ? [p.probe] : [])].map(ask));
    const refused = answers.find((a) => !a.ok);
    if (refused) return `it answered with status ${refused.status}${refused.status === 401 || refused.status === 403 ? ', so it refuses the key' : ''}`;
    const body = (await answers[0]!.json()) as { data?: ({ id?: unknown; aliases?: unknown } | null)[] } | null;
    // Mistral names a model's other callable ids in its aliases (https://docs.mistral.ai/api/endpoint/models).
    return Array.isArray(body?.data) ? new Set(body.data.flatMap((m) => [m?.id, ...(Array.isArray(m?.aliases) ? m.aliases as unknown[] : [])])) : 'it answered no model list';
  } catch {
    return 'it did not answer with a model list';
  }
}

// What each configured route that maps one of models does with them now, in the order a pick tries them. Each is asked once, all of them
// in parallel.
export async function routeStates(models: string[], env: Env, providers: ModelProvider[] = MODEL_PROVIDERS, fetcher: typeof fetch = fetch): Promise<RouteState[]> {
  const states = await Promise.all(providers.map(async (p): Promise<RouteState[]> => {
    const endpoint = p.endpoint(env), mapped = models.filter((m) => idOf(p, m) !== undefined);
    if (!endpoint || !mapped.length) return [];
    const ids = await served(p, endpoint, fetcher);
    if (typeof ids === 'string') return [{ name: p.name, serves: [], lacks: [], why: ids }];
    return [{ name: p.name, serves: mapped.filter((m) => ids.has(idOf(p, m))), lacks: mapped.flatMap((m) => (ids.has(idOf(p, m)) ? [] : [idOf(p, m)!])) }];
  }));
  return states.flat();
}

// The OpenCode model of each grade table name: its first route that is configured, takes the credential and lists it now, as
// <provider>/<id>; null where none does, so a pick treats the model as absent.
export async function routes(models: string[], env: Env, providers: ModelProvider[] = MODEL_PROVIDERS, fetcher: typeof fetch = fetch): Promise<Record<string, string | null>> {
  const states = await routeStates(models, env, providers, fetcher);
  return Object.fromEntries(models.map((model) => {
    const at = states.find((s) => s.serves.includes(model));
    const p = providers.find(({ name }) => name === at?.name);
    return [model, p ? `${p.name}/${idOf(p, model)}` : null];
  }));
}
