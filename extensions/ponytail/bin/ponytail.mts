#!/usr/bin/env node
// Entrypoint for `cedarloom ext run ponytail` with `boards`, `open-board` and `skill-<name>`, which the flows' skills name to print a skill of the
// pinned release.
import { isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { boardPath, buildBoardsView, DEFAULT_BOARD_FOLDER, isBoardFolder, isRegularFile, type Repo } from '../lib/boards.mts';
import { openFile, opener } from '../lib/open.mts';
import { pinnedSkill } from '../plugin/hooks/resolve.mts';

const MAX_STDIN_BYTES = 64 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readBoundedStdin(): Promise<string> {
  if (process.stdin.isTTY) return Promise.resolve('');
  return new Promise((resolveStdin, rejectStdin) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    process.stdin.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      bytes += buf.length;
      if (bytes > MAX_STDIN_BYTES) {
        process.stdin.destroy();
        rejectStdin(new Error('stdin exceeds 64 KiB limit'));
        return;
      }
      chunks.push(buf);
    });
    process.stdin.on('end', () => { resolveStdin(Buffer.concat(chunks).toString('utf8')); });
    process.stdin.on('error', () => { rejectStdin(new Error('failed to read stdin')); });
  });
}

// Returns the board-folder setting from the settings CedarLoom passes on stdin, else the default.
function boardFolderFromStdin(raw: string): string {
  if (!raw.trim()) return DEFAULT_BOARD_FOLDER;
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) throw new Error('stdin settings must be a JSON object');
  const folder = parsed['board-folder'];
  if (folder === undefined) return DEFAULT_BOARD_FOLDER;
  if (typeof folder !== 'string' || !isBoardFolder(folder)) throw new Error('board-folder must be an absolute path or start with ~/');
  return folder;
}

// How long boards reads clones: CedarLoom ends an extension command at 30 seconds, and the view must print before then.
const READ_MS = 20_000;
const REPO = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+){1,20}$/;

// The watched repositories of the JSON argument CedarLoom passes the boards command, `{"repos": [{"repo", "clone"}]}`; none without it.
function reposFromArgument(raw: string | undefined): Repo[] {
  if (raw === undefined) return [];
  const parsed: unknown = JSON.parse(raw);
  const repos = isRecord(parsed) ? parsed['repos'] : undefined;
  if (!Array.isArray(repos)) throw new Error('the argument must be {"repos": [...]}');
  return repos.map((entry: unknown) => {
    const repo = isRecord(entry) ? entry['repo'] : undefined;
    const clone = isRecord(entry) ? entry['clone'] : undefined;
    if (typeof repo !== 'string' || !REPO.test(repo) || typeof clone !== 'string' || !isAbsolute(clone)) {
      throw new Error('each repository must be {"repo": "<owner/repo>", "clone": "<absolute path>"}');
    }
    return { repo, clone };
  });
}

// Opens the board in folder with the system's opener; a board not generated yet, or one HOME cannot place, is refused.
async function openBoard(folder: string): Promise<{ opened: string }> {
  const path = boardPath(process.env, folder);
  if (path === null) throw new Error('HOME is not set, so the board folder cannot be found');
  if (!isRegularFile(path)) throw new Error(`no board at ${path} yet: the band writes it as your agents work`);
  const url = pathToFileURL(path).href;
  await openFile(opener(process.platform, url));
  return { opened: url };
}

async function main(): Promise<number> {
  const command = process.argv[2] ?? '';
  if (command === 'skill') {
    process.stdout.write(`${JSON.stringify({ lines: pinnedSkill(process.argv[3] ?? '').split('\n') })}\n`);
    return 0;
  }
  if (command !== 'boards' && command !== 'open-board') {
    process.stderr.write('usage: ponytail.mts boards [<json>] | open-board | skill <name>\n');
    return 2;
  }
  const folder = boardFolderFromStdin(await readBoundedStdin());
  const reading = { env: process.env, platform: process.platform, now: Date.now, until: Date.now() + READ_MS };
  const output = command === 'boards' ? buildBoardsView(reading, folder, reposFromArgument(process.argv[3])) : await openBoard(folder);
  process.stdout.write(`${JSON.stringify(output)}\n`);
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
