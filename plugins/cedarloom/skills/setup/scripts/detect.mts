// What setup finds on this machine and in the repository, and the install command for each missing or outdated tool, as JSON
// (docs/decisions/0016-guided-setup.md). It reads only. The Node.js ranges come from npm's registry: offline, a range is null
// and so is whether Node.js meets it.
// Usage: node detect.mts [<repository folder>]
// Exit 0 with the report on stdout, 2 usage error.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { organizationRules, originRepo, resolveConfig } from '../../../core/config.mts';
import { program } from '../../../core/git.mts';
import { help } from '../../../core/help.mts';

// The programs setup branches on: the agents, the container tools, the sandbox runtime and the repository providers' CLIs.
export const PROGRAMS = ['claude', 'codex', 'agy', 'opencode', 'podman', 'docker', 'devcontainer', 'srt', 'gh', 'glab', 'tea', 'fj', 'az'] as const;
// The Node.js version managers, in the order setup prefers them, each with its command for the current LTS release.
export const MANAGERS: [string, string][] = [['fnm', 'fnm install --lts'], ['volta', 'volta install node@lts'], ['mise', 'mise use --global node@lts'], ['nvm', 'nvm install --lts'], ['brew', 'brew install node']];
// The files of the repository setup compares with what it would write.
export const FILES = ['AGENTS.md', 'CLAUDE.md', 'cedarloom.json', '.github/ISSUE_TEMPLATE', 'release-please-config.json'] as const;
const DEVCONTAINER = ['.devcontainer/devcontainer.json', '.devcontainer.json'];

export type Config = { repo: string | null; sandbox: string; providers: { repository: string; issues: string }; reviewBots: string[]; rules: boolean; rulesExtra: boolean } | { error: string };
export type Facts = {
  node: string;
  plugin: string;
  ranges: { cli: string | null; app: string | null };
  cli: string | null;
  app: string | null;
  managers: string[];
  programs: Record<(typeof PROGRAMS)[number], boolean>;
  devcontainer: string | null;
  files: Record<(typeof FILES)[number], boolean>;
  config: Config;
};

type Version = [number, number, number];
const parse = (v: string): Version | null => {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
};
const cmp = (a: Version, b: Version) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// Whether version meets an npm range of comparators (>=, >, <=, <, =, a bare version, ^ and ~) joined by spaces and ||; null for
// a range in another form, which setup then reports as unknown rather than guess.
export function satisfies(version: string, range: string): boolean | null {
  const v = parse(version);
  if (!v) return null;
  let known = true;
  const met = range.split('||').some((set) => set.trim().split(/\s+/).filter(Boolean).every((c) => {
    const m = /^(>=|<=|>|<|=|\^|~)?(.+)$/.exec(c);
    const to = m && parse(m[2] ?? '');
    if (!m || !to) { known = false; return false; }
    const d = cmp(v, to);
    switch (m[1]) {
      case '>=': return d >= 0;
      case '<=': return d <= 0;
      case '>': return d > 0;
      case '<': return d < 0;
      case '^': return d >= 0 && v[0] === to[0];
      case '~': return d >= 0 && v[0] === to[0] && v[1] === to[1];
      default: return d === 0;
    }
  }));
  return met ? true : known ? false : null;
}

