// The limits of this machine, host.json in the watcher's state folder: the one reader that the watcher (packages/watcher/src/capacity.mts),
// config show, config schema and cedarloom config set --scope host share.
import { join } from 'node:path';
import { stateFolder } from '@cedarloom/shared/state';
import { readFile } from './files.mts';
import { MAX_WORKERS } from './settings-watch.mts';
import { codeOf, type Env, isObject, named, type Schema, shown } from './values.mts';

type Field = readonly [min: number, max: number, fallback: number, title: string, description: string];
// Each number by its key. The ones of load take a part of one too.
const NUMBERS = {
  'memory.reservePct': [0, 90, 10, 'Memory kept free', 'The percent of the machine\'s memory kept free.'],
  'memory.compressorPct': [1, 90, 25, 'Compression that stops starts', 'On macOS, the percent of total memory in the VM compressor at or above which no worker starts.'],
  'memory.hardCompressorPct': [1, 95, 35, 'Compression that pauses follow-ups', 'On macOS, the percent of total memory in the VM compressor at or above which running follow-ups pause; at least memory.compressorPct.'],
  'memory.minFreeMiB': [0, 65536, 64, 'Free memory that stops starts', 'The free memory in MiB at or below which no worker starts.'],
  'memory.hardMinFreeMiB': [0, 65536, 16, 'Free memory that pauses follow-ups', 'The free memory in MiB at or below which running follow-ups pause; at most memory.minFreeMiB.'],
  'cpu.holdPct': [10, 100, 85, 'CPU use that stops starts', 'The percent of CPU use above which no worker starts, but one where none runs.'],
  'cpu.hardPct': [10, 100, 98, 'CPU use that stops every start', 'The percent of CPU use above which no worker starts, even where none runs; at least cpu.holdPct.'],
  'load.holdPerCore': [0.1, 20, 1, 'Load that stops starts', 'The 1-minute load average per core at or above which no worker starts, but one where none runs; read only where the CPU use cannot be.'],
  'load.hardPerCore': [0.1, 20, 2, 'Load that stops every start', 'The 1-minute load average per core at or above which no worker starts, even where none runs; at least load.holdPerCore.'],
  'containers.idleMinutes': [1, 10080, 60, 'Minutes until containers stop', 'The minutes a job waits or is set aside after which the containers in its worktree stop.'],
} as const satisfies Record<string, Field>;
type NumberKey = keyof typeof NUMBERS;
const NUMBER_KEYS = Object.keys(NUMBERS) as NumberKey[];
const inParts = (key: NumberKey) => key.startsWith('load.');
// Each hard line against the one that holds starts: past memory's, follow-ups pause; past the processor's, not even a lone worker starts.
const PAIRS: [hard: NumberKey, rule: 'least' | 'most', hold: NumberKey][] = [
  ['memory.hardCompressorPct', 'least', 'memory.compressorPct'], ['memory.hardMinFreeMiB', 'most', 'memory.minFreeMiB'],
  ['cpu.hardPct', 'least', 'cpu.holdPct'], ['load.hardPerCore', 'least', 'load.holdPerCore'],
];
const KEYS = ['maxWorkers', ...NUMBER_KEYS, 'usage.enabled'];

type HostValues = Record<NumberKey, number> & { maxWorkers: number | 'auto'; 'usage.enabled': 'auto' | false };
export type HostConfig = { maxWorkers: number | 'auto'; reservePct: number; compressorPct: number; hardCompressorPct: number; minFreeMiB: number; hardMinFreeMiB: number; holdCpuPct: number; hardCpuPct: number; holdLoadPerCore: number; hardLoadPerCore: number; containerIdleMinutes: number; usage: 'auto' | false };

