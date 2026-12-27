// Fails on stale docs, each finding with its file and line:
// - a repository path in backticks in README.md, cli/README.md, docs/, site/docs/ or a plugin skill that names no tracked
//   file or folder. A token counts as a repository path when its first folder is tracked at the repository root, beside the
//   file, or (in a plugin) at the plugin's root; it holds when the whole path is tracked from one of them. A path under .cedarloom/,
//   the folder CedarLoom writes in a clone, is not checked,
// - a command of the CLI's usage text that no heading of its page in docs/cli/ names, or a heading there for a command
//   the usage text does not have or with an option that command's usage lines do not name; the same for each `cedarloom <command>`
//   in backticks in a flow template (*.flow.json), whose text workers follow,
// - a page in docs/ that no other tracked Markdown page links, by relative path or GitHub URL, and the site does not publish; cli/README.md
//   links the folder docs/cli/, which holds a page per command,
// - a rule table of docs/plugins/guard.md that differs from the guard's rules,
// - a version on a line that names srt, in the files the first check reads, other than the one CedarLoom accepts (SRT_VERSION).
// Usage: node .github/scripts/docs-check.mjs [<repository folder>]
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { budget } from './skills-audit.mjs';
import { isMain } from './main.mjs';

const { linesOf, links, prose } = budget;

