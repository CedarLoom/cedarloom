import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

// Started from a git hook or `git rebase --exec`, these name the caller's repository: a test's `git -C <fixture>` would then init, configure and commit there.
for (const v of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_PREFIX']) delete process.env[v];

// Tests leave their mkdtemp folders behind: each test process (and its children) gets its own temp folder, removed on exit.
const dir = mkdtempSync(join(tmpdir(), 'cl-plugin-test-'));
// The machine config of the developer would switch the hooks' features: each test process starts with none.
Object.assign(process.env, { TMPDIR: dir, TEMP: dir, TMP: dir, XDG_CONFIG_HOME: join(dir, 'config') });
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
// An adapter's cleanup removes containers through podman and docker: tests reach stand-ins that list none, never the machine's engines.
const engines = join(dir, 'engines');
mkdirSync(engines);
for (const engine of ['podman', 'docker']) writeFileSync(join(engines, engine), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
process.env.PATH = `${engines}${delimiter}${process.env.PATH}`;
