// The plugin build (docs/development.md#host-bundles): one plugin per host in <out>/<host>/, from plugins/cedarloom and the
// lockfile. esbuild turns each .mts module into a .mjs at the same path, unbundled: modules find their own files by
// import.meta.url, which bundling would move. Each bundle holds the shared code, the files of its own host and none of another's
// (HOST_FILES), the host files agent-files.mjs generates, the npm packages the plugin imports (plugin-bundle.mjs) with their
// license texts, LICENSE and THIRD_PARTY_LICENSES.md. Source maps go to <out>/sourcemaps/<host>/, outside every bundle, so no
// agent loads them. Script paths in skill texts, hook maps and code name the .mjs files.
// Usage: node .github/scripts/build.mjs [--out <empty or missing folder, default dist/plugins>]
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { files as generatedFiles } from './agent-files.mjs';
import { isMain } from './main.mjs';
import { bundle } from './plugin-bundle.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE = 'plugins/cedarloom';

// The files only one host loads, by path from the plugin folder: a folder ends in /. Every other file is shared.
export const HOST_FILES = {
  'claude-code': ['.claude-plugin/', 'claude-code/', 'hooks/claude-code.json'],
  codex: ['.codex-plugin/', 'codex/', 'hooks/codex.json'],
  antigravity: ['.antigravity-plugin/', 'agents/', 'rules/', 'hooks.json', 'hooks/antigravity.mts'],
  opencode: ['opencode/', 'package.json', 'hooks/opencode.mts'],
};
export const HOSTS = Object.keys(HOST_FILES);
// What no bundle holds: the tests and installed packages.
const LEFT_OUT = ['test/', 'node_modules/'];
const TEXT = /\.(?:md|json|toml|ya?ml|txt)$/;

const under = (path, list) => list.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p));
/** The host whose own file path is, or null for a shared file. */
export const ownerOf = (path) => HOSTS.find((host) => under(path, HOST_FILES[host])) ?? null;

// A path's .mts script names as the bundle has them. Only a name that ends a path or a word does: `x.mts` in text and code alike.
export const toMjs = (text) => text.replace(/(?<=[\w-])\.mts\b/g, '.mjs');

function walk(folder, base = '') {
  return readdirSync(join(folder, base), { withFileTypes: true }).flatMap((e) => {
    const path = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return under(`${path}/`, LEFT_OUT) ? [] : walk(folder, path);
    return e.isFile() ? [path] : [];
  });
}

function esbuildOf() {
  try { return createRequire(new URL('../tools/package.json', import.meta.url))('esbuild'); } catch (error) {
    throw new Error(`esbuild is not installed: run npm ci --prefix .github/tools (${error.message})`);
  }
}