// The path a backticked token names: without trailing punctuation, a #fragment or a :line or :start-end suffix.
const pathOf = (token) => token.replace(/(?<![.,;:])[.,;:]+$/, '').replace(/#.*$|:\d+(-\d+)?$/, '');

// Paths the docs name in a repository CedarLoom works in, in a plugin folder, a sandbox job's folder or a build, not in this repository.
const ELSEWHERE = new Set([
  'app/token', 'app/gh', 'plugins/antigravity', 'plugins/copilot', 'plugins/opencode',
  '.claude-plugin/plugin.json', 'cli/dist/', 'docs/CODEOWNERS', 'docs/agents/review-checklist.md',
  '.github/ISSUE_TEMPLATE', '.github/ISSUE_TEMPLATE/work.md', '.github/copilot-instructions.md',
  '.github/actions', '.github/agents', '.github/copilot', '.github/extensions', '.github/hooks', '.github/lsp.json', '.github/mcp.json', '.github/skills', '.github/plugin/', '.github/plugin/marketplace.json', '.github/instructions', '.github/prompts', '.github/rulesets', '.github/settings.yml',
  '.github/mergify.yml', '.github/mergify.yaml', '.github/.kodiak.toml', '.github/renovate.json', '.github/renovate.json5', '.github/renovate.jsonc',
]);
const SCANNED = /^(README\.md|cli\/README\.md|(docs|site\/docs)\/.*\.mdx?|plugins\/[^/]+\/skills\/.*\.md)$/;
const SRT = 'packages/providers/src/sandbox/srt.mts';
const PATH = /^(?!\.{1,2}\/)[\w@.-]+(\/[\w@.-]+)+\/?$/;

function pathFindings(tracked, read) {
  const files = new Set(tracked);
  const folders = new Set(tracked.flatMap((f) => [...f.matchAll(/\//g)].map((m) => f.slice(0, m.index))));
  const exists = (p) => files.has(p) || folders.has(p);
  return tracked.filter((f) => SCANNED.test(f)).flatMap((file) => {
    // Skill text names its files from the skill root (https://agentskills.io/specification#file-references).
    const bases = ['', posix.dirname(file), ...(/^plugins\/[^/]+/.exec(file) ?? []), ...(/^plugins\/[^/]+\/skills\/[^/]+/.exec(file) ?? [])];
    return [...prose(linesOf(read(file)))].flatMap(([line, text]) => [...text.matchAll(/`([^`\s]+)`/g)].flatMap(([, token]) => {
      const path = pathOf(token);
      if (!PATH.test(path) || ELSEWHERE.has(path) || path.startsWith('.cedarloom/')) return [];
      const at = bases.map((base) => posix.join(base, path).replace(/\/$/, ''));
      if (!bases.some((base) => folders.has(posix.join(base, path.split('/')[0]))) || at.some(exists)) return [];
      return [`${file}:${line}: \`${path}\` names no tracked file or folder`];
    }));
  });
}

// The command names of a syntax: its leading words, with `a | b` alternatives; `merge on | off` is `merge on` and `merge off`.
function commandNames(syntax) {
  const words = [];
  for (const token of syntax.trim().split(/\s+/)) if (/^[a-z][a-z0-9-]*$/.test(token) || token === '|') words.push(token); else break;
  const groups = words.join(' ').split('|').map((g) => g.trim().split(' ').filter(Boolean)).filter((g) => g.length);
  const prefix = groups[0]?.slice(0, -1) ?? [];
  return groups.map((g) => (g.length < groups[0].length ? [...prefix, ...g] : g).join(' '));
}

function commandFindings(usage, tracked, read) {
  // A usage line starts with two spaces, then the syntax up to two spaces; its wrapped description lines start deeper.
  const used = new Set(usage.split('\n').slice(1).flatMap((l) => commandNames(/^ {2}(\S.*?)(?: {2,}|$)/.exec(l)?.[1] ?? '')));
  // Each command's usage text: its usage lines with their wrapped descriptions.
  const blocks = new Map();
  for (const block of usage.split(/\n(?= {2}\S)/).slice(1)) {
    for (const name of commandNames(/^ {2}(\S.*?)(?: {2,}|\n|$)/.exec(block)?.[1] ?? '')) blocks.set(name, `${blocks.get(name) ?? ''}${block}\n`);
  }
  const page = (name) => `docs/cli/${name.split(' ')[0]}.md`;
  const rows = tracked.filter((f) => /^docs\/cli\/[^/]+\.md$|\.flow\.json$/.test(f)).flatMap((file) => linesOf(read(file))
    .flatMap((l, i) => [...(l.startsWith('## ') || file.endsWith('.json') ? l : '').matchAll(/`cedarloom ([^`]*)`/g)]
      .flatMap(([, syntax]) => commandNames(syntax).map((name) => [name, file, i + 1, syntax.match(/--[a-z][a-z-]*/g) ?? []]))));
  const listed = new Set(rows.filter(([name, file]) => file === page(name)).map(([name]) => name));
  return [
    ...[...used].filter((name) => !listed.has(name)).map((name) => `${page(name)}:1: no heading names \`cedarloom ${name}\` of the CLI's usage text`),
    ...rows.filter(([name]) => !used.has(name)).map(([name, file, line]) => `${file}:${line}: \`cedarloom ${name}\` is not in the CLI's usage text`),
    ...rows.filter(([name]) => used.has(name)).flatMap(([name, file, line, flags]) => flags.filter((flag) => !new RegExp(`${flag}(?![a-z-])`).test(blocks.get(name)))
      .map((flag) => `${file}:${line}: \`cedarloom ${name} ${flag}\` is not in the CLI's usage text`)),
  ];
}

// A whole version with its prerelease and build, never part of a longer dotted number such as an IP address.
const VERSION = /(?<![\d.])\d+\.\d+\.\d+(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?(?!\.?\d)/gi;

function srtFindings(tracked, read) {
  const [, accepted] = /const SRT_VERSION = '([^']+)'/.exec(read(SRT));
  return tracked.filter((f) => SCANNED.test(f)).flatMap((file) => linesOf(read(file)).flatMap((text, i) => (/\bsrt\b|sandbox-runtime/i.test(text) ? text.match(VERSION) ?? [] : [])
    .filter((version) => version !== accepted).map((version) => `${file}:${i + 1}: names srt ${version}, CedarLoom accepts ${accepted} (SRT_VERSION in ${SRT})`)));
}

const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

function orphanFindings(tracked, read) {
  const linked = new Set();
  for (const file of tracked.filter((f) => /\.mdx?$/.test(f))) {
    const text = read(file);
    const targets = [
      ...links(text).map(([, t]) => t.split(/[#?]/)[0]).filter((t) => t && !/^[a-z][a-z0-9+.-]*:|^\/\//i.test(t)).map((t) => posix.join(posix.dirname(file), decode(t))),
      // GitHub reads the owner and repository without case.
      ...[...text.matchAll(/github\.com\/CedarLoom\/cedarloom\/(?:blob|tree)\/[^/\s]+\/([^\s)#?>"'`]+)/gi)].map((m) => m[1].replace(/[.,;:]+$/, '')),
    ];
    for (const t of targets) if (t !== file) linked.add(t);
  }
  // The site publishes the pages site/repo-links.ts lists as reference pages.
  if (tracked.includes('site/repo-links.ts')) for (const [, page] of read('site/repo-links.ts').matchAll(/'(docs\/[^']+\.md)'/g)) linked.add(page);
  return tracked.filter((f) => /^docs\/(?!cli\/).*\.md$/.test(f) && !linked.has(f)).map((f) => `${f}:1: no other page links this page`);
}

if (isMain(import.meta.url)) {
  const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '../..'));
  const git = spawnSync('/usr/bin/git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
  if (git.status !== 0) {
    console.log(`::error::git ls-files failed: ${git.error?.message ?? git.stderr.trim()}`);
    process.exit(1);
  }
  // A tracked file deleted in the working tree is gone for the docs too.
  const tracked = git.stdout.split('\0').filter((f) => f && existsSync(join(root, f)));
  const read = (f) => readFileSync(join(root, f), 'utf8');
  const { usageText } = await import(pathToFileURL(join(root, 'cli/src/commands.mts')).href);
  const findings = [...pathFindings(tracked, read), ...commandFindings(await usageText(), tracked, read), ...orphanFindings(tracked, read)];
  if (tracked.includes(SRT)) findings.push(...srtFindings(tracked, read));
  if (tracked.includes('docs/plugins/guard.md')) {
    const page = read('docs/plugins/guard.md'), { withRules } = await import('./guard-doc.mjs');
    if (await withRules(page) !== page) findings.push('docs/plugins/guard.md:1: the rule table is stale, run node .github/scripts/guard-doc.mjs');
  }
  for (const f of findings) console.log(`::error::${f}`);
  if (!findings.length) console.log('docs: every backticked path, CLI command, docs page and srt version checks out');
  process.exit(findings.length ? 1 : 0);
}
