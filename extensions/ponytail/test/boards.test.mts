import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildBoardsView, DEFAULT_BOARD_FOLDER } from '../lib/boards.mts';
import { openFile } from '../lib/open.mts';

const BIN = fileURLToPath(new URL('../bin/ponytail.mts', import.meta.url));

function withTempHome(fn: (home: string) => void): void {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-ponytail-boards-')));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// What a test's boards view reads: HOME, the platform, a fixed clock and no time limit unless until says otherwise.
const reading = (home: string, platform: NodeJS.Platform = 'darwin', until = Infinity) => ({ env: { HOME: home }, platform, now: () => 0, until });

function writeBoard(home: string): string {
  const bandDir = join(home, '.config', 'ponytail', 'band');
  mkdirSync(bandDir, { recursive: true });
  const boardFile = join(bandDir, 'board.html');
  writeFileSync(boardFile, '<!doctype html><title>board</title>\n');
  return boardFile;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// The cards a run of boards printed.
function cardsOf(stdout: unknown): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(String(stdout));
  assert.ok(isRecord(parsed) && Array.isArray(parsed['cards']));
  return parsed['cards'].filter(isRecord);
}

function run(home: string, args: readonly string[], settings = '{}\n'): ReturnType<typeof spawnSync> {
  return spawnSync(process.execPath, [BIN, ...args], {
    encoding: 'utf8',
    input: settings,
    env: { PATH: process.env['PATH'] ?? '', HOME: home },
  });
}

await test('the board card offers Open board on macOS and its link while board.html is a regular file, else its link only', () => {
  withTempHome((home) => {
    const boardFile = join(home, '.config', 'ponytail', 'band', 'board.html');
    const missing = buildBoardsView(reading(home), DEFAULT_BOARD_FOLDER, []).cards[0];
    assert.deepEqual(missing?.buttons, [{ label: 'Copy link', copy: pathToFileURL(boardFile).href }]);

    mkdirSync(join(home, '.config', 'ponytail', 'band'), { recursive: true });
    writeFileSync(join(home, 'other.html'), 'x');
    symlinkSync(join(home, 'other.html'), boardFile);
    assert.equal(buildBoardsView(reading(home), DEFAULT_BOARD_FOLDER, []).cards[0]?.buttons?.length, 1);

    rmSync(boardFile);
    writeBoard(home);
    assert.deepEqual(buildBoardsView(reading(home), DEFAULT_BOARD_FOLDER, []).cards[0], {
      title: 'Local task board',
      detail: 'Ready: the board of your agent sessions.',
      buttons: [
        { label: 'Open board', action: 'open-board' },
        { label: 'Copy link', copy: pathToFileURL(boardFile).href },
      ],
    });
    // Elsewhere open-board has no display to open it on.
    assert.deepEqual(buildBoardsView(reading(home, 'linux'), DEFAULT_BOARD_FOLDER, []).cards[0]?.buttons, [
      { label: 'Copy link', copy: pathToFileURL(boardFile).href },
    ]);
  });
});

await test('without HOME the board card says why and offers nothing', () => {
  assert.deepEqual(buildBoardsView({ ...reading('relative/home') }, DEFAULT_BOARD_FOLDER, []).cards[0], {
    title: 'Local task board',
    detail: 'HOME is not set, so the board folder cannot be found.',
  });
});

function git(dir: string, args: readonly string[], date = '2026-01-02T10:00:00Z'): string {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date, GIT_CONFIG_GLOBAL: '/dev/null' },
  }).trim();
}

