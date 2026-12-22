// The modules of a folder, each a file with a default export: a new one is a new file and changes no list.
import { readdirSync } from 'node:fs';

// The files of folder by name: sources here, JavaScript in the npm package.
export const filesIn = (folder: URL) => new Map(readdirSync(folder).filter((f) => /\.m[jt]s$/.test(f)).map((f) => [f.slice(0, -4), f]));
export const loadFrom = async <T,>(folder: URL, file: string) => ((await import(new URL(file, folder).href)) as { default: T }).default;
