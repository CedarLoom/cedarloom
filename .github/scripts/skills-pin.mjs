// Moves the skills pin of plugins/cedarloom/skills-version.json to a release of the skills repository, by the one list of
// files below, and checks that a pull request changes nothing else.
// Usage: node .github/scripts/skills-pin.mjs plan [--version X.Y.Z] [--wait <minutes>] [--dry-run] [--out <file>]
//        node .github/scripts/skills-pin.mjs check <base sha> <head sha>
// plan: the release (the latest one outside the pin, else --version, which must be above the pin) as the files it changes, printed
// with --dry-run, else written to the working tree, and to --out as JSON ({ version, additions: [{ path, contents }] }, base64
// contents) for a commit. It exits 0 and writes no file when the pin takes the latest release, and 3 while the release is not on npm
// or the skills repository lacks its built tag, after asking again for --wait minutes.
// check: exit 1 unless the pull request from <base> to <head> (commit SHAs, the head read on GitHub with GH_TOKEN) moves the pin up
// and changes the pin files alone, each to what `plan` writes, and the base changed no pin file since; 2 when it cannot tell (npm,
// GitHub or git did not answer).
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';
import { latestRelease, takes } from './skills-release.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PIN = 'plugins/cedarloom/skills-version.json';
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The constraint that takes every patch release of `version`'s minor. */
export const constraintOf = (version) => version.replace(/\d+$/, '0').replace(/^/, '~');