// The report setup reads: each fact, and for the Node.js, the cedarloom command and the app an install command where one is
// missing, apart from the plugin's version (the command ships with it) or outside a range npm names.
export function report(f: Facts) {
  const meets = { cli: f.ranges.cli === null ? null : satisfies(f.node, f.ranges.cli), app: f.ranges.app === null ? null : satisfies(f.node, f.ranges.app) };
  const manager = MANAGERS.find(([name]) => f.managers.includes(name));
  // A command newer than the plugin updates the plugin to it; one older or missing installs the plugin's version.
  const cliVersion = f.cli === null ? null : parse(f.cli);
  const pluginVersion = parse(f.plugin);
  const cliInstall = f.cli === null || !cliVersion || !pluginVersion || cmp(cliVersion, pluginVersion) < 0 ? `npm install --global @cedarloom/cli@${f.plugin}` : cmp(cliVersion, pluginVersion) > 0 ? 'cedarloom update' : undefined;
  const nodeInstall = meets.cli === false || meets.app === false ? manager?.[1] ?? 'https://nodejs.org/en/download' : undefined;
  return {
    node: { version: f.node, ranges: f.ranges, meets, ...(nodeInstall ? { install: nodeInstall } : {}) },
    cli: { version: f.cli, plugin: f.plugin, ...(cliInstall ? { install: cliInstall } : {}) },
    app: { version: f.app, ...(f.app === null ? { install: 'npm install --global @cedarloom/app' } : {}) },
    agents: { claude: f.programs.claude, codex: f.programs.codex, antigravity: f.programs.agy, opencode: f.programs.opencode },
    containers: { podman: f.programs.podman, docker: f.programs.docker, devcontainerCli: f.programs.devcontainer, config: f.devcontainer },
    sandbox: 'error' in f.config ? null : { value: f.config.sandbox, srt: f.programs.srt },
    tracker: 'error' in f.config ? null : { ...f.config.providers, cli: { gh: f.programs.gh, glab: f.programs.glab, tea: f.programs.tea, fj: f.programs.fj, az: f.programs.az } },
    reviewBots: 'error' in f.config ? null : f.config.reviewBots,
    rules: 'error' in f.config ? null : { feature: f.config.rules, extra: f.config.rulesExtra },
    repo: 'error' in f.config ? null : f.config.repo,
    files: f.files,
    ...('error' in f.config ? { configError: f.config.error } : {}),
  };
}

// One line a program prints, or null when it is missing or fails.
const output = (file: string, args: string[], timeout = 20_000): string | null => {
  try {
    return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout, killSignal: 'SIGKILL', windowsHide: true }).trim() || null;
  } catch {
    return null;
  }
};

export function gather(root: string): Facts {
  const plugin = String((JSON.parse(readFileSync(fileURLToPath(new URL('../../../.claude-plugin/plugin.json', import.meta.url)), 'utf8')) as { version: string }).version);
  const npm = program('npm');
  const range = (spec: string) => (npm ? output(npm, ['view', spec, 'engines.node']) : null);
  const cedarloom = program('cedarloom');
  let app: string | null = null;
  try {
    const listed = npm ? (JSON.parse(output(npm, ['ls', '--global', '--json', '--depth=0', '@cedarloom/app']) ?? '{}') as { dependencies?: Record<string, { version?: string }> }) : {};
    app = listed.dependencies?.['@cedarloom/app']?.version ?? null;
  } catch { /* npm printed no JSON: none found */ }
  let config: Config;
  try {
    const repo = originRepo(root) ?? null;
    const c = resolveConfig({ project: root, repo });
    config = { repo, sandbox: c.sandbox, providers: c.providers, reviewBots: c.reviewBots.logins, rules: c.features['rules'] !== false, rulesExtra: organizationRules() !== undefined };
  } catch (e) {
    config = { error: ((e as Error).message.split('\n')[0] ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '?') };
  }
  const nvm = process.env['NVM_DIR'];
  return {
    node: process.versions.node,
    plugin,
    ranges: { cli: range(`@cedarloom/cli@${plugin}`), app: range('@cedarloom/app') },
    cli: cedarloom ? output(cedarloom, ['--version'])?.split('\n')[0] ?? null : null,
    app,
    managers: MANAGERS.map(([name]) => name).filter((name) => (name === 'nvm' ? Boolean(nvm && existsSync(join(nvm, 'nvm.sh'))) : Boolean(program(name)))),
    programs: Object.fromEntries(PROGRAMS.map((p) => [p, Boolean(program(p))])) as Facts['programs'],
    devcontainer: DEVCONTAINER.find((f) => existsSync(join(root, f))) ?? null,
    files: Object.fromEntries(FILES.map((f) => [f, existsSync(join(root, f))])) as Facts['files'],
    config,
  };
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  const [root = '.', ...rest] = process.argv.slice(2);
  if (rest.length || root.startsWith('-')) {
    console.error('usage: node detect.mts [<repository folder>]');
    process.exitCode = 2;
  } else console.log(JSON.stringify(report(gather(root)), null, 2));
}