// A clone of acme/app in a folder named "my app": four shortcuts in two commits, one in a file named over two lines, one only in the working tree, a clean
// filter and a textconv its config names that must never run, a user config that forces colour, and a band ledger of two
// sessions, one named over two lines. Its last commit.
function project(home: string): string {
  const clone = join(home, 'work', 'my app');
  mkdirSync(join(clone, 'src dir'), { recursive: true });
  git(clone, ['init', '-q', '-b', 'main']);
  git(clone, ['remote', 'add', 'origin', 'git@github.com:acme/app.git']);
  writeFileSync(join(clone, '.gitattributes'), '*.ts filter=probe diff=probe\n');
  writeFileSync(join(clone, 'src dir', 'cache.ts'), 'const a = 1;\n// shortcut: one process only, lock it when two run\n');
  writeFileSync(join(clone, 'run.py'), '# ponytail: first 100 rows, page when more\n/* not a marker: keyboard shortcut: ctrl+k */\n');
  git(clone, ['add', '-A']);
  git(clone, ['commit', '-q', '-m', 'one']);
  writeFileSync(join(clone, 'list.ts'), 'x;\n/* shortcut: no retry, retry when the API flakes */\n');
  writeFileSync(join(clone, 'odd\nname.ts'), 'y;\n// shortcut: a file name over two lines\n');
  git(clone, ['add', '-A']);
  git(clone, ['commit', '-q', '-m', 'two'], '2026-03-04T10:00:00Z');
  writeFileSync(join(clone, 'list.ts'), '// shortcut: uncommitted, not listed\nx;\n/* shortcut: no retry, retry when the API flakes */\n');
  git(clone, ['config', 'filter.probe.clean', `touch ${join(home, 'clean-ran')}; cat`]);
  git(clone, ['config', 'diff.probe.textconv', `touch ${join(home, 'textconv-ran')}; cat`]);
  writeFileSync(join(home, '.gitconfig'), '[color]\n\tui = always\n\tgrep = always\n');
  const band = join(home, '.config', 'ponytail', 'band');
  mkdirSync(band, { recursive: true });
  writeFileSync(join(band, 'my_app.csv'), 'key,started,project,name,cost_usd,turns\na,2026-12-01 10:00,app,"Fix it,\nthen ""ship""",1.25,3\nb,2026-12-02 10:00,app,Plain,2.5,1\n');
  return git(clone, ['rev-parse', 'HEAD']);
}

await test('boards prints a card per watched repository: its committed shortcuts, the oldest first and linked on GitHub, and its band sessions', () => {
  withTempHome((home) => {
    const commit = project(home);
    const empty = join(home, 'work', 'empty');
    mkdirSync(empty, { recursive: true });
    git(empty, ['init', '-q', '-b', 'main']);
    git(empty, ['commit', '-q', '--allow-empty', '-m', 'one']);
    const repos = [
      { repo: 'acme/empty', clone: empty },
      { repo: 'acme/app', clone: join(home, 'work', 'my app') },
      { repo: 'acme/gone', clone: join(home, 'work', 'gone') },
    ];
    const result = run(home, ['boards', JSON.stringify({ repos })]);
    assert.equal(result.status, 0, String(result.stderr));
    const cards = cardsOf(result.stdout);
    assert.deepEqual(cards.map(({ title }) => title), ['Local task board', 'Public benchmark', 'acme/app', 'acme/empty', 'acme/gone']);
    const at = `https://github.com/acme/app/blob/${commit}`;
    assert.deepEqual(cards[2], {
      title: 'acme/app',
      detail: 'The oldest from 2026-01-02; the 4 oldest:',
      stats: [
        { label: 'Shortcuts', value: 4 },
        { label: 'Sessions', value: 2 },
        { label: 'Session cost', value: '$3.75' },
      ],
      items: [
        { label: 'run.py:1', detail: 'ponytail: first 100 rows, page when more', url: `${at}/run.py#L1` },
        { label: 'src dir/cache.ts:2', detail: 'shortcut: one process only, lock it when two run', url: `${at}/src%20dir/cache.ts#L2` },
        { label: 'list.ts:2', detail: 'shortcut: no retry, retry when the API flakes', url: `${at}/list.ts#L2` },
        { label: 'odd\nname.ts:2', detail: 'shortcut: a file name over two lines', url: `${at}/odd%0Aname.ts#L2` },
      ],
      buttons: [{ label: 'Open on GitHub', url: 'https://github.com/acme/app' }],
    });
    assert.equal(existsSync(join(home, 'clean-ran')), false);
    assert.equal(existsSync(join(home, 'textconv-ran')), false);
    assert.deepEqual(cards[3], { title: 'acme/empty', detail: 'No shortcuts deferred.', stats: [{ label: 'Shortcuts', value: 0 }], items: [], buttons: [] });
    assert.match(String(cards[4]?.['detail']), /^Not read: (?!Command failed)/);
  });
});

