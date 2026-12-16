// Fails on a tracked tsconfig that is not strict: strict on and none of its flags turned off, and noUncheckedIndexedAccess,
// noImplicitOverride and noFallthroughCasesInSwitch on, read over its extends chain inside the repository. A package base (a
// framework's) is opaque and outranks the bases before it, so a config that extends one sets each strict flag itself or in a base after
// it. A solution config, with "files": [], no include and references only, compiles nothing: the configs it references must pass.
// Usage: node .github/scripts/tsconfig-check.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';

// The flags strict turns on, each of which a config can turn off again.
const STRICT = ['noImplicitAny', 'noImplicitThis', 'alwaysStrict', 'strictBindCallApply', 'strictBuiltinIteratorReturn', 'strictFunctionTypes', 'strictNullChecks', 'strictPropertyInitialization', 'useUnknownInCatchVariables'];
const EXTRA = ['noUncheckedIndexedAccess', 'noImplicitOverride', 'noFallthroughCasesInSwitch'];

// A tsconfig's JSON: comments, then trailing commas, outside strings dropped, as tsc reads it.
const keep = (m) => (m.startsWith('"') ? m : '');
const jsonc = (text) => JSON.parse(text.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, keep).replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, keep));

// The config at file with the compiler options of its chain inside the repository, the later over the earlier, and the packages it
// extends at any depth. A package may set any option, so it drops what the bases before it set.
function chain(file) {
  const config = jsonc(readFileSync(file, 'utf8'));
  let options = {};
  const packages = [];
  for (const base of [config.extends ?? []].flat()) {
    if (!base.startsWith('.')) { packages.push(base); options = {}; continue; }
    const read = chain(resolve(dirname(file), base.endsWith('.json') ? base : `${base}.json`));
    Object.assign(options, read.options);
    packages.push(...read.packages);
  }
  return { config, options: { ...options, ...config.compilerOptions }, packages };
}

// The errors of the config at file, each named by its path from root; a solution config's are those of the configs it references (a
// folder's tsconfig.json), each read once.
export function tsconfigErrors(file, root, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const { config, options, packages } = chain(file);
  if (Array.isArray(config.files) && !config.files.length && config.include === undefined && config.references) {
    return config.references.flatMap((r) => { const to = resolve(dirname(file), r.path); return tsconfigErrors(to.endsWith('.json') ? to : join(to, 'tsconfig.json'), root, seen); });
  }
  const at = relative(root, file);
  return [
    ...(options.strict === true ? [] : [`${at}: strict must be true`]),
    ...STRICT.flatMap((flag) => {
      if (options[flag] === false) return [`${at}: ${flag} turns a strict check off`];
      return packages.length && options[flag] !== true ? [`${at}: set ${flag} to true, as ${packages.join(', ')} may turn it off`] : [];
    }),
    ...EXTRA.filter((flag) => options[flag] !== true).map((flag) => `${at}: ${flag} must be true`),
  ];
}

if (isMain(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const files = execFileSync('/usr/bin/git', ['ls-files', '-z', '--', '*tsconfig*.json'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const errors = [...new Set(files.flatMap((path) => tsconfigErrors(resolve(root, path), root)))];
  for (const e of errors) console.log(`::error::${e}`);
  console.log(`${files.length} tsconfig files checked, ${errors.length} errors`);
  process.exit(errors.length ? 1 : 0);
}
