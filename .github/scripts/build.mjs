// The plugin build (docs/development.md#host-bundles): the plugin part of the generated release ref in <out>: one plugin per host in
// <out>/plugins/<host>/ with a marketplace file per host that names it, from plugins/cedarloom, the packages in packages/ it imports and
// the lockfile. esbuild turns each .mts module into a .mjs at the same path, unbundled but for the hooks (bundleHooks): modules find
// their own files by import.meta.url, which bundling moves. Each bundle holds the shared code, the files of its own host and none of another's
// (files in packages/hosts), the host files agent-files.mjs generates, each workspace package and npm package (plugin-bundle.mjs, with
// their license texts) in node_modules, LICENSE, THIRD_PARTY_LICENSES.md and a README. Source maps go to <out>/sourcemaps/<host>/,
// outside every bundle and the ref, so no agent loads them. Script paths in skill texts, hook maps and code name the .mjs files.
// Beside them <out>/plugins/cedarloom-skills/, one folder for every host and the npm package @cedarloom/skills, whose scripts are bundled:
// each runs without CedarLoom and without a node_modules folder.
// Usage: node .github/scripts/build.mjs [--out <empty or missing folder>]; without --out it replaces dist.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { HOSTS as FACTS } from '../../packages/hosts/src/registry.mts';
import { ANTIGRAVITY_TIERS, digests, files as generatedFiles, skillsFiles } from './agent-files.mjs';
import { isMain } from './main.mjs';
import { bundle, licenseFiles, packageOf, workspacePackages } from './plugin-bundle.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SOURCE = 'plugins/cedarloom', SKILLS = 'plugins/cedarloom-skills';
// The default output, which each build replaces.
const DIST = join(root, 'dist');

// Each host by its bundle's folder. Every file no host names as its own is shared.
const BUNDLES = Object.fromEntries(Object.values(FACTS).map((host) => [host.bundle, host]));
const HOSTS = Object.keys(BUNDLES);
// What no bundle holds: installed packages and what nothing reads at runtime (tests, evals, schema parts, the flow template schema,
// the old changelog, the list of the file size check).
const LEFT_OUT = ['test/', 'evals/', 'schema/', 'src/flow-template.schema.json', 'CHANGELOG.md', 'node_modules/', 'file-size-baseline.json'];
const TEXT = /\.(?:md|json|toml|ya?ml|txt)$/;

const under = (path, list) => list.some((p) => (p.endsWith('/') ? path.startsWith(p) : path === p));
/** The host whose own file path is, or null for a shared file. */
const ownerOf = (path) => HOSTS.find((host) => under(path, BUNDLES[host].files)) ?? null;

