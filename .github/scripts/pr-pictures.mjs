// The before and after pictures of a pull request that changes a view of the app, from the renders of its CI run.
// Usage: node .github/scripts/pr-pictures.mjs collect <before> <after> <out> | fill|check <number> <run id>
//   collect  copies each picture of the folder <after> that differs from the one in <before>, with that one, to <out>, which app-e2e uploads
//            as the artifact pictures-<shard> (ci.yml)
//   fill     writes its own part of the text, in the Summary: a Before | After table of the run's pictures, uploaded into the text with the
//            token in PICTURES_TOKEN (pr-pictures.yml). GitHub takes an upload from a user's token alone, never from a workflow's.
//   check    fails a ready pull request that changes a view when the run holds no changed picture and the text as it is now shows none and
//            gives no reason (ci.yml)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isMain } from './main.mjs';

const PICTURE = /^app\/docs\/screenshots\/([\w-]+)\.png$/;
const FILE = /^([\w-]+)\.png$/;
const VIEW = /^app\/packages\/ui\/src\/.+\.(?:tsx|css)$/;
const PART = /<!-- pictures:start(?: \w+)? -->(?:(?!<!-- pictures:).)*<!-- pictures:end -->/s;
// A picture fill names by its file, until the upload puts its address there.
const LOCAL = /!\[[^\]]*\]\((?:before|after)-[\w-]+\.png\)/g;
// Six views in light and dark; more are folded.
const OPEN_ROWS = 12;
// GitHub refuses a text above 65,536 characters; a row takes about 500.
const MAX_ROWS = 80;
// What one `gh pr edit` attaches.
const MAX_FILES = 50;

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

/** The Markdown of the changed pictures; empty without one. pictures: each one's name with the address of its before and after, if it has one. */
function table(pictures) {
  const rows = pictures.map(({ name, before, after }) => {
    const title = name.replace(/-(light|dark)$/, ', $1');
    const cell = (side, address) => `${title}<br>![${title}, ${side}](${address})`;
    return `| ${before ? cell('before', before) : 'New'} | ${after ? cell('after', after) : 'Removed'} |`;
  });
  if (!rows.length) return '';
  const shown = ['| Before | After |', '| --- | --- |', ...rows.slice(0, MAX_ROWS)].join('\n');
  const left = rows.length > MAX_ROWS ? `\n\n${rows.length - MAX_ROWS} more are in the artifacts of the CI run.` : '';
  return rows.length > OPEN_ROWS ? `<details><summary>${rows.length} changed pictures</summary>\n\n${shown}${left}\n\n</details>` : shown;
}

