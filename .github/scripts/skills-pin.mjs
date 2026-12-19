// Moves the skills pin of plugins/cedarloom/core/skills-version.json to a release of the skills repository, by the one list of
// files below, and checks that a pull request changes nothing else.
// Usage: node .github/scripts/skills-pin.mjs plan [--version X.Y.Z] [--dry-run] [--out <file>]
//        node .github/scripts/skills-pin.mjs check <base> <head>
// plan: the release (the latest one outside the pin, else --version) as the files it changes, printed with --dry-run, else written
// to the working tree, and to --out as JSON ({ version, additions: [{ path, contents }] }, base64 contents) for a commit. It exits 0
// with no output when the pin takes the latest release, and 3 while the release is not on npm yet.
// check: exit 1 unless the pull request from <base> to <head> changes the pin files alone, each to what `plan` writes.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';
import { latestRelease, takes } from './skills-release.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PIN = 'plugins/cedarloom/core/skills-version.json';
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The constraint that takes every patch release of `version`'s minor. */
export const constraintOf = (version) => version.replace(/\d+$/, '0').replace(/^/, '~');

// Each pin file: how the old pin reads in it, and how it reads for the new one. A pattern that matches nowhere fails the plan:
// the file changed its shape, and this list follows it.
const rule = (path, pattern, write) => ({ path, pattern, write });
const FILES = (old, next, integrity) => [
  rule(PIN, new RegExp(`("version": ")${escaped(old.version)}(")`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule(PIN, new RegExp(`("constraint": ")${escaped(old.constraint)}(")`), (m) => `${m[1]}${next.constraint}${m[2]}`),
  rule('plugins/cedarloom/.claude-plugin/plugin.json', new RegExp(`("version": ")${escaped(old.constraint)}(")`), (m) => `${m[1]}${next.constraint}${m[2]}`),
  rule('package.json', new RegExp(`("@cedarloom/skills": ")${escaped(old.version)}(")`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('plugins/cedarloom/package.json', new RegExp(`("@cedarloom/skills": ")${escaped(old.version)}(")`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('cli/src/plugin.mts', new RegExp(`(SKILLS_VERSION_DEFAULT = ')${escaped(old.version)}(')`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('pnpm-workspace.yaml', new RegExp(`('@cedarloom/skills@)${escaped(old.version)}(')`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('pnpm-lock.yaml', new RegExp(`(specifier: )${escaped(old.version)}(\\n\\s+version: )${escaped(old.version)}`), (m) => `${m[1]}${next.version}${m[2]}${next.version}`),
  rule('pnpm-lock.yaml', new RegExp(`('@cedarloom/skills@)${escaped(old.version)}(':\\n\\s+resolution: \\{integrity: )[^}]+\\}`), (m) => `${m[1]}${next.version}${m[2]}${integrity}}`),
  rule('pnpm-lock.yaml', new RegExp(`('@cedarloom/skills@)${escaped(old.version)}(': \\{\\})`), (m) => `${m[1]}${next.version}${m[2]}`),
  rule('cli/test/cli.test.mjs', new RegExp(escaped(old.version), 'g'), () => next.version),
  rule('cli/test/cli.test.mjs', new RegExp(escaped(old.constraint), 'g'), () => next.constraint),
];

/** The files `old` (the pin as it stands) takes to `version`, as { path: contents }, from read(path). integrity: npm's for the release. */
export function plan(read, old, version, integrity) {
  const next = { version, constraint: constraintOf(version) };
  const out = new Map();
  for (const { path, pattern, write } of FILES(old, next, integrity)) {
    const text = out.get(path) ?? read(path);
    if (!pattern.test(text)) throw new Error(`${path}: the pin ${old.version} (${old.constraint}) is not in it as ${pattern}`);
    out.set(path, text.replace(pattern, (...m) => write(m)));
  }
  return Object.fromEntries(out);
}

/** The files a pin pull request may change. */
export const PIN_FILES = [...new Set(FILES({ version: '0', constraint: '0' }, { version: '0', constraint: '0' }, '').map((r) => r.path))];

/** Whether paths are pin files alone. */
export const onlyPin = (paths) => paths.length > 0 && paths.every((p) => PIN_FILES.includes(p));

const git = (...args) => {
  const run = spawnSync('/usr/bin/git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${run.stderr.trim()}`);
  return run.stdout;
};
const pinOf = (text) => JSON.parse(text);

/** npm's integrity of the release, or null while it is not published. */
async function integrityOf(pin, version) {
  const response = await fetch(`https://registry.npmjs.org/${pin.package.replace('/', '%2F')}/${version}`, { signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`npm answered ${response.status} for ${pin.package}@${version}`);
  const integrity = (await response.json())?.dist?.integrity;
  if (typeof integrity !== 'string' || !integrity.startsWith('sha512-')) throw new Error(`npm gave no sha512 integrity for ${pin.package}@${version}`);
  return integrity;
}

/** The title and body of the pin pull request, by the repository's template. */
export function describe(version, constraint) {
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
  const version = args.includes('--version') ? args[args.indexOf('--version') + 1] : null;
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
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
  const integrity = await integrityOf(pin, target);
  if (integrity === null) {
    console.log(`${pin.package}@${target} is not on npm yet`);
    return 3;
  }
  const changes = plan((path) => readFileSync(join(root, path), 'utf8'), pin, target, integrity);
  if (args.includes('--dry-run')) {
    console.log(`Move the pin ${pin.version} (${pin.constraint}) to ${target} (${constraintOf(target)}) in:`);
    for (const path of Object.keys(changes)) console.log(`  ${path}`);
  } else {
    for (const [path, contents] of Object.entries(changes)) writeFileSync(join(root, path), contents);
  }
  if (out !== null) writeFileSync(out, `${JSON.stringify({ version: target, constraint: constraintOf(target), ...describe(target, constraintOf(target)), additions: Object.entries(changes).map(([path, contents]) => ({ path, contents: Buffer.from(contents).toString('base64') })) })}\n`);
  return 0;
}

async function checkCommand([base, head]) {
  if (!base || !head) throw new Error('usage: check <base> <head>');
  const mergeBase = git('merge-base', base, head).trim();
  const changed = git('diff', '--name-only', mergeBase, head).split('\n').filter(Boolean);
  if (!onlyPin(changed)) {
    console.error(`not only the pin: ${changed.filter((p) => !PIN_FILES.includes(p)).join(', ') || 'no file changed'}`);
    return 1;
  }
  const show = (ref) => (path) => git('show', `${ref}:${path}`);
  const old = pinOf(show(mergeBase)(PIN));
  const version = pinOf(show(head)(PIN)).version;
  const integrity = await integrityOf(old, version);
  if (integrity === null) {
    console.error(`${old.package}@${version} is not on npm`);
    return 1;
  }
  const expected = plan(show(mergeBase), old, version, integrity);
  const wrong = Object.entries(expected).filter(([path, contents]) => show(head)(path) !== contents).map(([path]) => path);
  if (wrong.length > 0) {
    console.error(`not what the pin steps write for ${version}: ${wrong.join(', ')}`);
    return 1;
  }
  console.log(`the pull request moves the pin from ${old.version} to ${version} and changes nothing else`);
  return 0;
}

if (isMain(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    process.exitCode = command === 'plan' ? await planCommand(rest) : command === 'check' ? await checkCommand(rest) : (() => { throw new Error('usage: skills-pin.mjs plan [--version X.Y.Z] [--dry-run] [--out <file>] | check <base> <head>'); })();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