// A script name of the plugin, as `x.mts`, `../a/x.mts` or `${name}.mts` in code and text. A path from the repository root
// (plugins/..., packages/..., cli/...) names a file of the user's checkout and keeps its name, and so does an escaped `\.mts` in a pattern, which
// matches source files; a pattern that must match a bundle too says `\.m[jt]s`.
const SCRIPT = /(?<![\\\w./${}-])(\/?(?:[\w.${}-]+\/)*[\w${}-]*[\w}-])\.mts\b/g;
const REPOSITORY_PATH = /^(?:\.\/)?(?:plugins|packages|cli)\//;
/** text with each script name of the plugin as the bundle names it, .mjs. */
const toMjs = (text) => text.replace(SCRIPT, (name, path) => (REPOSITORY_PATH.test(path) ? name : `${path}.mjs`));
// The .mts names toMjs leaves: each must be a repository path.
const leftovers = (text) => (text.match(/[^\s`'"()<>\\]*[\w}-]\.mts\b/g) ?? []).filter((name) => !REPOSITORY_PATH.test(name));

// The tracked files of folder, by path from it, without what no bundle holds.
const tracked = (folder) => execFileSync('git', ['-C', root, 'ls-files', '-z', '--', folder], { encoding: 'utf8' }).split('\0')
  .filter(Boolean).map((p) => p.slice(folder.length + 1)).filter((p) => !under(p, LEFT_OUT));

function walk(folder, base = '') {
  return readdirSync(join(folder, base), { withFileTypes: true }).flatMap((e) => {
    const path = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) return under(`${path}/`, LEFT_OUT) ? [] : walk(folder, path);
    return e.isFile() ? [path] : [];
  });
}

// The files of the bundle in dir, those of the npm packages in its node_modules left out.
const PACKAGES = 'node_modules/@cedarloom';
const filesOf = (dir) => [...walk(dir), ...(existsSync(join(dir, PACKAGES)) ? walk(join(dir, PACKAGES)).map((path) => `${PACKAGES}/${path}`) : [])];

function esbuildOf() {
  try { return createRequire(new URL('../../ci/tools/package.json', import.meta.url))('esbuild'); } catch (error) {
    throw new Error(`esbuild is not installed: run npm ci --prefix ci/tools (${error.message})`);
  }
}

// The opening comment of a script whose --help prints it (packages/shared/src/help.mts), else none: esbuild drops comments.
const helpText = (text) => (/\bhelp\(import\.meta\.url/.test(text) ? /^(?:#!.*\n)?((?:\/\/.*\n)+)/.exec(text)?.[1] ?? '' : '');

// text with head after its shebang line.
const withHead = (text, head) => text.replace(/^(?:#!.*\n)?/, (shebang) => shebang + head);

// Writes the files at paths below from into to: each .mts module alone as .mjs, with its specifiers and path strings renamed and its
// source map in maps, and every other file, the text of made in place of the file's own.
async function put({ from, paths, to, maps, made = new Map() }) {
  // The maps are kept in memory and written outside the bundle.
  const result = await esbuildOf().build({
    entryPoints: paths.filter((p) => p.endsWith('.mts')).map((p) => join(from, p)), outbase: from, outdir: to, outExtension: { '.js': '.mjs' }, bundle: false,
    platform: 'node', format: 'esm', target: 'node22', sourcemap: 'external', legalComments: 'eof', write: false, logLevel: 'silent',
    plugins: [{ name: 'mjs-paths', setup: (b) => b.onLoad({ filter: /\.mts$/ }, (args) => ({ contents: toMjs(readFileSync(args.path, 'utf8')), loader: 'ts' })) }],
  });
  for (const file of result.outputFiles) {
    const path = relative(to, file.path), isMap = path.endsWith('.map');
    const target = isMap ? join(maps, path) : file.path;
    const head = helpText(toMjs(readFileSync(join(from, path.replace(/\.mjs(?:\.map)?$/, '.mts')), 'utf8')));
    mkdirSync(dirname(target), { recursive: true });
    if (!head) writeFileSync(target, file.contents);
    else if (isMap) {
      const map = JSON.parse(file.text);
      // One semicolon per line above the code.
      writeFileSync(target, JSON.stringify({ ...map, mappings: ';'.repeat(head.split('\n').length - 1) + map.mappings }));
    } else writeFileSync(target, withHead(file.text, head));
  }
  copyFiles({ from, paths, to, made });
}

// Writes the files at paths that are no .mts module.
function copyFiles({ from, paths, to, made = new Map() }) {
  for (const path of paths.filter((p) => !p.endsWith('.mts'))) {
    const target = join(to, path);
    mkdirSync(dirname(target), { recursive: true });
    const text = made.get(path) ?? (TEXT.test(path) ? readFileSync(join(from, path), 'utf8') : null);
    if (text === null) copyFileSync(join(from, path), target, 0);
    else writeFileSync(target, toMjs(text));
  }
}

// The hooks a host starts on a tool call, a prompt or a session start. Loading their 150 modules one by one took a fifth of a guarded
// call's time, so they are bundled in place, with the code they share in hooks/shared/. The guard shares none with the others: a change of
// another hook leaves its files as they are, so a lock's copy of them stays current (packages/guard/src/lock.mts).
const HOOKS = [['guard/guard'], ['ask/ask', 'config', 'monitor', 'working-rules']];
// Bundles the hooks of the built plugin in dir, with their source maps in maps. A module that finds files by its own path gets the one it
// has unbundled, counted from the hooks folder; the npm packages stay the files plugin-bundle.mjs wrote.
async function bundleHooks(built, maps, names) {
  // esbuild names each module by its real path.
  const dir = realpathSync(built), hooks = join(dir, 'hooks');
  const result = await esbuildOf().build({
    entryPoints: names.map((hook) => join(hooks, `${hook}.mjs`)), outbase: hooks, outdir: hooks, outExtension: { '.js': '.mjs' }, chunkNames: 'shared/[hash]', absWorkingDir: dir,
    bundle: true, splitting: true, platform: 'node', format: 'esm', target: 'node22', sourcemap: 'external', legalComments: 'eof', write: false, logLevel: 'silent',
    plugins: [{
      name: 'hooks', setup: (b) => {
        b.onResolve({ filter: /^[^./]/ }, ({ kind, path }) => (kind === 'entry-point' || path.startsWith('@cedarloom/') ? null : { path, external: true }));
        b.onLoad({ filter: /\.mjs$/ }, ({ path }) => {
          const own = `import.meta.url.slice(0, import.meta.url.lastIndexOf('/hooks/') + 1) + ${JSON.stringify(relative(dir, path).split('\\').join('/'))}`;
          // A script esbuild puts into a hook's own file must not take the hook's start for its own.
          const text = readFileSync(path, 'utf8').replaceAll('import.meta.main', 'false');
          return { contents: text.includes('import.meta.url') ? `const ownUrl = ${own}; ${text.replace(/^#!.*/, '').replaceAll('import.meta.url', 'ownUrl')}` : text };
        });
      },
    }],
  });
  for (const file of result.outputFiles) {
    const target = file.path.endsWith('.map') ? join(maps, relative(dir, file.path)) : file.path;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.contents);
  }
}

