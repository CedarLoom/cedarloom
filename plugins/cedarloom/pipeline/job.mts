// The job folder of one pipeline step (docs/pipeline.md, The job folder): job.json and the files the step writes. A step writes
// only through writeJson, so two jobs never share a file.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { REPO_NAME } from '../skills/workflow/config.mts';

type Job = { repo: string; issue: number; clone: string };

// A plain lower-case file name, so a name cannot leave the folder or meet another file by case.
const NAME = /^[a-z][a-z0-9-]*\.json$/;

function jobFile(folder: string, name: string): string {
  if (!NAME.test(name)) throw new Error(`${name} is no plain file name of a job folder`);
  return join(folder, name);
}

// Written through a temporary file and a rename, so a reader never sees half a file.
export function writeJson(folder: string, name: string, value: unknown): void {
  const path = jobFile(folder, name);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

export function readJob(folder: string): Job {
  const { repo, issue, clone } = JSON.parse(readFileSync(jobFile(folder, 'job.json'), 'utf8')) as Partial<Record<keyof Job, unknown>>;
  if (typeof repo !== 'string' || !REPO_NAME.test(repo) || typeof issue !== 'number' || !Number.isSafeInteger(issue) || issue < 1
    || typeof clone !== 'string' || !isAbsolute(clone)) {
    throw new Error(`${join(folder, 'job.json')} needs repo (owner/name), issue (a number) and clone (an absolute path)`);
  }
  return { repo, issue, clone };
}
