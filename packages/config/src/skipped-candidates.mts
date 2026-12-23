// The model candidates the config loader skips: Colab's, colab/<Hugging Face repo id>, which nothing in CedarLoom serves. Left in, one
// counts as a hosted OpenCode model, and a worker starts on it and fails. Where modelServers maps colab to an extension's model
// server, they stay; so does the four-part model of an extension's batch provider.
import { runsOpenModels } from '@cedarloom/hosts/registry';

const COLAB = /^colab\/[^/]+\/[^/]+$/;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSkipped = (v: unknown) => isObject(v) && runsOpenModels(v['agent']) && typeof v['model'] === 'string' && COLAB.test(v['model']);

// value, a checked models section or candidate list at the key path at, without the skipped candidates, whose key paths go to skipped.
// A role that takes one candidate alone (fableFallback) waits instead.
export function served<T>(value: T, at: string, modelServers: object, skipped: string[] = []): T {
  if (Object.hasOwn(modelServers, 'colab')) return value;
  const kept = (v: unknown, key: string): unknown[] => {
    if (!isSkipped(v)) return [walk(v, key)];
    skipped.push(key);
    return [];
  };
  const walk = (v: unknown, key: string): unknown => (Array.isArray(v) ? v.flatMap((e, i) => kept(e, `${key}[${i}]`))
    : isObject(v) ? Object.fromEntries(Object.entries(v).map(([k, e]) => [k, k.startsWith('//') ? e : kept(e, `${key}.${k}`)[0] ?? 'wait']))
    : v);
  return walk(value, at) as T;
}

// The one notice for the skipped candidates of file, by their key paths; none where it has none.
export const skippedNotice = (file: string, skipped: string[]): string[] => (skipped.length
  ? [`${file}: ${skipped.join(', ')}: skipped, as CedarLoom no longer runs models on Colab; remove ${skipped.length === 1 ? 'this colab/ candidate' : 'these colab/ candidates'}, or map colab in modelServers to an extension's model server (models.judge takes an extension's batch provider instead)`] : []);