await test('a clone without a checkout, as the watcher keeps one, is read at its default branch', () => {
  withTempHome((home) => {
    const commit = project(home);
    const bare = join(home, 'work', 'kept');
    mkdirSync(bare, { recursive: true });
    git(bare, ['init', '-q', '-b', 'main']);
    git(bare, ['remote', 'add', 'origin', 'https://github.com/acme/app.git']);
    git(bare, ['fetch', '-q', join(home, 'work', 'my app'), 'main:refs/remotes/origin/main']);
    const [card] = buildBoardsView(reading(home), DEFAULT_BOARD_FOLDER, [{ repo: 'acme/app', clone: bare }]).cards.slice(2);
    assert.equal(card?.stats?.[0]?.value, 4);
    assert.equal(card?.items?.[0]?.url, `https://github.com/acme/app/blob/${commit}/run.py#L1`);
  });
});

await test('a missing blame.ignoreRevsFile leaves the shortcuts and their dates', () => {
  withTempHome((home) => {
    project(home);
    const clone = join(home, 'work', 'my app');
    git(clone, ['config', 'blame.ignoreRevsFile', '.git-blame-ignore-revs']);
    const [card] = buildBoardsView(reading(home), DEFAULT_BOARD_FOLDER, [{ repo: 'acme/app', clone }]).cards.slice(2);
    assert.equal(card?.detail, 'The oldest from 2026-01-02; the 4 oldest:');
    assert.equal(card?.stats?.[0]?.value, 4);
  });
});