/** Builds every host's bundle into out; returns, per host, the files it wrote. */
export async function build({ out = DIST } = {}) {
  if (out === DIST) rmSync(DIST, { recursive: true, force: true });
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty`);
  const plugin = join(root, SOURCE);
  const sources = tracked(SOURCE);
  const generated = new Map(generatedFiles());
  const vendored = join(out, '.vendored');
  await bundle({ root, out: vendored });
  const written = {};
  for (const host of HOSTS) {
    const dir = join(out, 'plugins', host);
    const own = (path) => [null, host].includes(ownerOf(path));
    const paths = [...new Set([...sources, ...generated.keys()])].filter(own).sort((a, b) => (a < b ? -1 : 1));
    const maps = join(out, 'sourcemaps', host);
    await put({ from: plugin, paths, to: dir, maps, made: generated });
    for (const { name, folder } of workspacePackages(root)) await put({ from: join(root, folder), paths: tracked(folder), to: join(dir, 'node_modules', name), maps: join(maps, 'node_modules', name) });
    // Of the files as this bundle holds them.
    writeFileSync(join(dir, PACKAGES, 'extensions/src/built-in.json'), digests((id) => join(dir, PACKAGES, `extension-${id}`)));
    copyVendored(vendored, join(dir, 'node_modules'));
    for (const names of HOOKS) await bundleHooks(dir, maps, names);
    copyFileSync(join(root, 'LICENSE'), join(dir, 'LICENSE'));
    writeFileSync(join(dir, 'THIRD_PARTY_LICENSES.md'), thirdParty(vendored));
    writeFileSync(join(dir, 'README.md'), readme(host));
    // Every file of the bundle: cedarloom update tells an install that lost one by it.
    const all = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)).split('\\').join('/'));
    writeFileSync(join(dir, 'files.json'), `${JSON.stringify(all.sort())}\n`);
    written[host] = filesOf(dir);
    const problems = bundleProblems(dir, host);
    if (problems.length) throw new Error(`${host}:\n${problems.join('\n')}`);
  }
  rmSync(vendored, { recursive: true });
  await buildSkills(join(out, SKILLS));
  for (const [path, doc] of marketplaces()) {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), `${JSON.stringify(doc, null, 2)}\n`);
  }
  return written;
}

// Builds the skills plugin into dir. Each script and hook is bundled at its own path with the code it shares; an import of another
// script stays an import, since a script that is bundled into another would run as the main module there.
async function buildSkills(dir) {
  const from = join(root, SKILLS);
  const paths = tracked(SKILLS).filter((p) => !p.startsWith('lib/') && p !== 'package.json');
  const entries = paths.filter((p) => p.endsWith('.mts')).map((p) => join(from, p));
  const result = await esbuildOf().build({
    entryPoints: entries, outbase: from, outdir: dir, outExtension: { '.js': '.mjs' }, bundle: true, absWorkingDir: root,
    platform: 'node', format: 'esm', target: 'node22', legalComments: 'none', metafile: true, write: false, logLevel: 'silent',
    plugins: [{
      name: 'scripts', setup: (b) => b.onResolve({ filter: /^\.{1,2}\/.*\.mts$/ }, ({ kind, path, resolveDir }) =>
        (kind !== 'entry-point' && entries.includes(join(resolveDir, path)) ? { path: path.replace(/\.mts$/, '.mjs'), external: true } : null)),
    }],
  });
  for (const file of result.outputFiles) {
    const source = readFileSync(join(from, relative(dir, file.path).replace(/\.mjs$/, '.mts')), 'utf8');
    mkdirSync(dirname(file.path), { recursive: true });
    // The blank line ends the help text: esbuild starts the code with a comment that names its file.
    writeFileSync(file.path, toMjs(withHead(file.text, `${helpText(source)}\n`)));
  }
  const made = new Map(skillsFiles());
  copyFiles({ from, paths: [...paths, ...made.keys()], to: dir, made });

  const json = (path, doc) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), `${JSON.stringify(doc, null, 2)}\n`);
  };
  const { dependencies: _, ...npm } = JSON.parse(readFileSync(join(from, 'package.json'), 'utf8'));
  const { displayName, hooks: _hooks, ...manifest } = JSON.parse(readFileSync(join(from, '.claude-plugin/plugin.json'), 'utf8'));
  json('package.json', npm);
  json('.codex-plugin/plugin.json', { ...manifest, skills: './skills/', hooks: './hooks/codex.json' });
  json('plugin.json', { $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', ...manifest, keywords: npm.keywords });
  copyFileSync(join(root, 'LICENSE'), join(dir, 'LICENSE'));
  writeFileSync(join(dir, 'README.md'), `# ${displayName}\n\n${manifest.description}\n\nVersion ${manifest.version}, built from [CedarLoom/cedarloom](${manifest.repository}) by its release. [How to install and use them](${manifest.homepage}). The licenses of the packages the scripts bundle are in THIRD_PARTY_LICENSES.md.\n`);
  const folders = new Set(Object.keys(result.metafile.inputs).flatMap((input) => packageOf(input)?.folder ?? []));
  writeFileSync(join(dir, 'THIRD_PARTY_LICENSES.md'), licensesText([...folders].map((folder) => join(root, folder)).map((folder) => {
    const { name, version, license } = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
    return { name, version, license, texts: licenseFiles(folder).map((file) => join(folder, file)) };
  })));
  const problems = bundleProblems(dir);
  if (problems.length) throw new Error(`cedarloom-skills:\n${problems.join('\n')}`);
}

