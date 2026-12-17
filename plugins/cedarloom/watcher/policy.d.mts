// Types of the policy.mjs exports that TypeScript sources import.
export const OWNER_ONLY: string[];
export const CHECK_DEFINITIONS: string[];
export const CHECK_DEFINITION_NAMES: string[];
export const OWNER_ONLY_NAMES: string[];
export const BRANCH: RegExp;
export const RATE_LIMIT: RegExp;
export function escaped(text: string, to?: string | ((c: string) => string)): string;
export function printableJson(value: unknown, space?: number): string;
export const PROVIDER_ENV: Record<string, import('../core/registry.mts').ProviderEnv>;
export function childEnv(): NodeJS.ProcessEnv;
export function watcherEnv(): NodeJS.ProcessEnv;
export function keep<K, V>(map: Map<K, V>, key: K, value: V): V;
export function sh(cwd: string, cmd: string, args: string[], timeout?: number, env?: Record<string, string>): string;
export function settings(output: string): [scope: string, key: string, value?: string][];
export const OWN: string[];
export function redacted(key: string): string;
export function partialClone(found: [scope: string, key: string, value?: string][]): boolean;
