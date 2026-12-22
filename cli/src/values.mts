// Small helpers over values, files and text that the command's modules share.
import { readFileSync, realpathSync } from 'node:fs';

export const HOUR = 3_600_000;

export type Doc = Record<string, unknown>;
export const isObject = (v: unknown): v is Doc => v !== null && typeof v === 'object' && !Array.isArray(v);
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const readJson = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return undefined; } };

export const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };

export const gib = (bytes: number) => `${(bytes / 2 ** 30).toFixed(1)} GiB`;

export const printable = (text: string) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?');

export const quoted = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

export const warn = (text: string) => { console.error(`warning: ${text}`); process.exitCode = 1; };

export const LIMITS = { timeout: 5_000, killSignal: 'SIGKILL' } as const;
