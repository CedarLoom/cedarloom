import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const workflow = (name) => readFileSync(new URL(`../workflows/${name}`, import.meta.url), 'utf8');
const release = workflow('release.yml');

// The `run: |` block of the step with this name (`- name:`, or `name:` after `- if:`), without its indentation.
function runBlock(text, name) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.trim().replace(/^- /, '') === `name: ${name}`);
  assert.ok(start >= 0, `step ${name}`);
  const run = lines.findIndex((l, i) => i > start && /^ +run: \|$/.test(l));
  const indent = lines[run + 1].match(/^ */)[0].length;
  const body = [];
  for (const line of lines.slice(run + 1)) {
    if (line.trim() && line.match(/^ */)[0].length < indent) break;
    body.push(line.slice(indent));
  }
  return body.join('\n');
}

// GitHub keeps one pending run per concurrency group and cancels the older one: a push after the release merge
// must not cancel the job `release` of the merge commit.
test('release.yml has no workflow-wide concurrency group; the job release has one per commit', () => {
  assert.doesNotMatch(release, /^concurrency:/m);
  const job = release.slice(release.indexOf('\n  release:\n'));
  assert.match(job, /^ {4}concurrency:\n {6}group: \$\{\{ github\.workflow \}\}-release-\$\{\{ github\.sha \}\}\n/m);
  const rp = release.slice(release.indexOf('\n  release-please:\n'), release.indexOf('\n  release:\n'));
  assert.match(rp, /^ {4}concurrency:\n {6}group: \$\{\{ github\.workflow \}\}-release-please\n/m);
});

// A push releases a merged release pull request; the release pull request itself refreshes on the schedule and by hand.
test('release.yml releases on a push and refreshes the release pull request only on the schedule or a manual run', () => {
  assert.match(release, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}schedule:\n {4}- cron: '[^']+'.*\n(.*\n)? {2}workflow_dispatch:\n/m);
  const rp = release.slice(release.indexOf('\n  release-please:\n'), release.indexOf('\n  release:\n'));
  assert.match(rp, /^ {4}if: .*github\.event_name != 'push'/m);
  const job = release.slice(release.indexOf('\n  release:\n'), release.indexOf('\n  npm:\n'));
  assert.match(job, /^ {4}if: github\.repository == 'CedarLoom\/cedarloom'\n/m);
});

// gh pr edit removes the pending label before it fails on a missing one; the job then finds no release pull request.
test('release.yml creates the tagged label before it marks the release pull request', () => {
  const block = runBlock(release, 'Mark the release pull request as tagged');
  assert.match(block, /^gh label create 'autorelease: tagged' .*--force\ngh pr edit /m);
});