// Every value of host.json's text, null for no file, and the keys it sets: every field optional; anything else throws.
function valuesOf(text: string | null): { values: HostValues; set: Set<string> } {
  let doc: unknown;
  try { doc = JSON.parse(text ?? '{}'); } catch { throw new Error('host.json is no JSON'); }
  const found = new Map<string, unknown>();
  const read = (section: unknown, at: string) => {
    if (!isObject(section)) throw new Error(`host.json ${at.slice(0, -1) || 'itself'} is no object`);
    for (const [name, value] of Object.entries(section)) {
      const key = at + name;
      if (!name.includes('.') && KEYS.includes(key)) found.set(key, value);
      else if (!at && KEYS.some((k) => k.startsWith(`${key}.`))) read(value, `${key}.`);
      else throw new Error(`host.json names no setting ${shown(key)}`);
    }
  };
  read(doc, '');
  const isIn = (v: unknown, [min, max]: readonly [number, number, ...unknown[]], parts = false) => typeof v === 'number' && (parts ? Number.isFinite(v) : Number.isSafeInteger(v)) && v >= min && v <= max;
  const value = (key: string, fallback: unknown, fits: (v: unknown) => boolean, rule: string) => {
    if (!found.has(key)) return fallback;
    if (!fits(found.get(key))) throw new Error(`host.json ${key} must be ${rule}`);
    return found.get(key);
  };
  const values = Object.fromEntries([
    ['maxWorkers', value('maxWorkers', 'auto', (v) => v === 'auto' || isIn(v, [1, MAX_WORKERS]), `"auto" or a whole number from 1 to ${MAX_WORKERS}`)],
    ...NUMBER_KEYS.map((key) => {
      const [min, max, fallback] = NUMBERS[key], parts = inParts(key);
      return [key, value(key, fallback, (v) => isIn(v, NUMBERS[key], parts), `a ${parts ? '' : 'whole '}number from ${min} to ${max}`)];
    }),
    ['usage.enabled', value('usage.enabled', 'auto', (v) => v === 'auto' || v === false, '"auto" or false')],
  ]) as HostValues;
  for (const [hard, rule, hold] of PAIRS) if (rule === 'least' ? values[hard] < values[hold] : values[hard] > values[hold]) throw new Error(`host.json ${hard} must be at ${rule} ${hold}`);
  return { values, set: new Set(found.keys()) };
}

// host.json as the watcher reads it; throws on what it refuses.
export function parseHost(text: string | null): HostConfig {
  const { values: v } = valuesOf(text);
  return {
    maxWorkers: v.maxWorkers, reservePct: v['memory.reservePct'], compressorPct: v['memory.compressorPct'], hardCompressorPct: v['memory.hardCompressorPct'],
    minFreeMiB: v['memory.minFreeMiB'], hardMinFreeMiB: v['memory.hardMinFreeMiB'], holdCpuPct: v['cpu.holdPct'], hardCpuPct: v['cpu.hardPct'],
    holdLoadPerCore: v['load.holdPerCore'], hardLoadPerCore: v['load.hardPerCore'], containerIdleMinutes: v['containers.idleMinutes'], usage: v['usage.enabled'],
  };
}
export const HOST_DEFAULTS: HostConfig = parseHost(null);

export const hostFile = (env: Env = process.env) => join(stateFolder(env), 'watcher', 'host.json');

// The host keys as config show gives them: each with its value and the layer that set it, or the reason the watcher refuses the file,
// with which no worker starts.
type HostShown = { file: string; settings: Record<string, { value: number | string | false; layer: 'host' | 'default' }>; error: string | null };
export function hostShown(env: Env): HostShown {
  const file = hostFile(env);
  let text: string | null = null;
  try {
    try { text = readFile(file); } catch (e) { if (codeOf(e) !== 'ENOENT') throw e; }
    const { values, set } = valuesOf(text);
    return { file, settings: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, layer: set.has(key) ? 'host' : 'default' }])), error: null };
  } catch (e) { return { file, settings: {}, error: (e as Error).message }; }
}

// The form of host.json, which config schema gives as x-host.
export function hostForm(): Schema {
  const scoped = (form: Schema): Schema => ({ ...form, 'x-scopes': ['host'] });
  const object = (properties: Record<string, Schema>, description: string): Schema => ({ type: 'object', additionalProperties: false, properties, description });
  const section = (name: string, heading: string, description: string) => scoped(named(heading, object(Object.fromEntries(NUMBER_KEYS.filter((key) => key.startsWith(`${name}.`)).map((key) => {
    const [minimum, maximum, value, title, text] = NUMBERS[key];
    return [key.slice(name.length + 1), named(title, { type: inParts(key) ? 'number' : 'integer', minimum, maximum, default: value, description: text })];
  })), description)));
  return object({
    maxWorkers: scoped(named('Most workers on this computer', { anyOf: [{ const: 'auto' }, { type: 'integer', minimum: 1, maximum: MAX_WORKERS }], default: 'auto', description: 'The most workers at once on this machine; auto: one per core. A number in the user config\'s maxWorkers wins over this one.' })),
    memory: section('memory', 'Memory limits', 'The memory kept free beside the workers.'),
    cpu: section('cpu', 'CPU limits', 'The CPU use above which starts hold.'),
    load: section('load', 'Load limits', 'The load average that decides where the CPU use cannot be read.'),
    containers: section('containers', 'Containers of waiting workers', 'When the containers of a worker that waits stop.'),
    usage: scoped(named('Account usage check', object({ enabled: named('Check account usage', { enum: ['auto', false], default: 'auto', description: 'auto: the watcher reads each agent\'s account usage and holds starts near its usage lines. Off: it does not.' }) }, 'The account usage check.'))),
  }, 'The limits of this machine, in host.json in the watcher\'s state folder.');
}
