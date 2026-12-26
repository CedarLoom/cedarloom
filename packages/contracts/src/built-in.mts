// The extensions that ship with CedarLoom, by id: each is the workspace package @cedarloom/extension-<id>, whose folder holds its manifest.
// The digest of that folder: a build writes one per extension to built-in.json in packages/extensions/src, and a run compares the folder with it.
// It imports Node's modules alone, as agent-files.mjs runs it without an install.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUILT_IN_EXTENSIONS = ['cswap', 'ponytail'] as const;
export type BuiltIn = (typeof BUILT_IN_EXTENSIONS)[number];
export const isBuiltIn = (id: string): id is BuiltIn => (BUILT_IN_EXTENSIONS as readonly string[]).includes(id);
export const builtInFolder = (id: BuiltIn) => dirname(realpathSync(fileURLToPath(import.meta.resolve(`@cedarloom/extension-${id}/package.json`))));

export const MANIFEST_FILE = 'cedarloom-extension.json';
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

// files: every file of the folder by its path and bytes. commit: the same without the manifest's version, which each release sets, so a
// release that leaves the extension's code alone leaves its grants and kept views.
export type FolderDigest = { files: string; commit: string };

// What Claude Code keeps in an agent plugin's folder (plugin/) inside its plugin cache while a session has it loaded: one file per process,
// written under a temporary name first, and left behind by a killed one. Passed over by name, unread, as it goes when its session ends. No
// agent loads a file from there, and no shipped file names one.
const IN_USE = /^plugin\/\.in_use\/\d+(?:\.tmp\.[0-9a-f]+)?$/;

/** The digest of folder, whose entries must all be files and folders: a link would lead to code the digest does not cover. */
export function digestOf(folder: string): FolderDigest {
  // Folder by folder, as a recursive readdirSync goes into a linked folder before the link is seen.
  const files = (at: string): string[] => readdirSync(join(folder, at), { withFileTypes: true }).flatMap((e) => {
    const path = `${at}${e.name}`;
    if (e.isDirectory()) return files(`${path}/`);
    if (!e.isFile()) throw new Error(`${path} is no regular file`);
    return IN_USE.test(path) ? [] : [path];
  });
  const paths = files('').sort();
  const lines = paths.map((path) => ({ path, data: readFileSync(join(folder, path)) }));
  const digest = (read: (line: { path: string; data: Buffer }) => string | Buffer) => hash(lines.map((l) => `${JSON.stringify(l.path)} ${hash(read(l))}\n`).join(''));
  return {
    files: digest(({ data }) => data),
    commit: digest(({ path, data }) => (path === MANIFEST_FILE ? JSON.stringify({ ...(JSON.parse(data.toString('utf8')) as object), version: undefined }) : data)),
  };
}