// Each pin file: how the old pin reads in it, and how it reads for the new one. A pattern that matches nowhere fails the plan:
// the file changed its shape, and this list follows it.
const rule = (path, pattern, write) => ({ path, pattern, write });
// The old pin as a whole number in a text: not inside a longer number, a range or a path of another version.
const at = (value) => `(?<![\\d.~])${escaped(value)}(?![\\d])`;
const FILES = (old, next, release) => [
  rule(PIN, new RegExp(`("constraint": ")${escaped(old.constraint)}(")`), (m) => `${m[1]}${next.constraint}${m[2]}`),
  rule(PIN, new RegExp(`("version": ")${escaped(old.version)}(")`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('plugins/cedarloom/.claude-plugin/plugin.json', new RegExp(`("version": ")${escaped(old.constraint)}(")`), (m) => `${m[1]}${next.constraint}${m[2]}`),
  rule('package.json', new RegExp(`("@cedarloom/skills": ")${escaped(old.version)}(")`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('plugins/cedarloom/package.json', new RegExp(`("@cedarloom/skills": ")${escaped(old.version)}(")`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('cli/src/plugin.mts', new RegExp(`(SKILLS_VERSION_DEFAULT = ')${escaped(old.version)}(')`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('pnpm-workspace.yaml', new RegExp(`('@cedarloom/skills@)${escaped(old.version)}(')`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('pnpm-lock.yaml', new RegExp(`('@cedarloom/skills':\\n\\s+specifier: )${escaped(old.version)}(\\n\\s+version: )${escaped(old.version)}`), (m) => `${m[1]}${next.version}${m[2]}${next.version}`),
  rule('pnpm-lock.yaml', new RegExp(`('@cedarloom/skills@)${escaped(old.version)}(':\\n\\s+resolution: \\{integrity: )[^}]+\\}\\n(\\s+)engines: \\{[^}]*\\}`), (m) => `${m[1]}${next.version}${m[2]}${release.integrity}}\n${m[3]}engines: {node: '${release.node}'}`),
  rule('pnpm-lock.yaml', new RegExp(`('@cedarloom/skills@)${escaped(old.version)}(': \\{\\})`), (m) => `${m[1]}${next.version}${m[2]}`),
  // The install commands of the docs name the skills tag of the pin, so a new install never takes a release the plugin refuses.
  ...['README.md', 'site/docs/index.mdx', 'site/docs/guides/your-first-change.mdx'].map((path) => rule(path, new RegExp(`(CedarLoom/skills(?:#|@|/tree/)cedarloom-skills--v)${escaped(old.version)}(?![\\d])`, 'g'), (m) => `${m[1]}${next.version}`)),
  rule('cli/test/update.test.mts', new RegExp(`~${escaped(old.constraint.slice(1))}(?![\\d])`, 'g'), () => next.constraint),
  rule('cli/test/update.test.mts', new RegExp(at(old.version), 'g'), () => next.version),
];

/** The files `old` (the pin as it stands) takes to `version`, as { path: contents }, from read(path). release: npm's { integrity, node } for it. */
export function plan(read, old, version, release) {
  const next = { version, constraint: constraintOf(version) };
  const out = new Map();
  for (const { path, pattern, write } of FILES(old, next, release)) {
    const text = out.get(path) ?? read(path);
    if (!pattern.test(text)) throw new Error(`${path}: the pin ${old.version} (${old.constraint}) is not in it as ${pattern}`);
    out.set(path, text.replace(pattern, (...m) => write(m)));
  }
  return Object.fromEntries(out);
}

/** The files a pin pull request may change. */
const PIN_FILES = [...new Set(FILES({ version: '0', constraint: '0' }, { version: '0', constraint: '0' }, { integrity: '', node: '' }).map((r) => r.path))];

/** Whether paths are pin files alone. */
export const onlyPin = (paths) => paths.length > 0 && paths.every((p) => PIN_FILES.includes(p));

const git = (...args) => {
  const run = spawnSync('/usr/bin/git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${run.stderr.trim()}`);
  return run.stdout;
};
const pinOf = (text) => JSON.parse(text);

const VERSION = /^\d+\.\d+\.\d+$/;
const newer = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
/** Throws unless version is X.Y.Z and above the pin's. */
const above = (pin, version) => {
  if (!VERSION.test(version)) throw new Error(`${JSON.stringify(version)} is not a release X.Y.Z`);
  if (newer(version, pin.version) <= 0) throw new Error(`${version} is not above the pin ${pin.version}`);
};

/** npm's { integrity, node } of the release, null while it is not published; throws for a release with dependencies or other engines. */
async function releaseOf(pin, version) {
  if (pin.package !== '@cedarloom/skills') throw new Error(`skills-version.json names the package ${JSON.stringify(pin.package)}, not @cedarloom/skills`);
  if (!VERSION.test(version)) throw new Error(`${JSON.stringify(version)} is not a release X.Y.Z`);
  const response = await fetch(`https://registry.npmjs.org/@cedarloom%2Fskills/${version}`, { signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`npm answered ${response.status} for ${pin.package}@${version}`);
  const meta = await response.json();
  const integrity = meta?.dist?.integrity;
  if (typeof integrity !== 'string' || !integrity.startsWith('sha512-')) throw new Error(`npm gave no sha512 integrity for ${pin.package}@${version}`);
  const engines = Object.entries(meta.engines ?? {});
  if (engines.length !== 1 || engines[0][0] !== 'node' || /'/.test(engines[0][1])) throw new Error(`${pin.package}@${version} has engines other than one node range: move its pin by hand with pnpm install`);
  if (Object.keys({ ...meta.dependencies, ...meta.optionalDependencies, ...meta.peerDependencies }).length > 0) throw new Error(`${pin.package}@${version} has dependencies: move its pin by hand with pnpm install`);
  return { integrity, node: engines[0][1] };
}

/** npm's release of version once the skills repository also holds its built tag, which the pin's install commands name; else null. */
export async function builtRelease(pin, version, listTags = git, lookup = releaseOf) {
  const tag = `refs/tags/${pin.bundle}--v${version}`;
  return listTags('ls-remote', '--tags', '--refs', `https://github.com/${pin.repo}.git`, tag) === '' ? null : lookup(pin, version);
}

/** What lookup() gives, asked again every 30 seconds while it gives null, for `minutes`; null when they run out. */
export async function awaited(lookup, minutes, pause = sleep) {
  for (let left = minutes * 2; ; left -= 1) {
    const found = await lookup();
    if (found !== null || left <= 0) return found;
    await pause(30_000);
  }
}

/** The title and body of the pin pull request, by the repository's template. */
function describe(version, constraint) {
  return {
    title: `fix(plugin)!: require cedarloom-skills ${constraint}`,
    body: [
      `Moves the skills pin to release ${version} of the skills repository, by \`node .github/scripts/skills-pin.mjs plan\`: the files of [Checks](docs/development.md#checks), nothing else.`,
      '',
      '## Summary',
      '',
      `The plugin requires \`cedarloom-skills\` ${constraint}, and the tests and the lockfile follow. The checks of this pull request prove the plugin against that release; it merges itself once they pass.`,
      '',
      '## Linked issue',
      '',
      'None',
      '',
      '## Done when',
      '',
      'None',
      '',
      '## Risk',
      '',
      `A marketplace still at an older skills release no longer loads the plugin until the user updates it. A revert restores the old range.`,
      '',
      '## Merge risk',
      '',
      'Alignment: low - the pin steps by script, nothing else.',
      'Impact: medium - installs on an older skills minor must update the skills plugin.',
      'Verification: low - the pull request runs the full checks against the new release.',
      'Door: two-way - a revert restores the old range.',
      'Error detection: low - the skills release check and the tests fail on a wrong pin.',
      '',
      '<!-- cedarloom: agent -->',
      '',
    ].join('\n'),
  };
}

async function planCommand(args) {
  const { values } = parseArgs({ args, options: { version: { type: 'string' }, wait: { type: 'string', default: '0' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  const version = values.version ?? null, out = values.out ?? null, wait = Number(values.wait);
  if (!Number.isInteger(wait) || wait < 0) throw new Error(`--wait takes whole minutes, not ${JSON.stringify(values.wait)}`);
  const pin = pinOf(readFileSync(join(root, PIN), 'utf8'));
  let target = version;
  if (target === null) {
    const tags = git('ls-remote', '--tags', '--refs', `https://github.com/${pin.repo}.git`);
    target = latestRelease(tags);
    if (target === null) throw new Error(`${pin.repo} has no vX.Y.Z release tag`);
    if (takes(pin.constraint, target)) {
      console.log(`${pin.repo} ${target} is inside the skills range ${pin.constraint}: nothing to move`);
      return 0;
    }
  }
  above(pin, target);
  const release = await awaited(() => builtRelease(pin, target), wait);
  if (release === null) {
    console.log(`${pin.package}@${target} is not on npm, or ${pin.repo} has no tag ${pin.bundle}--v${target}, yet`);
    return 3;
  }
  const changes = plan((path) => readFileSync(join(root, path), 'utf8'), pin, target, release);
  if (values['dry-run']) {
    console.log(`Move the pin ${pin.version} (${pin.constraint}) to ${target} (${constraintOf(target)}) in:`);
    for (const path of Object.keys(changes)) console.log(`  ${path}`);
  } else {
    for (const [path, contents] of Object.entries(changes)) writeFileSync(join(root, path), contents);
  }
  if (out !== null) writeFileSync(out, `${JSON.stringify({ version: target, constraint: constraintOf(target), ...describe(target, constraintOf(target)), additions: Object.entries(changes).map(([path, contents]) => ({ path, contents: Buffer.from(contents).toString('base64') })) })}\n`);
  return 0;
}

/**
 * Whether a pull request is the pin alone: { status: 0 | 1, message }. changed: the paths it changes from its merge base; moved: the
 * pin files its base changed since then, which leave it stale; readBase(path): a file at the merge base; readHead(path): a file at
 * its head, null when missing; releaseOf(pin, version): npm's release. Head content that is missing or malformed is status 1.
 */
export async function verdict({ changed, moved, readBase, readHead, releaseOf }) {
  if (!onlyPin(changed)) return { status: 1, message: `not only the pin: ${changed.filter((p) => !PIN_FILES.includes(p)).join(', ') || 'no file changed'}` };
  if (moved.length > 0) return { status: 1, message: `the base changed ${moved.join(', ')} since the branch left it` };
  const old = pinOf(readBase(PIN));
  const headPin = await readHead(PIN);
  if (headPin === null) return { status: 1, message: `${PIN} is missing` };
  let version;
  try { version = pinOf(headPin).version; above(old, version); } catch (error) { return { status: 1, message: `${PIN}: ${error.message}` }; }
  const release = await releaseOf(old, version);
  if (release === null) return { status: 1, message: `${old.package}@${version} is not on npm` };
  const expected = plan(readBase, old, version, release);
  const wrong = [];
  for (const [path, contents] of Object.entries(expected)) if (await readHead(path) !== contents) wrong.push(path);
  if (wrong.length > 0) return { status: 1, message: `not what the pin steps write for ${version}: ${wrong.join(', ')}` };
  return { status: 0, message: `the pull request moves the pin from ${old.version} to ${version} and changes nothing else` };
}

const SHA = /^[0-9a-f]{40}$/;

// The head is read through the GitHub API, never fetched: the pull request's commits stay off the runner. The base is local.
async function checkCommand([base, head]) {
  if (!SHA.test(base ?? '') || !SHA.test(head ?? '')) throw new Error('usage: check <base sha> <head sha>');
  const { GITHUB_REPOSITORY: repo, GH_TOKEN: token } = process.env;
  if (!repo || !token) throw new Error('check reads the head from GitHub: set GITHUB_REPOSITORY and GH_TOKEN');
  const github = (path, accept) => fetch(`https://api.github.com/repos/${repo}/${path}`, { headers: { accept, authorization: `Bearer ${token}`, 'x-github-api-version': '2022-11-28' }, signal: AbortSignal.timeout(30_000) });
  const compared = await github(`compare/${base}...${head}`, 'application/vnd.github+json');
  if (!compared.ok) throw new Error(`GitHub answered ${compared.status} for ${base}...${head}`);
  const { merge_base_commit: { sha: mergeBase }, files = [] } = await compared.json();
  const { status, message } = await verdict({
    changed: files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)),
    moved: git('diff', '--name-only', mergeBase, base, '--', ...PIN_FILES).split('\n').filter(Boolean),
    readBase: (path) => git('show', `${mergeBase}:${path}`),
    readHead: async (path) => {
      const response = await github(`contents/${encodeURI(path)}?ref=${head}`, 'application/vnd.github.raw+json');
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path} at ${head}`);
      return response.text();
    },
    releaseOf,
  });
  (status === 0 ? console.log : console.error)(message);
  return status;
}

if (isMain(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    process.exitCode = command === 'plan' ? await planCommand(rest) : command === 'check' ? await checkCommand(rest) : (() => { throw new Error('usage: skills-pin.mjs plan [--version X.Y.Z] [--wait <minutes>] [--dry-run] [--out <file>] | check <base sha> <head sha>'); })();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
