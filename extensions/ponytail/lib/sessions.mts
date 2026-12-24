import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** What the band ledger measured for a project: its agent sessions and what they cost. */
export interface Sessions {
  readonly count: number;
  readonly costUsd: number;
}

// The records of a CSV text, each a list of fields: commas and line breaks split them outside double quotes, and "" in
// quotes is one quote, so a quoted field may span lines.
function records(text: string): string[][] {
  const out: string[][] = [];
  let record: string[] = [];
  for (const [, raw = '', end = ''] of text.matchAll(/("(?:[^"]|"")*"|[^,\r\n"]*)(,|\r?\n|$)/g)) {
    record.push(raw.startsWith('"') ? raw.slice(1, -1).replaceAll('""', '"') : raw);
    if (end === ',') continue;
    out.push(record);
    record = [];
    if (end === '') break;
  }
  return out.filter((fields) => fields.length > 1 || fields[0] !== '');
}

/**
 * The sessions the pinned package's band ledger keeps for project in folder (a session per record under a header that names
 * `cost_usd`, in the file the band names after the project), or null where it keeps none.
 */
// shortcut: a project is its folder's name, as the band names it, so two clones of one name share a ledger; key it by path once the band does.
export function sessionsOf(folder: string, project: string): Sessions | null {
  let text: string;
  try {
    // The band's file name for a project: each character but a word character, dot or hyphen as an underscore.
    text = readFileSync(join(folder, `${project.replace(/[^\w.-]/g, '_')}.csv`), 'utf8');
  } catch (error) {
    if (error !== null && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  const [header = [], ...rows] = records(text);
  const cost = header.indexOf('cost_usd');
  if (cost === -1 || rows.length === 0) return null;
  return { count: rows.length, costUsd: rows.reduce((sum, row) => sum + (Number(row[cost]) || 0), 0) };
}