// The repository's marketplace as each host reads it from the generated ref, the only tree that has one: Claude Code's
// .claude-plugin/marketplace.json names its bundle; Codex reads .agents/plugins/marketplace.json before that file (checked with
// codex-cli 0.174.0), which names its own, and Copilot CLI .github/plugin/marketplace.json before Claude Code's
// (https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-plugin-reference). Each keeps the plugin's name, so
// cedarloom@cedarloom installs each host's bundle, and cedarloom-skills@cedarloom the skills; each description comes from the plugin's manifest.
function marketplaces() {
  const [manifest, skills] = [SOURCE, SKILLS].map((folder) => JSON.parse(readFileSync(join(root, folder, '.claude-plugin/plugin.json'), 'utf8')));
  const shared = { name: manifest.name, owner: manifest.author };
  const claude = {
    ...shared,
    description: MARKETPLACE_DESCRIPTION,
    plugins: [[manifest, './plugins/claude-code'], [skills, `./${SKILLS}`]].map(([{ name, description }, source]) => ({ name, source, description, category: 'development' })),
  };
  const codex = ({ name, description }, path) => ({ name, source: { source: 'local', path }, policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Coding', description });
  const copilot = ({ name, description, version }, source) => ({ name, source, description, version });
  return [
    ['.claude-plugin/marketplace.json', claude],
    ['.agents/plugins/marketplace.json', { name: manifest.name, interface: { displayName: manifest.displayName }, plugins: [codex(manifest, './plugins/codex'), codex(skills, `./${SKILLS}`)] }],
    ['.github/plugin/marketplace.json', { ...shared, metadata: { description: MARKETPLACE_DESCRIPTION, version: manifest.version }, plugins: [copilot(manifest, './plugins/copilot'), copilot(skills, `./${SKILLS}`)] }],
  ];
}
const MARKETPLACE_DESCRIPTION = 'CedarLoom for Claude Code, Codex, Antigravity, OpenCode and Copilot CLI: a plugin that makes the agent plan, test and review its own work, with its skills and an optional watcher that builds your issues.';

// A bundle's README: what it is and where its source and docs are.
const readme = (host) => `# CedarLoom for ${BUNDLES[host].name}\n\nThe \`cedarloom\` plugin ${JSON.parse(readFileSync(join(root, SOURCE, 'release.json'), 'utf8')).version}, built for ${BUNDLES[host].name} from [CedarLoom/cedarloom](https://github.com/CedarLoom/cedarloom) by its release. Its source, docs and license are there; this folder holds the built plugin and the packages it uses, with their licenses in THIRD_PARTY_LICENSES.md.\n`;

function copyVendored(from, to) {
  for (const path of walk(from)) {
    mkdirSync(dirname(join(to, path)), { recursive: true });
    copyFileSync(join(from, path), join(to, path));
  }
}

// One file with every vendored package's name, version and license texts, beside the per-package licenses/ folders.
function thirdParty(vendored) {
  const { packages } = JSON.parse(readFileSync(join(vendored, 'bundle.json'), 'utf8'));
  return licensesText(packages.map(({ name, version, license, bundledIn }) => {
    const folder = join(vendored, bundledIn, 'licenses', `${name}@${version}`);
    return { name, version, license, texts: readdirSync(folder).sort().map((file) => join(folder, file)) };
  }));
}

// texts: the files that hold a package's license texts.
function licensesText(packages) {
  const parts = packages.map(({ name, version, license, texts }) =>
    `## ${name}@${version} (${license ?? 'see the text'})\n\n${texts.map((file) => `\`\`\`text\n${readFileSync(file, 'utf8').trim()}\n\`\`\``).join('\n\n')}`);
  return `# Third-party licenses\n\nThe npm packages this plugin bundles, as pnpm-lock.yaml pins them.\n\n${parts.join('\n\n')}\n`;
}

// A relative path a module imports or reads, as its code names it in a string.
const RELATIVE = /(['"`])(\.{1,2}\/[^'"`$\s]*?\.(?:mjs|json|md|cjs))\1/g;
// A script path in a skill text: <this skill's folder>/..., <skill folder>/..., or a plugin root variable in a hook map.
const SKILL_PATH = /<(?:this skill's folder|skill[ -]folder)>\/([^\s`)'"]+?\.mjs)\b/g;
const ROOT_PATH = /(?:\$\{CLAUDE_PLUGIN_ROOT\}|\$PLUGIN_ROOT|<plugin folder>)\/([^\s`)'"]+?\.mjs)\b|(?<=["\s])\.\/([\w./-]+?\.mjs)\b/g;

/** Why the bundle in dir is no complete plugin of host alone (without host, of every host): another host's file, a .mts left, a path that names no file, or an agent Antigravity skips for its model. */
export function bundleProblems(dir, host) {
  const problems = [];
  for (const path of filesOf(dir)) {
    const owner = ownerOf(toMtsName(path));
    if (host !== undefined && owner !== null && owner !== host) problems.push(`${path}: a file of ${owner}`);
    if (path.endsWith('.mts') || path.endsWith('.map')) problems.push(`${path}: no bundle holds .mts sources or source maps`);
    if (!/\.(?:mjs|md|json|toml)$/.test(path)) continue;
    const text = readFileSync(join(dir, path), 'utf8');
    const tier = host === 'antigravity' && /^agents\/[^/]+\.md$/.test(path) ? /^model: (.*)$/m.exec(text)?.[1] : undefined;
    if (tier !== undefined && !ANTIGRAVITY_TIERS.includes(tier)) problems.push(`${path}: ${tier} is no model tier of Antigravity, which skips the agent`);
    for (const name of new Set(leftovers(text))) problems.push(`${path}: names ${name}, a source script no bundle holds`);
    const missing = (target) => !existsSync(target) || !statSync(target).isFile();
    // The modules in it are checked at their own paths.
    if (path.startsWith('hooks/shared/')) continue;
    if (path.endsWith('.mjs')) {
      for (const [, , ref] of text.matchAll(RELATIVE)) if (missing(join(dir, posix.dirname(path), ref))) problems.push(`${path}: names ${ref}, which the bundle lacks`);
    } else {
      const skill = path.match(/^skills\/[^/]+/)?.[0];
      if (skill) for (const [, ref] of text.matchAll(SKILL_PATH)) if (missing(join(dir, skill, ref))) problems.push(`${path}: names ${ref} in ${skill}, which the bundle lacks`);
      if (!path.startsWith(`${PACKAGES}/hosts/src/agent/`)) {
        // A ./ path in a package's exports map starts at the package's folder.
        const home = path.match(/^node_modules\/@[^/]+\/[^/]+/)?.[0] ?? '';
        // The agent plugin an extension brings has a root of its own.
        const plugin = path.match(/^node_modules\/@cedarloom\/extension-[^/]+\/plugin(?=\/)/)?.[0] ?? '';
        for (const m of text.matchAll(ROOT_PATH)) { const ref = m[1] ?? m[2]; if (missing(join(dir, m[1] ? plugin : home, ref))) problems.push(`${path}: names ${ref}, which the bundle lacks`); }
      }
    }
  }
  return problems;
}

// The source name of a bundle path, for the files packages/hosts names, which are sources.
const toMtsName = (path) => path.replace(/\.mjs$/, '.mts');

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { out: { type: 'string' } } });
  const written = await build({ out: values.out === undefined ? DIST : resolve(values.out) });
  for (const [host, list] of Object.entries(written)) console.log(`${host}: ${list.length} files`);
}
