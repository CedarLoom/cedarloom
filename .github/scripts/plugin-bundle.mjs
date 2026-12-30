// The release build of the plugin's pinned npm packages (docs/releasing.md#plugin-bundle). Every npm package under `dependencies` of the
// root package.json (a workspace package there, `workspace:`, is build.mjs's to write) is bundled with esbuild into <out>/<package>/index.cjs, or, for the files of the package that the root
// package.json's bundledEntries names, into <out>/<package>/<file>.cjs each, which the plugin imports by that path. Each has the
// license text of each package it bundles (the package itself and its dependencies), and the folder has one manifest, bundle.json, naming package, version and integrity as pnpm-lock.yaml
// pins them. The plugin build (build.mjs) copies <out> into each host's plugin as node_modules; main never holds it.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'yaml';

const PACKAGE_NAME = /^(?:@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/;
const LICENSE_FILE = /^(?:third[-_]party[-_])?(?:licen[cs]e|copying|notice)(?:[.-][a-z0-9.-]+)?$/i;
// The license text of a package that ships none, from its repository at the version pnpm-lock.yaml pins.
const KEPT = { '@sapphire/async-queue': 'sapphire.md', '@sapphire/snowflake': 'sapphire.md' };
const manifestName = 'bundle.json';
// A file of a package, relative to its folder, that bundledEntries may name.
const ENTRY_FILE = /^(?:(?!\.{1,2}\/)[\w.-]+\/)*[\w-]+(?:\.[\w-]+)*\.c?js$/;

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
// The version a lockfile entry names, without the peer suffix pnpm appends in parentheses.
const bare = (version) => String(version).replace(/\(.*$/, '');

const npmNames = (rootJson) => Object.entries(rootJson.dependencies ?? {}).flatMap(([name, spec]) => (spec.startsWith('workspace:') ? [] : [name])).sort();
/** The workspace packages under the dependencies of the repository at root, which the plugin imports: each one's name and its folder from root. */
export function workspacePackages(root) {
  const { dependencies = {} } = parse(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')).importers['.'];
  return Object.entries(dependencies).flatMap(([name, { version }]) => (version.startsWith('link:') ? [{ name, folder: version.slice('link:'.length) }] : []));
}

/** The package a path under a node_modules folder belongs to: its name and folder, null for a path outside any. */
export function packageOf(path) {
  const at = path.lastIndexOf('node_modules/');
  if (at < 0) return null;
  const parts = path.slice(at + 'node_modules/'.length).split('/');
  const name = parts[0]?.startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0];
  return name === undefined ? null : { name, folder: path.slice(0, at + 'node_modules/'.length) + name };
}

/** The files of the package in folder that hold its license texts. */
export function licenseFiles(folder) {
  const found = readdirSync(folder, { withFileTypes: true })
    .flatMap((e) => (e.isFile() && LICENSE_FILE.test(e.name) && readFileSync(join(folder, e.name), 'utf8').trim() !== '' ? [e.name] : []))
    .sort();
  // The texts of what a package holds compiled in, as standardwebhooks does.
  if (existsSync(join(folder, 'dist', 'THIRD_PARTY_LICENSES'))) found.push(join('dist', 'THIRD_PARTY_LICENSES'));
  const kept = KEPT[packageOf(folder.replaceAll('\\', '/'))?.name];
  if (!found.length && kept) found.push(relative(folder, fileURLToPath(new URL(`licenses/${kept}`, import.meta.url))));
  if (!found.length) throw new Error(`${folder} has no license text: it must ship with the bundle`);
  return found;
}

// The names the CommonJS file takes over from others by TypeScript's __exportStar.
const starNames = (file) => [...readFileSync(file, 'utf8').matchAll(/^__exportStar\(require\("([^"]+)"\), exports\);/gm)].flatMap(([, path]) => {
  const from = createRequire(file).resolve(path);
  return [...[...readFileSync(from, 'utf8').matchAll(/\bexports\.(\w+) = /g)].map(([, name]) => name), ...starNames(from)];
});

/** Bundles the dependencies of the repository at root into out; returns the manifest it wrote. */
export async function bundle({ root, out }) {
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty`);
  let esbuild;
  try { esbuild = createRequire(new URL('../../ci/tools/package.json', import.meta.url))('esbuild'); } catch (error) {
    throw new Error(`esbuild is not installed: run npm ci --prefix ci/tools (${error.message})`);
  }
  const { build, version: esbuildVersion } = esbuild;
  const rootJson = readJson(join(root, 'package.json'));
  const names = npmNames(rootJson);
  const entries = rootJson.bundledEntries ?? {};
  for (const [name, list] of Object.entries(entries)) {
    if (!names.includes(name)) throw new Error(`bundledEntries names ${name}, which is no dependency of the root package.json`);
    if (!Array.isArray(list) || !list.length || !list.every((path) => typeof path === 'string')) throw new Error(`bundledEntries.${name} must be a list of file paths`);
  }
  const lock = parse(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8'));
  const locked = lock.importers?.['.']?.dependencies ?? {};
  const requireFromRoot = createRequire(join(root, 'package.json'));
  const packages = [];
  for (const name of names) {
    if (!PACKAGE_NAME.test(name)) throw new Error(`${name} is no package name`);
    const pinned = locked[name];
    if (pinned === undefined) throw new Error(`pnpm-lock.yaml pins no ${name} under the root's dependencies`);
    const installed = readJson(join(root, 'node_modules', name, 'package.json'));
    if (installed.version !== bare(pinned.version)) throw new Error(`${name}: installed ${installed.version}, lockfile ${bare(pinned.version)}: run pnpm install --frozen-lockfile`);
    const paths = entries[name] ?? ['.'];
    const folder = join(out, name);
    const bundled = new Map();
    const exported = {};
    for (const path of paths) {
      const file = path === '.' ? requireFromRoot.resolve(name) : join(root, 'node_modules', name, path);
      if (path !== '.' && (!ENTRY_FILE.test(path) || !existsSync(file))) throw new Error(`${name}: bundledEntries names ${path}, which is no .js or .cjs file of the package`);
      if (!/\.c?js$/.test(file)) throw new Error(`${name}: its entry ${file} is no CommonJS file, which the bundle needs`);
      const target = path === '.' ? 'index.cjs' : `${path.replace(/\.c?js$/, '')}.cjs`;
      // The line by which Node reads the export names of a file esbuild made: it leaves that line out where such a file is the entry.
      const exportNames = /^0 && \(module\.exports = \{[^}]*\}\);/m.exec(readFileSync(file, 'utf8'))?.[0] ?? '';
      const stars = [...new Set(starNames(file))].filter((star) => !['default', '__esModule'].includes(star));
      const built = await build({
        entryPoints: [file], outfile: join(folder, target), absWorkingDir: root, bundle: true, platform: 'node', format: 'cjs', target: 'node22',
        // A package that imports another dependency of the root keeps loading it from its own folder.
        external: names.flatMap((n) => (n === name ? [] : [n, `${n}/*`])),
        legalComments: 'none', metafile: true, logLevel: 'silent',
        banner: { js: `// ${name}@${bare(pinned.version)}, bundled by .github/scripts/plugin-bundle.mjs at release; its license texts are in licenses/.` },
        // Node reads the names of a CommonJS file from its text, where esbuild leaves none of an __exportStar. This never runs.
        footer: { js: stars.length ? `0 && (module.exports = { ${stars.join(', ')} });` : exportNames },
      });
      exported[path === '.' ? '.' : `./${path}`] = `./${target}`;
      for (const input of Object.keys(built.metafile.inputs)) {
        const found = packageOf(input.replaceAll('\\', '/'));
        if (found === null) throw new Error(`${name}: bundled ${input}, which lies in no package`);
        bundled.set(found.folder, found.name);
      }
    }
    for (const [depFolder, dep] of [...bundled].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const meta = readJson(join(root, depFolder, 'package.json'));
      const entryOfLock = lock.packages?.[`${dep}@${meta.version}`];
      const integrity = entryOfLock?.resolution?.integrity;
      if (typeof integrity !== 'string') throw new Error(`${name}: bundled ${dep}@${meta.version}, which pnpm-lock.yaml does not pin`);
      for (const file of licenseFiles(join(root, depFolder))) {
        const target = join(folder, 'licenses', `${dep}@${meta.version}`, basename(file));
        mkdirSync(dirname(target), { recursive: true });
        copyFileSync(join(root, depFolder, file), target);
      }
      packages.push({ name: dep, version: meta.version, integrity, license: meta.license ?? null, bundledIn: name });
    }
    writeFileSync(join(folder, 'package.json'), `${JSON.stringify({ name, version: installed.version, license: installed.license, ...(exported['.'] ? { main: exported['.'] } : {}), exports: exported }, null, 2)}\n`);
  }
  const manifest = { generatedBy: '.github/scripts/plugin-bundle.mjs', esbuild: esbuildVersion, packages };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, manifestName), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

// The bundle gives Node the names the package gives it: the same exports in the namespace of an import of either. It runs the code
// of each package, so the tests run it and the release job, which holds the attestation token, does not.
export async function sameExports({ root, out }) {
  const rootJson = readJson(join(root, 'package.json'));
  for (const name of npmNames(rootJson)) {
    for (const path of rootJson.bundledEntries?.[name] ?? ['.']) {
      const specifier = path === '.' ? name : `${name}/${path}`;
      const target = path === '.' ? 'index.cjs' : `${path.replace(/\.c?js$/, '')}.cjs`;
      const source = await import(pathToFileURL(createRequire(join(root, 'package.json')).resolve(specifier)).href);
      const built = await import(pathToFileURL(join(realpathSync(out), name, target)).href);
      const keys = (ns) => Object.keys(ns).sort().join(',');
      if (keys(source) !== keys(built)) throw new Error(`${specifier}: the bundle exports ${keys(built)}, the package ${keys(source)}`);
    }
  }
}
