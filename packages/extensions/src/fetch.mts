// Fetches one pinned commit of an extension with hooks, submodules and filters off, and checks its cedarloom-extension.json from git's
// object database.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { FULL_SHA, manifestErrors } from '@cedarloom/contracts/manifest';
import type { Scheme } from '@cedarloom/contracts/names';
import { escaped, sh } from '@cedarloom/shared/child';
import { Failure } from '@cedarloom/shared/failure';
import { hookFreeGit } from '@cedarloom/shared/git';
import { templatesOf } from './flows.mts';
import { fail, orFail } from './store.mts';
const UNADVERTISED = /unadvertised object|not our ref|Server does not allow request|couldn't find remote ref|no such remote ref/i;
const MANIFEST_FILE = 'cedarloom-extension.json';
export const MAX_MANIFEST_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 300_000;

// NO_FSCK_CFG for the source-ref fetch, whose objects are thrown away (onSourceRef); REMOTE_CFG for every other remote call.
const NO_FSCK_CFG = [
  '-c', 'transfer.bundleURI=false',
  '-c', 'fetch.recurseSubmodules=false',
  '-c', 'maintenance.auto=false',
  '-c', 'gc.auto=0',
] as const;
const REMOTE_CFG = [...NO_FSCK_CFG, '-c', 'fetch.fsckObjects=true', '-c', 'transfer.fsckObjects=true'] as const;

const LOCAL_GIT_ENV = {
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_LFS_SKIP_SMUDGE: '1',
  LC_ALL: 'C',
};

function gitStderr(error: unknown): string {
  const err = error as { stderr?: unknown; message?: unknown };
  const text = Buffer.isBuffer(err.stderr) ? err.stderr.toString('utf8') : typeof err.stderr === 'string' && err.stderr.trim() ? err.stderr : String(err.message ?? error);
  return escaped(text.trim());
}

// The transports a fetch of a URL of scheme may use. git checks GIT_ALLOW_PROTOCOL after the user's url.<base>.insteadOf rewrites, and
// the common one turns https://github.com/ into git@github.com:, so an https or ssh source may go over either; file stays file.
const transports = (scheme: Scheme) => (scheme === 'file' ? 'file' : 'https:ssh');

