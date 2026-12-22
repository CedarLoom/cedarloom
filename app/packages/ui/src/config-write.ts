import type { FeatureStates, Finding, JsonValue, SchemaNode, SettingsRead } from '@cedarloom/core';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { use, useRef, useState } from 'react';
import type { Api } from './api.ts';
import { CloneContext, cloneQuery, configKey } from './config-clone.ts';
import type { ConfigWriteTarget, RecommendedChange } from './config-rows.ts';
import { type Received, refusalText } from './load.tsx';

export type WriteResult = { ok: true; findings: Finding[] } | { ok: false; message: string };

interface BatchResult {
  applied: number;
  findings: Finding[];
  failed: { key: string; message: string } | null;
}

export interface ConfigWriter {
  writing: boolean;
  applyOne: (target: ConfigWriteTarget, value: JsonValue) => Promise<WriteResult>;
  applyAll: (changes: RecommendedChange[]) => Promise<BatchResult>;
}

/** Reads cedarloom's config schema when available so the Config tab knows enums and security effects. */
export const useConfigSchema = (client: Api): { schema: SchemaNode | undefined; pending: boolean } => {
  const { data, isPending } = useQuery<SchemaNode | null>({
    queryKey: ['config-schema'],
    queryFn: async () => {
      try {
        const { data: settings } = await client.GET('/api/settings');
        return settings?.schema ?? null;
      } catch {
        return null;
      }
    },
  });
  return { schema: data ?? undefined, pending: isPending };
};

// Executes one write in the clone `clone` through `/api/features/switch` or `/api/settings`, cancelling in-flight reads
// before updating cache.
const postWrite = async (
  client: Api,
  queries: QueryClient,
  clone: string | undefined,
  { target, value }: { target: ConfigWriteTarget; value: JsonValue },
): Promise<WriteResult> => {
  const query = cloneQuery(clone);
  try {
    if (target.kind === 'feature') {
      const { data, error, response } = await client.POST('/api/features/switch', {
        params: { query },
        body: { feature: target.feature, scope: target.scope, on: Boolean(value) },
      });
      if (data === undefined) return { ok: false, message: refusalText(error) };
      // A read that started before the write would answer with the features before it.
      await queries.cancelQueries({ queryKey: configKey('features', clone) });
      queries.setQueryData<Received<FeatureStates>>(configKey('features', clone), {
        answer: { data, response },
        kept: null,
      });
      return { ok: true, findings: data.findings };
    }
    const { data, error, response } = await client.POST('/api/settings', {
      params: { query },
      body: { path: target.path, scope: target.scope, value },
    });
    if (data === undefined) return { ok: false, message: refusalText(error) };
    // A read that started before the write would answer with the settings before it.
    await queries.cancelQueries({ queryKey: configKey('settings', clone) });
    queries.setQueryData<Received<SettingsRead>>(configKey('settings', clone), {
      answer: { data, response },
      kept: null,
    });
    // A user-scope feature set here changes the features read of every clone.
    if (target.path[0] === 'features') await queries.invalidateQueries({ queryKey: ['features'] });
    return { ok: true, findings: [] };
  } catch (error) {
    reportError(error);
    return { ok: false, message: refusalText(undefined) };
  }
};

/** Writes `changes` in turn and stops at the first that fails: how many were written, and which one was not. */
export const writeBatch = async (
  client: Api,
  queries: QueryClient,
  clone: string | undefined,
  changes: readonly RecommendedChange[],
): Promise<BatchResult> => {
  const findings: Finding[] = [];
  const step = async (index: number): Promise<BatchResult> => {
    const change = changes[index];
    if (change === undefined) return { applied: index, findings, failed: null };
    const result = await postWrite(client, queries, clone, change);
    if (!result.ok) return { applied: index, findings, failed: { key: change.key, message: result.message } };
    findings.push(...result.findings);
    return step(index + 1);
  };
  return step(0);
};

/**
 * Writes Config tab changes through `cedarloom config set` (via `/api/features/switch` or `/api/settings`) in the picked
 * clone, serializing all writes across agent tabs so at most one write runs at a time and refreshing `/api/config` after
 * every attempt.
 */
export const useConfigWrite = (client: Api): ConfigWriter => {
  const queries = useQueryClient();
  const clone = use(CloneContext);
  const [writing, setWriting] = useState(false);
  const locked = useRef(false);

  const refresh = (): Promise<void> => queries.invalidateQueries({ queryKey: ['config'] });

  const runExclusive = async <T>(work: () => Promise<T>): Promise<T> => {
    locked.current = true;
    setWriting(true);
    try {
      return await work();
    } finally {
      locked.current = false;
      setWriting(false);
    }
  };

  const applyOne = (target: ConfigWriteTarget, value: JsonValue): Promise<WriteResult> => {
    if (locked.current) return Promise.resolve({ ok: false, message: refusalText(undefined) });
    return runExclusive(async () => {
      const result = await postWrite(client, queries, clone, { target, value });
      // Refresh even on failure: the CLI may have committed before its follow-up read failed.
      await refresh();
      return result;
    });
  };

  const applyAll = (changes: RecommendedChange[]): Promise<BatchResult> => {
    if (locked.current) {
      return Promise.resolve({ applied: 0, findings: [], failed: { key: '', message: refusalText(undefined) } });
    }
    return runExclusive(async () => {
      const outcome = await writeBatch(client, queries, clone, changes);
      if (outcome.applied > 0 || outcome.failed !== null) await refresh();
      return outcome;
    });
  };

  return { writing, applyOne, applyAll };
};
