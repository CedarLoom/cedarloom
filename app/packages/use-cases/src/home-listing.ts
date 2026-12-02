import { type Dirent, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { filesBelow } from './files-below.ts';

/** The regular files and the links below a folder, by their paths relative to it with "/" as separator. */
export const listing = (folder: string): { files: string[]; links: string[] } => {
  const links: string[] = [];
  const list = (path: string): Dirent[] => {
    const entries = readdirSync(path, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) links.push(relative(folder, join(path, entry.name)).split(sep).join('/'));
    }
    return entries;
  };
  const files = filesBelow(folder, list);
  return { files, links };
};