await test('a partial clone is read without its remote: the card names the files it lacks and those without a date', () => {
  withTempHome((home) => {
    const source = join(home, 'source');
    const clone = join(home, 'clone');
    mkdirSync(source);
    git(source, ['init', '-q', '-b', 'main']);
    git(source, ['config', 'uploadpack.allowFilter', 'true']);
    git(source, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
    writeFileSync(join(source, 'changed.ts'), 'x;\n');
    writeFileSync(join(source, 'kept.ts'), '// shortcut: kept\n');
    writeFileSync(join(source, 'lacking.ts'), '// shortcut: never fetched\n');
    git(source, ['add', '-A']);
    git(source, ['commit', '-q', '-m', 'one']);
    writeFileSync(join(source, 'changed.ts'), 'x;\n// shortcut: changed\n');
    git(source, ['commit', '-qam', 'two']);
    git(home, ['clone', '-q', '--filter=blob:none', '--no-checkout', pathToFileURL(source).href, clone]);
    // Each fetches the content of its file at HEAD alone.
    git(clone, ['cat-file', '-p', 'HEAD:changed.ts']);
    git(clone, ['cat-file', '-p', 'HEAD:kept.ts']);
    const read = () => {
      const [card] = buildBoardsView(reading(home), DEFAULT_BOARD_FOLDER, [{ repo: 'acme/app', clone }]).cards.slice(2);
      return [card?.detail, card?.items?.map(({ label }) => label)];
    };
    const expected = [
      'The oldest from 2026-01-02; the 2 oldest: Not read, as this partial clone lacks their content: lacking.ts. Without a date, as their history could not be read: changed.ts.',
      ['kept.ts:1', 'changed.ts:2'],
    ];
    // With its remote there, a read that fetched would list lacking.ts.
    assert.deepEqual(read(), expected);
    const folders = join(home, 'folders');
    git(home, ['clone', '-q', '--filter=tree:0', '--no-checkout', pathToFileURL(source).href, folders]);
    rmSync(source, { recursive: true });
    assert.deepEqual(read(), expected);
    const [none] = buildBoardsView(reading(home), DEFAULT_BOARD_FOLDER, [{ repo: 'acme/app', clone: folders }]).cards.slice(2);
    assert.equal(none?.detail, 'Not read: the clone lacks folders of the commit, as a partial one can, and the page fetches nothing');
  });
});

await test('without git on PATH a card says so in words', () => {
  withTempHome((home) => {
    const result = spawnSync(process.execPath, [BIN, 'boards', JSON.stringify({ repos: [{ repo: 'acme/app', clone: home }] })], { encoding: 'utf8', input: '{}\n', env: { PATH: home, HOME: home } });
    assert.equal(cardsOf(result.stdout)[2]?.['detail'], 'Not read: git was not found on the PATH CedarLoom runs with.');
  });
});

await test('a repository left once the time to read clones is up says so', () => {
  withTempHome((home) => {
    project(home);
    const [card] = buildBoardsView(reading(home, 'darwin', 0), DEFAULT_BOARD_FOLDER, [{ repo: 'acme/app', clone: join(home, 'work', 'my app') }]).cards.slice(2);
    assert.deepEqual(card, { title: 'acme/app', detail: 'Not read in time: the page stops reading clones before CedarLoom ends it at 30 seconds.' });
  });
});
await test('boards without watched repositories shows a projects card that says so', () => {
  withTempHome((home) => {
    const result = run(home, ['boards']);
    assert.equal(result.status, 0, String(result.stderr));
    assert.deepEqual(cardsOf(result.stdout)[2], {
      title: 'Projects',
      detail: 'No watched repository has a clone yet: CedarLoom lists each one it watches here.',
    });
  });
});

await test('boards refuses repositories that are not an owner/repo and an absolute clone', () => {
  withTempHome((home) => {
    for (const repos of [[{ repo: 'acme', clone: '/x' }], [{ repo: 'acme/app', clone: 'x' }], 'acme/app']) {
      const result = run(home, ['boards', JSON.stringify({ repos })]);
      assert.equal(result.status, 1);
    }
  });
});

await test('the board-folder setting names the folder, ~/ under HOME, and a relative one is refused', () => {
  withTempHome((home) => {
    const result = run(home, ['boards'], '{"board-folder":"~/boards/band"}\n');
    assert.equal(result.status, 0);
    assert.deepEqual(cardsOf(result.stdout)[0]?.['buttons'], [{ label: 'Copy link', copy: pathToFileURL(join(home, 'boards', 'band', 'board.html')).href }]);
    const relative = run(home, ['boards'], '{"board-folder":"boards/band"}\n');
    assert.equal(relative.status, 1);
    assert.match(String(relative.stderr), /board-folder must be an absolute path or start with ~\//);
  });
});

await test('open-board refuses a board not generated yet', () => {
  withTempHome((home) => {
    const result = run(home, ['open-board']);
    assert.equal(result.status, 1);
    assert.match(String(result.stderr), /no board at .*board\.html yet/);
  });
});

await test('openFile resolves when the opener exits 0 and fails when it exits otherwise or cannot start', async () => {
  await openFile({ command: process.execPath, args: ['-e', 'process.exit(0)'] });
  await assert.rejects(openFile({ command: process.execPath, args: ['-e', 'process.exit(3)'] }), /failed \(exit 3\)/);
  await assert.rejects(openFile({ command: 'no-such-opener-here', args: [] }), /did not start/);
});

await test('bin/ponytail.mts exits 2 on an unknown command', () => {
  const result = spawnSync(process.execPath, [BIN, 'unknown'], { encoding: 'utf8', input: '{}\n' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: ponytail\.mts boards/);
});