/** The text with part as the script's own part, marked with the digest of its pictures: in place of the one before, else at the end of the Summary. */
export function withPart(text, part, digest) {
  const own = part && `<!-- pictures:start${digest ? ` ${digest}` : ''} -->\n${part}\n<!-- pictures:end -->`;
  if (PART.test(text)) return text.replace(PART, () => own);
  if (!own) return text;
  const summary = /^## Summary\b.*$/m.exec(text);
  const from = summary ? summary.index + summary[0].length : text.length;
  const next = text.slice(from).search(/^##? /m);
  const at = next === -1 ? text.length : from + next;
  return `${text.slice(0, at).trimEnd()}\n\n${own}\n\n${text.slice(at)}`.trim();
}

/** The text with N/A and a link to the run for each picture no upload replaced, and without the digest then, so the next run tries again. */
function withoutLocal(text, run) {
  return text.replace(PART, (part) => {
    const left = part.replace(LOCAL, () => `N/A ([not uploaded](${run}))`);
    return left === part ? part : left.replace(/^<!-- pictures:start \w+ -->/, () => '<!-- pictures:start -->');
  });
}

/** Whether the pull request needs a picture or a reason that its text lacks. */
export function lacksPicture(files, text) {
  // What follows the end of each comment; one without an end hides the rest, as on GitHub.
  const visible = text.split('<!--').map((piece, i) => (i ? piece.split('-->').slice(1).join('-->') : piece)).join(' ');
  return files.some((f) => VIEW.test(f.filename)) && !/!\[[^\]]*\]\(|<img\s/i.test(visible) && !/^\W*No user-visible change: *[^\s<]/im.test(visible);
}

function gh(args, { input, token } = {}) {
  const r = spawnSync('gh', args, { encoding: 'utf8', input, maxBuffer: 1 << 26, env: token ? { ...process.env, GH_TOKEN: token } : process.env });
  if (r.status !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout;
}

/** The run's changed pictures in folder, as before-<name>.png and after-<name>.png, by name. */
function download(run, folder) {
  const parts = join(folder, 'artifacts');
  gh(['run', 'download', run, '--pattern', 'pictures-*', '--dir', parts]);
  const names = new Set();
  for (const part of readdirSync(parts)) for (const side of ['before', 'after']) {
    const from = join(parts, part, side);
    if (!existsSync(from)) continue;
    for (const file of readdirSync(from).filter((name) => FILE.test(name) && lstatSync(join(from, name)).isFile())) {
      cpSync(join(from, file), join(folder, `${side}-${file}`));
      names.add(FILE.exec(file)[1]);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

function fill(number, run, { pull, read, files, changed }) {
  const path = `repos/{owner}/{repo}/pulls/${number}`;
  const repo = pull.base.repo.full_name;
  const write = (text) => gh(['api', '--method', 'PATCH', path, '--input', '-', '--silent'], { input: JSON.stringify({ body: text }) });
  const folder = mkdtempSync(join(tmpdir(), 'pr-pictures-'));
  try {
    const here = (side, name) => (existsSync(join(folder, `${side}-${name}.png`)) ? `${side}-${name}.png` : undefined);
    const pictures = changed ? download(run, folder).map((name) => ({ name, before: here('before', name), after: here('after', name) })) : [];
    for (const { filename, status } of files) {
      const name = status === 'removed' && PICTURE.exec(filename)?.[1];
      if (name) pictures.push({ name, before: `https://raw.githubusercontent.com/${repo}/${pull.base.sha}/${filename}` });
    }
    const uploads = pictures.slice(0, MAX_ROWS).flatMap(({ before, after }) => [before, after]).filter((file) => file && existsSync(join(folder, file)));
    const part = table(pictures);
    const hash = createHash('sha256').update(part);
    for (const file of uploads) hash.update(readFileSync(join(folder, file)));
    const digest = hash.digest('hex').slice(0, 16);
    // Read right before each write, so an edit made meanwhile stays.
    const old = read().body ?? '';
    if (part ? old.includes(`<!-- pictures:start ${digest} -->`) : !PART.test(old)) return console.log('Nothing to change.');
    const token = process.env.PICTURES_TOKEN;
    let text = withPart(old, part, digest);
    const body = join(folder, 'body.md');
    for (let i = 0; token && i < uploads.length; i += MAX_FILES) {
      writeFileSync(body, text);
      try {
        gh(['pr', 'edit', number, '--repo', repo, '--body-file', body, ...uploads.slice(i, i + MAX_FILES).flatMap((file) => ['--attach', join(folder, file)])], { token });
      } catch (error) {
        console.log(`::warning::${error.message.replaceAll('\n', ' ')}`);
      }
      // gh writes the text with the addresses of the files it uploaded; where it uploaded none, the text is still the old one.
      const now = read().body ?? '';
      if (now.includes(`<!-- pictures:start ${digest} -->`)) text = now;
    }
    if (!token && uploads.length) console.log('::warning::The secret PICTURES_TOKEN is not set, so no picture is uploaded (docs/development.md#pictures).');
    const last = withoutLocal(text, `https://github.com/${repo}/actions/runs/${run}`);
    if (last !== (read().body ?? '')) write(last);
    console.log(`Wrote the pictures of #${number}.`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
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
      if (!pull.draft) fill(number, run, { pull, read, files, changed });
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
