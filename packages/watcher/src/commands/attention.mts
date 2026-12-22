// The subcommand attention: the owner's marks (attention-marks.mts).
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { ENTRY_ID, isMarks, marked } from '../attention-marks.mts';
import { ATTENTION, DIR, edited, message, readJson, writeJson } from '../common.mts';
import { ATTENTION_USAGE } from './usage.mts';

// `attention list | attention seen|resolve|restore <id>...`: the cedarloom command's read or edit of attention.json, an edit under its
// lock. Returns the marks after it.
export function attentionCommand(rest: string[]) {
  const [verb = '', ...ids] = rest;
  const read = (): unknown => { try { return readJson<unknown>(ATTENTION, []); } catch (e) { throw new Error(`${ATTENTION}: not read, fix or remove it first: ${message(e)}`); } };
  const checked = (list: unknown) => { if (!isMarks(list)) throw new Error(`${ATTENTION}: not a list of attention marks, fix or remove it first`); return list; };
  if (verb === 'list' && !ids.length) return { marks: checked(read()) };
  if (!(verb === 'seen' || verb === 'resolve' || verb === 'restore') || !ids.length || !ids.every((id) => ENTRY_ID.test(id))) throw new Error(`usage: cedarloom.mts ${ATTENTION_USAGE}`);
  // Private repository names: the state folder is its owner's only, as the watcher's start makes it.
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  chmodSync(join(DIR, '..'), 0o700);
  return edited(ATTENTION, () => {
    const next = marked(checked(read()), verb, [...new Set(ids)], new Date().toISOString());
    writeJson(ATTENTION, next);
    return { marks: next };
  });
}
