// The before and after pictures of a pull request that changes a view of the app, from the screenshots it commits.
// Usage: node .github/scripts/pr-pictures.mjs fill|check <number>
//   fill   writes its own part of the text, in the Summary: a Before | After table of the changed screenshots at the merge base and at the
//          head, linked by commit, so they still show once the branch is gone (pr-pictures.yml)
//   check  fails a ready pull request that changes a view, shows no picture and gives no reason, on the text as it is now (ci.yml)
import { spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { isMain } from './main.mjs';

const PICTURE = /^app\/(?:docs\/screenshots|packages\/ui\/e2e\/[\w.-]+-snapshots)\/([\w.-]+)\.png$/;
const VIEW = /^app\/packages\/ui\/src\/.+\.(?:tsx|css)$/;
const PART = /<!-- pictures:start -->(?:(?!<!-- pictures:).)*<!-- pictures:end -->/s;
// Six views in light and dark; more are folded.
const OPEN_ROWS = 12;
// GitHub refuses a text above 65,536 characters; a row takes about 500.
const MAX_ROWS = 80;

/** The Markdown of the pictures among files, as GitHub lists a pull request's; empty without one. link gives a picture's URL. */
export function table(files, link) {
  const rows = files.flatMap(({ filename, status, previous_filename: old }) => {
    const name = PICTURE.exec(filename)?.[1].replace(/-chromium-linux$/, '').replace(/-(light|dark)$/, ', $1');
    if (!name) return [];
    const cell = (side, path) => `${name}<br>![${name}, ${side}](${link(side, path)})`;
    return [`| ${status === 'added' ? 'New' : cell('before', old ?? filename)} | ${status === 'removed' ? 'Removed' : cell('after', filename)} |`];
  });
  if (!rows.length) return '';
  const shown = ['| Before | After |', '| --- | --- |', ...rows.slice(0, MAX_ROWS)].join('\n');
  const left = rows.length > MAX_ROWS ? `\n\n${rows.length - MAX_ROWS} more are in the changed files.` : '';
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
  const r = spawnSync('gh', ['api', ...args], { encoding: 'utf8', input, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`gh api ${args.join(' ')} failed: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout;
}

if (isMain(import.meta.url)) {
  const [mode, number] = process.argv.slice(2);
  if (!['fill', 'check'].includes(mode) || !/^\d+$/.test(number ?? '')) {
    console.error('Usage: pr-pictures.mjs fill|check <number>');
    process.exit(2);
  }
  const path = `repos/{owner}/{repo}/pulls/${number}`;
  const read = () => JSON.parse(gh([path]));
  const files = gh([`${path}/files?per_page=100`, '--paginate', '--jq', '.[] | {filename, status, previous_filename}']).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  let pull = read();
  if (mode === 'fill') {
    const { base, head } = pull;
    const commits = { before: gh([`repos/{owner}/{repo}/compare/${base.sha}...${head.sha}`, '--jq', '.merge_base_commit.sha']).trim(), after: head.sha };
    const part = table(files, (side, file) => `https://raw.githubusercontent.com/${base.repo.full_name}/${commits[side]}/${file}`);
    // Read again right before the write, so an edit made meanwhile stays.
    const old = read().body ?? '';
    const text = withPart(old, part);
    if (text !== old) gh(['--method', 'PATCH', path, '--input', '-', '--silent'], JSON.stringify({ body: text }));
    console.log(text === old ? 'Nothing to change.' : `Wrote the pictures of #${number}.`);
  } else if (!pull.draft && pull.user.type !== 'Bot') {
    // pr-pictures.yml writes the committed pictures at the same time: up to two minutes for it.
    for (let i = 0; i < 12 && lacksPicture(files, pull.body ?? '') && files.some((f) => PICTURE.test(f.filename)); i++) {
      await sleep(10_000);
      pull = read();
    }
    if (lacksPicture(files, pull.body ?? '')) {
      console.log('::error::This pull request changes a view and shows no picture: commit the changed screenshots (app/docs/agents/ui-tests.md), or add a before and an after image or the line "No user-visible change: <why>" to the Summary and then push a commit, an empty one too, as GitHub holds the merge after an edit of the text alone.');
      process.exitCode = 1;
    }
  }
}