// Runs the step on a CHANGELOG.md. Stub: each gh call lands in calls/<n> as NUL-separated arguments; `gh release view`
// succeeds when the Release exists.
function createRelease(exists) {
  const dir = mkdtempSync(join(tmpdir(), 'release-notes-'));
  try {
    writeFileSync(join(dir, 'CHANGELOG.md'), '# Changelog\n\n## [0.14.0](x) (2026-12-05)\n\n### Features\n\n* one\n\n## [0.13.0](x)\n\n* old\n');
    mkdirSync(join(dir, 'calls'));
    const stubs = `n=0
gh() { n=$((n + 1)); printf '%s\\0' "$@" > "calls/$n"; case "$1 $2" in 'release view') return ${exists ? 0 : 1} ;; esac; }
`;
    const out = spawnSync('bash', ['-e', '-c', stubs + runBlock(release, 'Tag and create the GitHub Release')], { cwd: dir, env: { ...process.env, REPO: 'o/r', SHA: 'abc', VERSION: '0.14.0' }, encoding: 'utf8' });
    assert.equal(out.status, 0, out.stdout + out.stderr);
    return readdirSync(join(dir, 'calls')).sort((a, b) => a - b).map((f) => readFileSync(join(dir, 'calls', f), 'utf8').split('\0').slice(0, -1));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const view = ['release', 'view', 'v0.14.0', '--repo', 'o/r'];

test('release.yml creates one Release on the tag v<version>, with the changelog section of that version', () => {
  assert.deepEqual(createRelease(false), [
    view,
    ['release', 'create', 'v0.14.0', '--repo', 'o/r', '--target', 'abc', '--notes', '\n### Features\n\n* one', '--latest'],
  ]);
});

// A rerun after the Release step finishes the job's later steps and creates no second Release.
test('release.yml leaves an existing Release alone', () => {
  assert.deepEqual(createRelease(true), [view]);
});

const job = (name) => release.slice(release.indexOf(`\n  ${name}:\n`) + 1).split(/\n  [a-z-]+:\n/)[0];

// A ref users install from is written by the job plugin-ref alone, after the bundle's digest and the commit's content check.
test('release.yml pushes refs only in the job plugin-ref, and only after it checks the bundle digest and the generated commit', () => {
  for (const other of ['release', 'plugin-bundle', 'cli-pack', 'npm', 'finish']) assert.doesNotMatch(job(other), /git push/, other);
  const steps = job('plugin-ref').split('\n      - ').map((step) => step.match(/name: (.*)/)?.[1]).filter(Boolean);
  const at = (name) => steps.indexOf(name);
  assert.ok(at("Check the bundle's digest") >= 0);
  assert.ok(at("Check the bundle's digest") < at('Make the generated commit'));
  assert.ok(at('Make the generated commit') < at('Check the generated commit'));
  assert.ok(at('Check the generated commit') < at('Push the tag and move stable'));
});

// The build runs the repository's code: the job that runs it holds no token that signs or publishes.
test('release.yml gives the job plugin-bundle no id-token', () => {
  assert.doesNotMatch(job('plugin-bundle'), /id-token: write/);
});

// The publish token is the job npm's alone: the job that builds the package holds none, and the job npm builds and checks out nothing.
test('release.yml gives id-token to the job npm of the CLI, for the release on main only, and to no job that builds it', () => {
  assert.doesNotMatch(job('cli-pack'), /id-token: write/);
  const npm = job('npm');
  assert.match(npm, /id-token: write/);
  assert.match(npm, /^ {4}if: .*github\.ref == 'refs\/heads\/main'.*needs\.release\.outputs\.version != ''/m);
  assert.doesNotMatch(npm, /uses: actions\/checkout|pnpm install|npm ci/);
});

// Runs a publish step on a tarball of these manifests. Stubs: gh answers with the check script, and npm answers `view` with the version
// when it is on npm and logs every call. The check itself runs with the real node and npm, which read the tarball.
const checkScript = readFileSync(new URL('packed-package.mjs', import.meta.url), 'utf8');
function publishStep(step, manifests, { onNpm = false, gh = 'cat script' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'publish-step-'));
  try {
    for (const [folder, manifest] of Object.entries(manifests)) {
      mkdirSync(join(dir, folder));
      writeFileSync(join(dir, folder, 'package.json'), JSON.stringify(manifest));
    }
    const PACKAGE = join(dir, 'p.tgz');
    assert.equal(spawnSync('tar', ['-czf', PACKAGE, ...Object.keys(manifests)], { cwd: dir }).status, 0);
    writeFileSync(join(dir, 'script'), checkScript);
    writeFileSync(join(dir, 'calls'), '');
    const stubs = `gh() { ${gh}; }
npm() { echo "$1" >> calls; case "$1" in view) ${onNpm ? 'echo 1.2.3' : 'return 1'} ;; esac; }
`;
    const out = spawnSync('bash', ['-e', '-c', stubs + runBlock(release, step)], {
      cwd: dir, encoding: 'utf8',
      env: { ...process.env, RUNNER_TEMP: dir, GITHUB_REPOSITORY: 'o/r', GITHUB_SHA: 'aaaa', VERSION: '1.2.3', PACKAGE, DIGEST: createHash('sha256').update(readFileSync(PACKAGE)).digest('hex') },
    });
    return { status: out.status, calls: readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').join(' ') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const [jobName, step, name] of [['npm', 'Publish the cedarloom command', '@cedarloom/cli'], ['app-npm', 'Publish the app', '@cedarloom/app']]) {
  const good = { name, version: '1.2.3', publishConfig: { access: 'public' } };
  test(`release.yml publishes the checked package in the job ${jobName}, and a rerun skips a version on npm`, () => {
    assert.deepEqual(publishStep(step, { package: good }), { status: 0, calls: 'view publish' });
    assert.deepEqual(publishStep(step, { package: good }, { onNpm: true }), { status: 0, calls: 'view' });
  });
  test(`release.yml publishes nothing in the job ${jobName} when the manifest is refused or the check stops`, () => {
    const refused = [
      { package: { ...good, name: '@cedarloom/other' } },
      { package: { ...good, version: '1.2.4' } },
      { package: { ...good, publishConfig: { access: 'public', tag: 'next' } } },
      // npm reads the later of two manifests.
      { package: good, second: { ...good, version: '1.2.4' } },
    ];
    for (const manifests of refused) assert.deepEqual(publishStep(step, manifests), { status: 1, calls: '' }, JSON.stringify(manifests));
    for (const gh of ['return 1', 'true', 'echo "process.exit(0)"', 'echo "throw 1"'])
      assert.deepEqual(publishStep(step, { package: good }, { gh }), { status: 1, calls: '' }, gh);
  });
}

// Runs the step "The release commit" with a stub gh that answers by its arguments; returns its exit status, outputs and message.
function releaseCommit({ tag, ref = 'refs/heads/main', commit = 'c0ffee', tagObject = commit, compare = 'ahead' }) {
  const dir = mkdtempSync(join(tmpdir(), 'release-commit-'));
  try {
    const stubs = `gh() { case "$2" in
  repos/o/r/commits/*) echo ${commit} ;;
  repos/o/r/git/ref/tags/*) echo ${tagObject} ;;
  repos/o/r/compare/*) echo ${compare} ;;
esac; }
`;
    writeFileSync(join(dir, 'out'), '');
    writeFileSync(join(dir, 'env'), '');
    const out = spawnSync('bash', ['-e', '-c', stubs + runBlock(release, 'The release commit')], {
      cwd: dir, encoding: 'utf8',
      env: { ...process.env, REPO: 'o/r', TAG_INPUT: tag, GITHUB_SHA: 'aaaa', GITHUB_REF: ref, GITHUB_OUTPUT: join(dir, 'out'), GITHUB_ENV: join(dir, 'env') },
    });
    return { status: out.status, output: readFileSync(join(dir, 'out'), 'utf8'), env: readFileSync(join(dir, 'env'), 'utf8'), stdout: out.stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A push releases its own commit; a manual run with a tag finishes the release of that tag's commit, and only a tag of main.
test('release.yml finishes the release of the commit of a tag on main, and of nothing else', () => {
  assert.deepEqual(releaseCommit({ tag: '' }), { status: 0, output: 'revision=aaaa\n', env: 'SHA=aaaa\n', stdout: '' });
  assert.deepEqual(releaseCommit({ tag: 'v0.57.0' }), { status: 0, output: 'revision=c0ffee\n', env: 'SHA=c0ffee\n', stdout: '' });
  assert.deepEqual(releaseCommit({ tag: 'v0.57.0', compare: 'identical' }).status, 0);
  for (const bad of [{ tag: 'v0.57' }, { tag: 'main' }, { tag: 'v0.57.0', ref: 'refs/heads/other' }, { tag: 'v0.57.0', compare: 'diverged' }, { tag: 'v0.57.0', compare: 'behind' }, { tag: 'v0.57.0', tagObject: 'beef' }])
    assert.equal(releaseCommit(bad).status, 1, JSON.stringify(bad));
});

// The jobs that build a package take the setup action, never with its cache: a cache another run wrote would reach what the release ships.
test('release.yml sets up the jobs that build a package with the setup action, without its cache', () => {
  for (const name of ['plugin-bundle', 'cli-pack', 'app-pack']) {
    assert.match(job(name), /\n {6}- uses: \.\/\.github\/actions\/setup # .*\n {8}with:\n {10}cache: 'false'\n/, name);
    assert.doesNotMatch(job(name), /actions\/setup-node|actions\/cache/, name);
  }
});

// CodeQL (actions/cache-poisoning): a job that checks out a release commit and holds a write token or an OIDC token restores and saves no cache.
test('release.yml sets up Node.js without a package cache in the jobs that keep their own setup', () => {
  for (const name of ['release-please', 'stable-install', 'app-smoke'])
    assert.match(job(name), /actions\/setup-node@\S+ # v[\d.]+\n {8}with:\n {10}node-version: [\d.]+\n {10}package-manager-cache: false\n/, name);
});

// gh api prints a 404's body to stdout and exits 1. Stubs: git names main's commit, gh logs each call into calls.
test('skills-pin.yml creates the pin branch from main when GitHub has none, and turns auto-merge on for its commit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-pin-step-'));
  try {
    writeFileSync(join(dir, 'pin.json'), JSON.stringify({ title: 't', body: 'b', additions: [] }));
    const stubs = `git() { echo mainsha; }
node() { echo "node $*" >> calls; return 2; }
gh() {
  echo "gh $*" >> calls
  case "$*" in
    *git/ref/heads/*) echo '{"message":"Not Found","status":"404"}'; return 1 ;;
    *'graphql --input'*) cat > /dev/null; echo pinsha ;;
    'pr list'*id,autoMergeRequest*) echo PR_1 ;;
  esac
}
`;
    const run = spawnSync('bash', ['-c', stubs + runBlock(workflow('skills-pin.yml'), 'Commit the pin and open its pull request')], {
      cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, RUNNER_TEMP: dir, GH_REPO: 'o/r', VERSION: '0.8.0', BOT: 'app[bot]', COMMITS: 'q', RESET: 'm', ENABLE: 'enable' },
    });
    assert.equal(run.status, 0, run.stderr);
    const calls = readFileSync(join(dir, 'calls'), 'utf8');
    assert.match(calls, /^gh api repos\/o\/r\/git\/refs -f ref=refs\/heads\/skills-pin\/0\.8\.0 -f sha=mainsha$/m);
    assert.match(calls, /^gh api graphql --input /m);
    assert.match(calls, /^gh api graphql -f id=PR_1 -f head=pinsha -f query=enable$/m);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the setup action pins the setup-node and Node.js of release.yml, and caches only where its input says so', () => {
  const action = readFileSync(new URL('../actions/setup/action.yml', import.meta.url), 'utf8');
  const pins = (text) => [...new Set(text.match(/actions\/setup-node@\S+ # v[\d.]+/g))];
  assert.deepEqual(pins(release), pins(action));
  assert.deepEqual([...new Set(release.match(/(?<=node-version: )[\d.]+$/gm))], action.match(/(?<=^ {4}default: )\d+\.\d+\.\d+$/gm));
  assert.match(action, /\n {8}package-manager-cache: false\n/);
  assert.match(action, /\n {4}- if: inputs\.cache == 'true'\n {6}uses: actions\/cache@/);
  assert.equal(action.match(/uses: actions\/cache/g).length, 1);
});