/** Builds every host's bundle into out; returns, per host, the files it wrote. */
export async function build({ out = join(root, 'dist/plugins'), from = root } = {}) {
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty`);
  const { build: esbuild } = esbuildOf();
  const plugin = join(from, SOURCE);
  const sources = walk(plugin);
  const generated = new Map(generatedFiles());
  const vendored = join(out, '.vendored');
  await bundle({ root: from, out: vendored });
  const written = {};
  for (const host of HOSTS) {
    const dir = join(out, host);
    const own = (path) => [null, host].includes(ownerOf(path));
    const paths = [...new Set([...sources, ...generated.keys()])].filter(own).sort((a, b) => (a < b ? -1 : 1));
    const modules = paths.filter((p) => p.endsWith('.mts'));
    // Each module alone, with its specifiers and path strings renamed; maps kept in memory and written outside the bundle.
    const result = await esbuild({
      entryPoints: modules.map((p) => join(plugin, p)), outbase: plugin, outdir: dir, outExtension: { '.js': '.mjs' }, bundle: false,
      platform: 'node', format: 'esm', target: 'node22', sourcemap: 'external', legalComments: 'eof', write: false, logLevel: 'silent',
      plugins: [{ name: 'mjs-paths', setup: (b) => b.onLoad({ filter: /\.mts$/ }, (args) => ({ contents: toMjs(readFileSync(args.path, 'utf8')), loader: 'ts' })) }],
    });
    for (const file of result.outputFiles) {
      const path = relative(dir, file.path).split('\\').join('/');
      const target = path.endsWith('.map') ? join(out, 'sourcemaps', host, path) : file.path;
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.contents);
    }
    for (const path of paths.filter((p) => !p.endsWith('.mts'))) {
      const target = join(dir, path);
      mkdirSync(dirname(target), { recursive: true });
      const text = generated.get(path) ?? (TEXT.test(path) ? readFileSync(join(plugin, path), 'utf8') : null);
      if (text === null) copyFileSync(join(plugin, path), target, 0);
      else writeFileSync(target, toMjs(text));
    }
    copyVendored(vendored, join(dir, 'node_modules'));
    copyFileSync(join(from, 'LICENSE'), join(dir, 'LICENSE'));
    writeFileSync(join(dir, 'THIRD_PARTY_LICENSES.md'), thirdParty(vendored));
    written[host] = walk(dir);
    const problems = bundleProblems(dir, host);
    if (problems.length) throw new Error(`${host}:\n${problems.join('\n')}`);
  }
  rmSync(vendored, { recursive: true });
  return written;
}

function copyVendored(from, to) {
  for (const path of walk(from)) {
    mkdirSync(dirname(join(to, path)), { recursive: true });
    copyFileSync(join(from, path), join(to, path));
  }
}

// One file with every vendored package's name, version and license texts, beside the per-package licenses/ folders.
function thirdParty(vendored) {
  const { packages } = JSON.parse(readFileSync(join(vendored, 'bundle.json'), 'utf8'));
  const parts = packages.map(({ name, version, license, bundledIn }) => {
    const folder = join(vendored, bundledIn, 'licenses', `${name}@${version}`);
    const texts = readdirSync(folder).sort().map((f) => readFileSync(join(folder, f), 'utf8').trim());
    return `## ${name}@${version} (${license ?? 'see the text'})\n\n${texts.map((t) => `\`\`\`text\n${t}\n\`\`\``).join('\n\n')}`;
  });
  return `# Third-party licenses\n\nThe npm packages this plugin bundles, as pnpm-lock.yaml pins them.\n\n${parts.join('\n\n')}\n`;
}

// A relative path a module imports or reads, as its code names it in a string.
const RELATIVE = /(['"`])(\.{1,2}\/[^'"`$\s]*?\.(?:mjs|json|md|cjs))\1/g;
// A script path in a skill text: <this skill's folder>/..., <skill folder>/..., or a plugin root variable in a hook map.
const SKILL_PATH = /<(?:this skill's folder|skill folder)>\/([^\s`)'"]+?\.mjs)\b/g;
const ROOT_PATH = /(?:\$\{CLAUDE_PLUGIN_ROOT\}|\$PLUGIN_ROOT|<plugin folder>)\/([^\s`)'"]+?\.mjs)\b|(?<=["\s])\.\/([\w./-]+?\.mjs)\b/g;

/** Why the bundle in dir is no complete plugin of host alone: another host's file, a .mts left, or a path that names no file. */
export function bundleProblems(dir, host) {
  const problems = [];
  for (const path of walk(dir)) {
    if (path.startsWith('node_modules/')) continue;
    const owner = ownerOf(toMtsName(path));
    if (owner !== null && owner !== host) problems.push(`${path}: a file of ${owner}`);
    if (path.endsWith('.mts') || path.endsWith('.map')) problems.push(`${path}: no bundle holds .mts sources or source maps`);
    if (!/\.(?:mjs|md|json|toml)$/.test(path)) continue;
    const text = readFileSync(join(dir, path), 'utf8');
    const missing = (target) => !existsSync(target) || !statSync(target).isFile();
    if (path.endsWith('.mjs')) {
      for (const [, , ref] of text.matchAll(RELATIVE)) if (missing(join(dir, posix.dirname(path), ref))) problems.push(`${path}: names ${ref}, which the bundle lacks`);
    } else {
      const skill = path.match(/^skills\/[^/]+/)?.[0];
      if (skill) for (const [, ref] of text.matchAll(SKILL_PATH)) if (missing(join(dir, skill, ref))) problems.push(`${path}: names ${ref} in ${skill}, which the bundle lacks`);
      if (!path.startsWith('providers/agent/')) {
        for (const m of text.matchAll(ROOT_PATH)) { const ref = m[1] ?? m[2]; if (missing(join(dir, ref))) problems.push(`${path}: names ${ref}, which the bundle lacks`); }
      }
    }
  }
  return problems;
}

// The source name of a bundle path, for HOST_FILES, which names sources.
const toMtsName = (path) => path.replace(/\.mjs$/, '.mts');

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  const written = await build({ out: resolve(values.out ?? join(root, 'dist/plugins')) });
  for (const [host, list] of Object.entries(written)) console.log(`${host}: ${list.length} files`);
}