// Refuses a pinned commit that no branch or tag of url holds: GitHub serves any commit of a repository's fork network by its id, so a
// commit only a fork holds would install as url. A branch or tag tip passes by ls-remote; else every branch and tag of url, their
// whole history, is fetched into a scratch repository inside store, removed after, whose refs must then reach the commit. Each call
// runs in that scratch folder, where GIT_CEILING_DIRECTORIES stops git at store, and names the bare repository by GIT_DIR, which
// safe.bareRepository=explicit asks for. The fetch skips fsck: its objects are thrown away, and an old malformed commit of the
// source would refuse a good pin.
function onSourceRef(store: string, git: string, url: string, scheme: Scheme, commit: string): void {
  const scratch = mkdtempSync(join(store, '.add-'));
  try {
    const remoteEnv = { GIT_ALLOW_PROTOCOL: transports(scheme), GIT_LFS_SKIP_SMUDGE: '1', GIT_CEILING_DIRECTORIES: store };
    let refs: string;
    try {
      refs = hookFreeGit(scratch, git, GIT_TIMEOUT_MS, remoteEnv)(...REMOTE_CFG, 'ls-remote', '--heads', '--tags', '--', url);
    } catch (e) {
      fail(`git ls-remote failed: ${gitStderr(e)}`);
    }
    if (refs.split(/\r?\n/).some((l) => l.split('\t')[0]?.toLowerCase() === commit)) return;
    try {
      sh(scratch, git, ['init', '-q', '--bare', '--template=', `--object-format=${commit.length === 64 ? 'sha256' : 'sha1'}`], GIT_TIMEOUT_MS, LOCAL_GIT_ENV);
    } catch (e) {
      fail(`git init failed: ${gitStderr(e)}`);
    }
    try {
      hookFreeGit(scratch, git, GIT_TIMEOUT_MS, { ...remoteEnv, GIT_DIR: scratch })(...NO_FSCK_CFG, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', '--', url, '+refs/heads/*:refs/heads/*', '+refs/tags/*:refs/tags/*');
    } catch (e) {
      fail(`git fetch of the branches and tags failed: ${gitStderr(e)}`);
    }
    const local = hookFreeGit(scratch, git, GIT_TIMEOUT_MS, { ...LOCAL_GIT_ENV, GIT_DIR: scratch });
    const refused = `commit ${commit} is on no branch or tag of ${escaped(url)}: a commit only another repository holds, as a fork does, is not installed`;
    // cat-file -e exits 1, and says nothing, for an object the fetch did not bring: no ref holds it.
    try { local('cat-file', '-e', commit); } catch (e) {
      if ((e as { status?: unknown }).status === 1) fail(refused);
      fail(`git cat-file failed: ${gitStderr(e)}`);
    }
    let holding: string;
    try {
      holding = local('for-each-ref', '--count=1', '--format=%(refname)', '--contains', commit, 'refs/heads', 'refs/tags').trim();
    } catch (e) {
      fail(`git for-each-ref failed: ${gitStderr(e)}`);
    }
    if (!holding) fail(refused);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// Fetches one commit into a temporary staging folder inside store, validates cedarloom-extension.json from git objects,
// checks it out detached with hooks, submodules and filters disabled, and checks the flows it ships. Always removes staging on error.
export function fetchAndValidate(
  store: string,
  git: string,
  env: NodeJS.ProcessEnv,
  url: string,
  scheme: Scheme,
  givenCommit: string | undefined,
  expectedId?: string,
): { staging: string; commit: string; manifest: Record<string, unknown>; id: string; version: string } {
  const staging = mkdtempSync(join(store, '.add-'));
  try {
    const remoteGit = hookFreeGit(staging, git, GIT_TIMEOUT_MS, { GIT_ALLOW_PROTOCOL: transports(scheme), GIT_LFS_SKIP_SMUDGE: '1', GIT_CEILING_DIRECTORIES: store });
    const localGit = hookFreeGit(staging, git, GIT_TIMEOUT_MS, { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_LFS_SKIP_SMUDGE: '1' });

    let commit = givenCommit;
    if (!commit) {
      let out: string;
      try {
        out = remoteGit(...REMOTE_CFG, 'ls-remote', '--', url, 'HEAD');
      } catch (e) {
        fail(`git ls-remote failed: ${gitStderr(e)}`);
      }
      const line = out.split(/\r?\n/).find((l) => l.endsWith('\tHEAD'));
      const sha = line?.split('\t')[0]?.toLowerCase() ?? '';
      if (!FULL_SHA.test(sha)) fail(`remote HEAD not found at ${escaped(url)}`);
      commit = sha;
    } else {
      onSourceRef(store, git, url, scheme, commit);
    }

    try {
      sh(staging, git, ['init', '-q', '--template=', `--object-format=${commit.length === 64 ? 'sha256' : 'sha1'}`], GIT_TIMEOUT_MS, LOCAL_GIT_ENV);
    } catch (e) {
      fail(`git init failed: ${gitStderr(e)}`);
    }

    try {
      remoteGit(...REMOTE_CFG, 'fetch', '--depth', '1', '--no-tags', '--no-recurse-submodules', '--', url, commit);
    } catch (e) {
      const detail = gitStderr(e);
      if (!UNADVERTISED.test(detail)) fail(`git fetch failed: ${detail}`);
      try {
        remoteGit(...REMOTE_CFG, 'fetch', '--no-tags', '--no-recurse-submodules', '--', url, 'HEAD');
      } catch (fallbackError) {
        fail(`git fetch failed: ${gitStderr(fallbackError)}`);
      }
    }

    let verified: string;
    try {
      verified = localGit('rev-parse', '--verify', '--end-of-options', `${commit}^{commit}`).trim().toLowerCase();
    } catch (e) {
      fail(`commit ${commit} not found: ${gitStderr(e)}`);
    }
    if (verified !== commit) fail(`commit ${commit} resolved to ${escaped(verified)}`);

    let tree: string;
    try {
      tree = localGit('ls-tree', commit, '--', MANIFEST_FILE).trim();
    } catch (e) {
      fail(`cannot read ${MANIFEST_FILE}: ${gitStderr(e)}`);
    }
    const match = /^(100644|100755) blob ([0-9a-f]{40}|[0-9a-f]{64})\tcedarloom-extension\.json$/.exec(tree);
    if (!match) fail(`${MANIFEST_FILE}: must be a regular file at the repository root (not missing or a symbolic link)`);
    const oid = match[2]!;

    let sizeText: string;
    try {
      sizeText = localGit('cat-file', '-s', oid).trim();
    } catch (e) {
      fail(`cannot read ${MANIFEST_FILE} size: ${gitStderr(e)}`);
    }
    const size = Number(sizeText);
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MANIFEST_BYTES) fail(`${MANIFEST_FILE}: larger than ${MAX_MANIFEST_BYTES} bytes`);

    let rawManifest: string;
    try {
      rawManifest = localGit('cat-file', 'blob', oid);
    } catch (e) {
      fail(`cannot read ${MANIFEST_FILE}: ${gitStderr(e)}`);
    }

    let parsed: unknown;
    try { parsed = JSON.parse(rawManifest); } catch (e) { fail(`${MANIFEST_FILE}: invalid JSON: ${escaped((e as Error).message)}`); }
    const errors = manifestErrors(parsed);
    if (errors.length) fail(`${MANIFEST_FILE}:\n${errors.map((err) => `  ${err}`).join('\n')}`);
    const manifest = parsed as Record<string, unknown>;
    const id = manifest['id'] as string;
    const version = manifest['version'] as string;
    if (expectedId !== undefined && id !== expectedId) {
      throw new Failure(`manifest id ${escaped(id)} does not match expected ${expectedId}`, { code: 'extension.id-mismatch', params: { expected: expectedId, actual: id } });
    }

    try {
      localGit('checkout', '-q', '--detach', commit);
    } catch (e) {
      fail(`git checkout failed: ${gitStderr(e)}`);
    }

    // A broken flow, or one that names a skill the extension lacks, installs nothing.
    orFail(() => templatesOf({ realFolder: realpathSync(staging), commit, manifest, localGit }, env));

    return { staging, commit, manifest, id, version };
  } catch (e) {
    rmSync(staging, { recursive: true, force: true });
    throw e;
  }
}
