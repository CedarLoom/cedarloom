import {
  type FeatureStates,
  type Finding,
  isSecretSetting,
  type JsonValue,
  sameSaved,
  type SchemaNode,
  type SettingsRead,
} from '@cedarloom/core';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { Api } from './api.ts';
import { configKey } from './config-clone.ts';
import { type ConfigWriteTarget, pathOf, type RecommendedChange } from './config-rows.ts';
import { type Received, refusalText } from './load.tsx';
import { text } from './message.ts';
import { valueAt } from './setting-rows.ts';

/** What a config held at the place of a write before it, null for nothing, and what was written over it. */
export interface Replaced {
  target: ConfigWriteTarget;
  before: JsonValue;
  after: JsonValue;
}

/** `replaced` is null where the config could not be read before the write, so nothing can bring its value back. */
type WriteResult = { ok: true; findings: Finding[]; replaced: Replaced[] | null } | { ok: false; message: string };
type Posted = { ok: true; findings: Finding[] } | { ok: false; message: string };

interface BatchResult {
  applied: number;
  findings: Finding[];
  failed: { key: string; message: string } | null;
}

type Batch = BatchResult & { replaced: Replaced[] | null };

type ChangeOf = (held: JsonValue) => JsonValue | undefined;

export interface ConfigWriter {
  writing: boolean;
  /** Writes `value`, or what it makes of the value the config holds now; undefined writes nothing. */
  applyOne: (target: ConfigWriteTarget, value: JsonValue | ChangeOf) => Promise<WriteResult>;
  applyAll: (changes: RecommendedChange[]) => Promise<Batch>;
  /** Writes back what `replaced` held, unless one of them changed since. */
  takeBack: (replaced: readonly Replaced[]) => Promise<Posted>;
}

/** Reads cedarloom's config schema when available so the suggestions know enums and security effects. */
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

// What the configs hold at `targets` now, null for nothing; null where they cannot be read or keep one secret.
const heldAt = async (client: Api, targets: readonly ConfigWriteTarget[]): Promise<JsonValue[] | null> => {
  if (targets.some((target) => isSecretSetting(pathOf(target)[0] ?? ''))) return null;
  const { data } = await client.GET('/api/settings').catch(() => ({ data: undefined }));
  return data === undefined
    ? null
    : targets.map((target) => valueAt(data.values[target.scope], pathOf(target)) ?? null);
};

// Executes one write through `/api/features/switch` or `/api/settings`, cancelling in-flight reads
// before updating cache.
const postWrite = async (
  client: Api,
  queries: QueryClient,
  { target, value }: { target: ConfigWriteTarget; value: JsonValue },
): Promise<Posted> => {
  try {
    // The switch takes no null, which takes a feature out of the config.
    if (target.kind === 'feature' && value !== null) {
      const { data, error, response } = await client.POST('/api/features/switch', {
        body: { feature: target.feature, scope: target.scope, on: Boolean(value) },
      });
      if (data === undefined) return { ok: false, message: refusalText(error) };
      // A read that started before the write would answer with the features before it.
      await queries.cancelQueries({ queryKey: configKey('features', undefined) });
      queries.setQueryData<Received<FeatureStates>>(configKey('features', undefined), {
        answer: { data, response },
        kept: null,
      });
      return { ok: true, findings: data.findings };
    }
    const path = pathOf(target);
    const { data, error, response } = await client.POST('/api/settings', {
      body: { path, scope: target.scope, value },
    });
    if (data === undefined) return { ok: false, message: refusalText(error) };
    // A read that started before the write would answer with the settings before it.
    await queries.cancelQueries({ queryKey: configKey('settings', undefined) });
    queries.setQueryData<Received<SettingsRead>>(configKey('settings', undefined), {
      answer: { data, response },
      kept: null,
    });
    void queries.invalidateQueries({ queryKey: ['overrides'] });
    // A user-scope feature set here changes the features read of every clone.
    if (path[0] === 'features') await queries.invalidateQueries({ queryKey: ['features'] });
    return { ok: true, findings: [] };
  } catch (error) {
    reportError(error);
    return { ok: false, message: refusalText(undefined) };
  }
};

