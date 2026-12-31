// The before and after pictures of a pull request that changes a view of the app, from the renders of its CI run.
// Usage: node .github/scripts/pr-pictures.mjs collect <before> <after> <out> | fill|check <number> <run id>
//   collect  copies each picture of the folder <after> that differs from the one in <before>, with that one, to <out>, which app-e2e uploads
//            as the artifact pictures-<shard> (ci.yml)
//   fill     writes its own part of the text, in the Summary: a Before | After table that names the run's changed pictures and links the run,
//            whose artifacts hold them (pr-pictures.yml). GitHub takes an upload from a user's token alone, never from a workflow's.
//   check    fails a ready pull request that changes a view when the run holds no changed picture and the text as it is now shows none and
//            gives no reason (ci.yml)
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isMain } from './main.mjs';

const PICTURE = /^app\/docs\/screenshots\/([\w-]+)\.png$/;
const FILE = /^([\w-]+)\.png$/;
const VIEW = /^app\/packages\/ui\/src\/.+\.(?:tsx|css)$/;
const PART = /<!-- pictures:start -->(?:(?!<!-- pictures:).)*<!-- pictures:end -->/s;
// Six views in light and dark; more are folded.
const OPEN_ROWS = 12;
// GitHub refuses a text above 65,536 characters; a row takes up to 500.
const MAX_ROWS = 80;

/** Copies each picture of the folder after that differs from its namesake in before to out/after, and that one to out/before. */
export function collect(before, after, out) {
  for (const file of readdirSync(after).filter((name) => FILE.test(name))) {
    const old = existsSync(join(before, file));
    if (old && readFileSync(join(before, file)).equals(readFileSync(join(after, file)))) continue;
    for (const [side, from] of old ? [['before', before], ['after', after]] : [['after', after]]) {
      mkdirSync(join(out, side), { recursive: true });
      copyFileSync(join(from, file), join(out, side, file));
    }
  }
}

/** The Markdown of the changed pictures; empty without one. pictures: each one's name with its before and after cell, if it has one. */
function table(pictures) {
  const rows = pictures.map(({ name, before, after }) => {
    const title = name.replace(/-(light|dark)$/, ', $1');
    return `| ${before ? `${title}<br>${before}` : 'New'} | ${after ? `${title}<br>${after}` : 'Removed'} |`;
  });
  if (!rows.length) return '';
  const shown = ['| Before | After |', '| --- | --- |', ...rows.slice(0, MAX_ROWS)].join('\n');
  const left = rows.length > MAX_ROWS ? `\n\n${rows.length - MAX_ROWS} more are in the artifacts of the CI run.` : '';
  return rows.length > OPEN_ROWS ? `<details><summary>${rows.length} changed pictures</summary>\n\n${shown}${left}\n\n</details>` : shown;
}

/** The text with part as the script's own part: in place of the one before, else at the end of the Summary. */
export function withPart(text, part) {
  const own = part && `<!-- pictures:start -->\n${part}\n<!-- pictures:end -->`;
  if (PART.test(text)) return text.replace(PART, () => own);
  if (!own) return text;
  const summary = /^## Summary\b.*$/m.exec(text);
  const from = summary ? summary.index + summary[0].length : text.length;
  const next = text.slice(from).search(/^##? /m);
  const at = next === -1 ? text.length : from + next;
  return `${text.slice(0, at).trimEnd()}\n\n${own}\n\n${text.slice(at)}`.trim();
}

/** Whether the pull request needs a picture or a reason that its text lacks. */
export function lacksPicture(files, text) {
  // What follows the end of each comment; one without an end hides the rest, as on GitHub.
  const visible = text.split('<!--').map((piece, i) => (i ? piece.split('-->').slice(1).join('-->') : piece)).join(' ');
  return files.some((f) => VIEW.test(f.filename)) && !/!\[[^\]]*\]\(|<img\s/i.test(visible) && !/^\W*No user-visible change: *[^\s<]/im.test(visible);
}

function gh(args, input) {
  const r = spawnSync('gh', args, { encoding: 'utf8', input, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout;
}

/** The names of the run's changed pictures, those of each side. */
function changedPictures(run) {
  const folder = mkdtempSync(join(tmpdir(), 'pr-pictures-'));
  try {
    gh(['run', 'download', run, '--pattern', 'pictures-*', '--dir', folder]);
    const names = (side) => readdirSync(folder).map((part) => join(folder, part, side)).filter((path) => existsSync(path))
      .flatMap((path) => readdirSync(path)).flatMap((file) => FILE.exec(file)?.[1] ?? []);
    return { before: new Set(names('before')), after: names('after').sort((a, b) => a.localeCompare(b)) };
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function fill(number, run, { path, read, files, changed }) {
  const { base } = read();
  const repo = base.repo.full_name;
  const inRun = `N/A ([in the CI run](https://github.com/${repo}/actions/runs/${run}))`;
  const { before, after } = changed ? changedPictures(run) : { after: [] };
  const pictures = after.map((name) => ({ name, before: before.has(name) && inRun, after: inRun }));
  for (const { filename, status } of files) {
    const name = status === 'removed' && PICTURE.exec(filename)?.[1];
    if (name) pictures.push({ name, before: `![${name}, before](https://raw.githubusercontent.com/${repo}/${base.sha}/${filename})` });
  }
  // Read right before the write, so an edit made meanwhile stays.
  const old = read().body ?? '';
  const text = withPart(old, table(pictures));
  if (text !== old) gh(['api', '--method', 'PATCH', path, '--input', '-', '--silent'], JSON.stringify({ body: text }));
  console.log(text === old ? 'Nothing to change.' : `Wrote the pictures of #${number}.`);
}

if (isMain(import.meta.url)) {
  const [mode, ...rest] = process.argv.slice(2);
  const [number, run] = rest;
  if (mode === 'collect' && rest.length === 3) collect(...rest);
  else if (['fill', 'check'].includes(mode) && rest.length === 2 && rest.every((id) => /^\d+$/.test(id))) {
    const path = `repos/{owner}/{repo}/pulls/${number}`;
    const read = () => JSON.parse(gh(['api', path]));
    const files = gh(['api', `${path}/files?per_page=100`, '--paginate', '--jq', '.[] | {filename, status}']).split('\n').filter(Boolean).map((line) => JSON.parse(line));
    const pull = read();
    const changed = gh(['api', `repos/{owner}/{repo}/actions/runs/${run}/artifacts?per_page=100`, '--jq', '.artifacts[].name']).split('\n').some((name) => name.startsWith('pictures-'));
    if (mode === 'fill') {
      // A draft's run renders nothing.
      if (!pull.draft) fill(number, run, { path, read, files, changed });
    } else if (!pull.draft && pull.user.type !== 'Bot') {
      // pr-pictures.yml writes nothing for a fork: its author adds the pictures.
      const written = changed && pull.head.repo?.full_name === pull.base.repo.full_name;
      if (!written && lacksPicture(files, pull.body ?? '')) {
        console.log('::error::This pull request changes a view, and no picture of app/docs/screenshots shows it: add a before and an after image or the line "No user-visible change: <why>" to the Summary, then push a commit or run the failed jobs again (app/docs/agents/ui-tests.md).');
        process.exitCode = 1;
      }
    }
  } else {
    console.error('Usage: pr-pictures.mjs collect <before> <after> <out> | fill|check <number> <run id>');
    process.exit(2);
  }
}
