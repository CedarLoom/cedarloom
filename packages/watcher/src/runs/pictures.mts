// The pictures of a run's pull request: the PNG and JPEG files a step's worker saved in SCREENSHOTS of its worktree and named in its
// pull request fields. The watcher keeps its own checked copy of each and uploads that one.
import { lstatSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MAX_ARTIFACT_BYTES, readArtifact, recordArtifact } from '@cedarloom/flow/journal';
import { REPOSITORY_PROVIDERS } from '@cedarloom/contracts/tracker';
import { workerTools } from '@cedarloom/providers/session/registry';
import { log, message, namesOf, repositoryOf } from '../common.mts';
const { screenshots: SCREENSHOTS } = workerTools;

const MAX_PICTURES = 10;
// A Markdown image of a file in SCREENSHOTS: its alternative text and the file's path below that folder. No two repeats of it
// match the same text, as a worker writes the body it runs on.
const PICTURE = new RegExp(String.raw`!\[([^[\]\n]*)\]\(\s*<?(?:\./)?${SCREENSHOTS.replaceAll('.', String.raw`\.`)}([^)<>\n]*)(?:>[^)\n]*)?\)`, 'g');
// A file name that needs no escape in Markdown, on a command line or in a path, with the format it claims.
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,99}\.(?:(png)|jpe?g)$/i;
// The artifact of each picture a pull request text names, by its path in the worktree.
export type Pictures = Record<string, string>;

// Whether bytes are one whole PNG, its chunks from the header to the end one with nothing after it, or one whole JPEG, its segments from the
// start marker over a frame header to the scan, and the end marker last.
function isImage(bytes: Buffer, png: boolean): boolean {
  if (!png) {
    if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
    let at = 2, frame = false;
    while (at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda) {
      frame ||= [0xc0, 0xc1, 0xc2].includes(bytes[at + 1]!);
      at += 2 + bytes.readUInt16BE(at + 2);
    }
    return frame && at + 4 <= bytes.length && bytes.readUInt16BE(at) === 0xffda;
  }
  if (bytes.subarray(0, 8).toString('latin1') !== '\x89PNG\r\n\x1a\n' || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') return false;
  let at = 8, type = '';
  while (at + 12 <= bytes.length && type !== 'IEND') {
    type = bytes.subarray(at + 4, at + 8).toString('latin1');
    at += 12 + bytes.readUInt32BE(at);
  }
  return type === 'IEND' && at === bytes.length;
}

// The body with each picture that refused gives a reason for as N/A with that reason, as a broken image would say nothing.
export const without = (body: string, refused: (path: string) => string | null) =>
  body.replace(PICTURE, (whole, _alt: string, file: string) => { const why = refused(`${SCREENSHOTS}${file.trim()}`); return why === null ? whole : `N/A (picture not uploaded: ${why})`; });

// Copies the pictures body names from files, the worktree of step's worker, into the run's artifacts, each checked on that copy: a
// regular file behind no link, at most 5 MiB, that is the PNG or JPEG its name says, the first MAX_PICTURES files it names. One refused shows as
// N/A with the reason in the body it gives. before: the pictures of the run's last text, which stand for a file this worktree does not hold (a
// hand-off worker has its own) and for one whose content did not change, so no picture is uploaded again for nothing.
export function takePictures(runId: string, step: string, files: string, body: string, before: Pictures): { body: string; pictures: Pictures } {
  const folder = ['.cedarloom', SCREENSHOTS].every((f) => lstatSync(join(files, f.replace(/\/$/, '')), { throwIfNoEntry: false })?.isDirectory());
  const pictures: Pictures = {}, refused = new Map<string, string>();
  const take = (path: string): string | null => {
    const name = path.slice(SCREENSHOTS.length), claims = NAME.exec(name);
    if (!claims) return 'its name is no plain PNG or JPEG file name';
    if (Object.keys(pictures).length + refused.size >= MAX_PICTURES) return `a pull request takes ${MAX_PICTURES} pictures`;
    const file = folder ? lstatSync(join(files, path), { throwIfNoEntry: false }) : undefined, kept = before[path];
    if (!file) { if (kept === undefined) return 'no such file'; pictures[path] = kept; return null; }
    if (!file.isFile()) return 'it is no regular file';
    if (file.size > MAX_ARTIFACT_BYTES) return 'it holds more than 5 MB';
    const { id } = recordArtifact(runId, { sourcePath: join(files, path), name: `screenshot-${name}`, kind: 'screenshot', step }).event;
    const bytes = readArtifact(runId, id);
    if (!isImage(bytes, claims[1] !== undefined)) return 'its content is not the image its name says';
    pictures[path] = kept !== undefined && readArtifact(runId, kept).equals(bytes) ? kept : id;
    return null;
  };
  for (const [, , file = ''] of body.matchAll(PICTURE)) {
    const path = `${SCREENSHOTS}${file.trim()}`;
    if (refused.has(path) || Object.hasOwn(pictures, path)) continue;
    let why: string | null;
    // The error may name a path of this machine, and the body may be public.
    try { why = take(path); } catch (e) { why = 'it was not read'; log(`${files}: picture ${path} not read: ${message(e)}`, 'warn'); }
    if (why !== null) refused.set(path, why);
  }
  return { body: without(body, (path) => refused.get(path) ?? null), pictures };
}

// Whether the host of repo takes the upload of a pull request's pictures.
export const takesPictures = (repo: string) => REPOSITORY_PROVIDERS[namesOf(repo).repository]?.support.uploadPullRequestImages === undefined;

// A body without the targets of its images, to tell whether two hold the same text.
const linksOut = (body: string) => body.replace(/\r\n?/g, '\n').replace(/!\[([^[\]\n]*)\]\([^)\n]*\)/g, '![$1]').trim();
// Makes body, which names pictures, the body of pull request pr with each uploaded. An upload cannot be undone, so it is tried once: where
// it failed, or tried says an earlier call began it, the pictures it left out show as N/A and those it uploaded stay.
export function uploadPictures(runId: string, repo: string, pr: number, body: string, pictures: Pictures, tried: boolean) {
  const provider = repositoryOf(repo);
  if (!tried) {
    const tmp = mkdtempSync(join(tmpdir(), 'cedarloom-pictures-'));
    try {
      mkdirSync(join(tmp, SCREENSHOTS), { recursive: true });
      for (const [path, id] of Object.entries(pictures)) writeFileSync(join(tmp, path), readArtifact(runId, id));
      writeFileSync(join(tmp, 'body.md'), body);
      provider.uploadPullRequestImages(repo, pr, join(tmp, 'body.md'), Object.keys(pictures).map((path) => join(tmp, path)));
      return;
    } catch (e) { log(`${repo}#${pr}: pictures not uploaded: ${message(e)}`, 'warn'); } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  // The pull request holds this text once an upload got as far as writing it, with a link for each picture it uploaded.
  const now = provider.pullRequest(repo, pr).body ?? '';
  provider.editPullRequestBody(repo, pr, without(linksOut(now) === linksOut(body) ? now : body, () => 'the upload failed'));
}