// Each write with what its place `held` before; two writes of one place are taken back as one.
const replacedBy = (
  writes: readonly { target: ConfigWriteTarget; value: JsonValue }[],
  held: readonly JsonValue[] | null,
): Replaced[] | null => {
  if (held === null) return null;
  const places = new Map<string, Replaced>();
  for (const [at, { target, value }] of writes.entries()) {
    const place = `${target.scope} ${pathOf(target).join('.')}`;
    places.set(place, { target, before: places.get(place)?.before ?? held[at] ?? null, after: value });
  }
  return [...places.values()];
};

// Writes one place; a change of what it holds needs that read, so it is refused where the config cannot be read.
const writeOne = async (
  client: Api,
  queries: QueryClient,
  target: ConfigWriteTarget,
  change: JsonValue | ChangeOf,
): Promise<WriteResult> => {
  const held = await heldAt(client, [target]);
  if (typeof change === 'function' && held === null) return { ok: false, message: refusalText(undefined) };
  const value = typeof change === 'function' ? change(held?.[0] ?? null) : change;
  if (value === undefined) return { ok: true, findings: [], replaced: [] };
  const result = await postWrite(client, queries, { target, value });
  return result.ok ? { ...result, replaced: replacedBy([{ target, value }], held) } : result;
};

// Writes back what `replaced` held, in turn, unless one of them changed since.
const writeBack = async (client: Api, queries: QueryClient, replaced: readonly Replaced[]): Promise<Posted> => {
  const now = await heldAt(
    client,
    replaced.map(({ target }) => target),
  );
  if (now === null) return { ok: false, message: refusalText(undefined) };
  if (!replaced.every(({ after }, at) => sameSaved(now[at] ?? null, after)))
    return { ok: false, message: text('ui.autonomy.stale') };
  return replaced.reduce<Promise<Posted>>(
    async (last, { target, before }) => {
      const result = await last;
      return result.ok ? postWrite(client, queries, { target, value: before }) : result;
    },
    Promise.resolve({ ok: true, findings: [] }),
  );
};

/** Writes `changes` in turn and stops at the first that fails: how many were written, and which one was not. */
export const writeBatch = async (
  client: Api,
  queries: QueryClient,
  changes: readonly RecommendedChange[],
): Promise<BatchResult> => {
  const findings: Finding[] = [];
  const step = async (index: number): Promise<BatchResult> => {
    const change = changes[index];
    if (change === undefined) return { applied: index, findings, failed: null };
    const result = await postWrite(client, queries, change);
    if (!result.ok) return { applied: index, findings, failed: { key: change.key, message: result.message } };
    findings.push(...result.findings);
    return step(index + 1);
  };
  return step(0);
};

/**
 * Writes the changes of the suggestions through `cedarloom config set` (via `/api/features/switch` or `/api/settings`) and
 * serializes all writes across agent tabs so at most one write runs at a time and refreshing `/api/config` after
 * every attempt.
 */
export const useConfigWrite = (client: Api): ConfigWriter => {
  const queries = useQueryClient();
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

  const applyOne = (target: ConfigWriteTarget, change: JsonValue | ChangeOf): Promise<WriteResult> => {
    if (locked.current) return Promise.resolve({ ok: false, message: refusalText(undefined) });
    return runExclusive(async () => {
      const result = await writeOne(client, queries, target, change);
      // Refresh even on failure: the CLI may have committed before its follow-up read failed.
      await refresh();
      return result;
    });
  };

  const applyAll = (changes: RecommendedChange[]): Promise<Batch> => {
    if (locked.current) {
      const failed = { key: '', message: refusalText(undefined) };
      return Promise.resolve({ applied: 0, findings: [], failed, replaced: null });
    }
    return runExclusive(async () => {
      const held = await heldAt(
        client,
        changes.map(({ target }) => target),
      );
      const outcome = await writeBatch(client, queries, changes);
      if (outcome.applied > 0 || outcome.failed !== null) await refresh();
      return { ...outcome, replaced: replacedBy(changes.slice(0, outcome.applied), held) };
    });
  };

  const takeBack = (replaced: readonly Replaced[]): Promise<Posted> => {
    if (locked.current) return Promise.resolve({ ok: false, message: refusalText(undefined) });
    return runExclusive(async () => {
      const undone = await writeBack(client, queries, replaced);
      await refresh();
      return undone;
    });
  };

  return { writing, applyOne, applyAll, takeBack };
};
