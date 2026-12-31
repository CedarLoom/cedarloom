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
// must not cancel the job `release` of the merge commit. Two runs can find the same release, so the group names no commit.
test('release.yml has no workflow-wide concurrency group; every run shares the one of the job release, and a version the one of its publish', () => {
  assert.doesNotMatch(release, /^concurrency:/m);
  const job = release.slice(release.indexOf('\n  release:\n'));
  assert.match(job, /^ {4}concurrency:\n {6}group: \$\{\{ github\.workflow \}\}-release\n {6}cancel-in-progress: false\n {6}queue: max\n/m);
  for (const name of ['npm', 'skills-npm', 'app-npm'])
    assert.ok(release.includes(`\n      group: \${{ github.workflow }}-${name}-\${{ needs.release.outputs.version }}\n      cancel-in-progress: false\n`), name);
  const rp = release.slice(release.indexOf('\n  release-please:\n'), release.indexOf('\n  release:\n'));
  assert.match(rp, /^ {4}concurrency:\n {6}group: \$\{\{ github\.workflow \}\}-release-please\n/m);
});

// A push that changes the manifest, as each release merge does, releases; the release pull request itself refreshes on the schedule and by hand.
test('release.yml releases on a push that changes the manifest and refreshes the release pull request only on the schedule or a manual run', () => {
  assert.match(release, /^on:\n(?: {2}#.*\n)* {2}push:\n {4}branches: \[main\]\n {4}paths: \[\.release-please-manifest\.json\]\n {2}schedule:\n {4}- cron: '[^']+'.*\n(.*\n)? {2}workflow_dispatch:\n/m);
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

for (const [jobName, step, name] of [['npm', 'Publish the cedarloom command', '@cedarloom/cli'], ['skills-npm', 'Publish the skills', '@cedarloom/skills'], ['app-npm', 'Publish the app', '@cedarloom/app']]) {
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

// Runs the steps that find the release, up to its version, for a run on the commit `sha`. The stub gh answers by its arguments: c0ffee is
// the last commit that changed the manifest, to 0.57.0; `pulls` are the closed release pull requests; `tagObject` is the commit of v0.57.0.
const pull = (label, merge_commit_sha = 'c0ffee', merged_at = '2026-01-01') => ({ number: 7, merged_at, merge_commit_sha, labels: [{ name: `autorelease: ${label}` }] });
function findRelease({ event = 'workflow_dispatch', tag = '', ref = 'refs/heads/main', sha = 'aaaa', pulls = [], tagObject = '', compare = 'ahead' }) {
  const dir = mkdtempSync(join(tmpdir(), 'release-commit-'));
  try {
    writeFileSync(join(dir, 'pulls'), JSON.stringify(pulls));
    writeFileSync(join(dir, '.release-please-manifest.json'), '{".":"0.57.0"}');
    writeFileSync(join(dir, 'out'), '');
    const stubs = `gh() { case "$2" in
  'repos/o/r/pulls?state=closed&base=main&head=o:release-please--branches--main--components--cedarloom') jq -r "$4" pulls ;;
  'repos/o/r/commits?sha=${sha}&path=.release-please-manifest.json&per_page=1') echo c0ffee ;;
  repos/o/r/commits/*/pulls) c=\${2%/pulls}; jq --arg c "\${c##*/}" '[.[] | select(.merge_commit_sha == $c)]' pulls | jq -r "$4" ;;
  repos/o/r/commits/*) echo c0ffee ;;
  repos/o/r/git/ref/tags/*) [ -n "${tagObject}" ] && echo "${tagObject}" ;;
  repos/o/r/compare/*) echo ${compare} ;;
  repos/o/r/contents/*) base64 < .release-please-manifest.json ;;
esac; }
`;
    const steps = [runBlock(release, 'The release commit'), '. ./env', runBlock(release, 'Find the merged release pull request'), "PR=$(sed -n 's/^number=//p' out)", runBlock(release, 'Version to release')];
    const out = spawnSync('bash', ['-e', '-c', stubs + steps.join('\n')], {
      cwd: dir, encoding: 'utf8',
      env: { ...process.env, REPO: 'o/r', TAG_INPUT: tag, GITHUB_EVENT_NAME: event, GITHUB_SHA: sha, GITHUB_REF: ref, GITHUB_OUTPUT: 'out', GITHUB_ENV: 'env' },
    });
    return { status: out.status, output: readFileSync(join(dir, 'out'), 'utf8').trim().split('\n').join(' '), error: out.stdout.includes('::error::') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const released = { status: 0, output: 'revision=c0ffee number=7 version=0.57.0', error: false };
const continued = { ...released, output: 'revision=c0ffee number= version=0.57.0' };

test('release.yml releases the merge commit of the pending release pull request, also with newer commits behind it and on a manual run', () => {
  assert.deepEqual(findRelease({ event: 'push', sha: 'c0ffee', pulls: [pull('pending')], compare: 'identical' }), released);
  assert.deepEqual(findRelease({ event: 'push', pulls: [pull('pending')] }), released);
  assert.deepEqual(findRelease({ pulls: [pull('tagged', 'beef'), pull('pending')] }), released);
});

test('release.yml continues the release of its push on a rerun after the label is replaced, also while a newer release is pending', () => {
  assert.deepEqual(findRelease({ event: 'push', sha: 'c0ffee', pulls: [pull('tagged')], tagObject: 'c0ffee' }), continued);
  assert.deepEqual(findRelease({ event: 'push', pulls: [pull('tagged')], tagObject: 'c0ffee' }), continued);
  assert.deepEqual(findRelease({ event: 'push', pulls: [pull('pending', 'beef'), pull('tagged')], tagObject: 'c0ffee', compare: 'behind' }), continued);
});

test('release.yml fails a push that releases nothing, and a manual run without a merged release goes on', () => {
  for (const pulls of [[], [pull('tagged')], [pull('pending', 'c0ffee', null)]]) {
    assert.deepEqual(findRelease({ event: 'push', pulls }), { status: 1, output: 'revision=c0ffee number=', error: true });
    assert.deepEqual(findRelease({ pulls }), { status: 0, output: 'revision=aaaa number=', error: false });
  }
});

// A manual run with a tag finishes the release of that tag's commit, and only a tag of main.
test('release.yml finishes the release of the commit of a tag on main, and of nothing else', () => {
  const tag = 'v0.57.0';
  const tagObject = 'c0ffee';
  assert.deepEqual(findRelease({ tag, tagObject }), continued);
  assert.deepEqual(findRelease({ tag, tagObject, compare: 'identical' }), continued);
  for (const bad of [{ tag: 'v0.57' }, { tag: 'main' }, { tag: 'v0.58.0' }, { tag, ref: 'refs/heads/other' }, { tag, compare: 'diverged' }, { tag, compare: 'behind' }, { tag, tagObject: 'beef' }])
    assert.equal(findRelease({ tagObject, ...bad }).status, 1, JSON.stringify(bad));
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

test('the setup action pins the setup-node and Node.js of release.yml, and caches only where its input says so', () => {
  const action = readFileSync(new URL('../actions/setup/action.yml', import.meta.url), 'utf8');
  const pins = (text) => [...new Set(text.match(/actions\/setup-node@\S+ # v[\d.]+/g))];
  assert.deepEqual(pins(release), pins(action));
  assert.deepEqual([...new Set(release.match(/(?<=node-version: )[\d.]+$/gm))], action.match(/(?<=^ {4}default: )\d+\.\d+\.\d+$/gm));
  assert.match(action, /\n {8}package-manager-cache: false\n/);
  assert.match(action, /\n {4}- if: inputs\.cache == 'true'\n {6}uses: actions\/cache@/);
  assert.equal(action.match(/uses: actions\/cache/g).length, 1);
});
