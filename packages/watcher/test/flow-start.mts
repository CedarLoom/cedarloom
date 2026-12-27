import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitProgram } from '@cedarloom/shared/git';

// Gives the repository at path, which has a commit, the origin git@github.com:<repo>.git, repo being owner/name, which a fake ssh in root
// serves from a bare copy of it there (root/<repo>.git), so a flow run's start fetches and a hand-off pushes as on GitHub. Gives the
// environment that has git use the fake ssh.
export function sshOrigin(root: string, path: string, repo: string) {
  const git = gitProgram();
  if (!git) throw new Error('git is not on PATH');
  const ssh = join(root, 'ssh');
  writeFileSync(ssh, `#!/bin/sh\no="${root}/$(printf '%s' "$*" | sed -n "s|.*[ '/]\\([A-Za-z0-9_-]*/[A-Za-z0-9_-]*\\)\\.git.*|\\1|p").git"\ncase "$*" in *receive-pack*) exec '${git}' receive-pack "$o" ;; *) exec '${git}' upload-pack "$o" ;; esac\n`, { mode: 0o755 });
  execFileSync(git, ['clone', '-q', '--bare', path, join(root, `${repo}.git`)]);
  execFileSync(git, ['-C', path, 'remote', 'add', 'origin', `git@github.com:${repo}.git`]);
  return { GIT_SSH_COMMAND: ssh, GIT_SSH_VARIANT: 'simple' };
}

// Writes the user flow template build-first, whose build step comes first, into the config folder of the watcher's config home; a config
// picks it with flow.select [{ when: {}, template: 'build-first' }].
export function buildFirst(configHome: string) {
  mkdirSync(join(configHome, 'cedarloom', 'flows'), { recursive: true });
  writeFileSync(join(configHome, 'cedarloom', 'flows', 'build-first.flow.json'), JSON.stringify({ schemaVersion: 1, id: 'build-first', name: 'build-first', description: 'A build first.', entry: 'build', steps: [
    { id: 'build', kind: 'skill', skill: 'workflow', writeAccess: 'workspace', role: 'build', text: 'Build it.', transitions: { ok: 'built', fail: 'built' } },
    { id: 'built', kind: 'end', writeAccess: 'read-only', outcome: 'escalated' },
  ] }));
}

// A child process's script: a watcher cycle that starts a flow run per picked ready issue, then rounds times the runs advanced and a cycle,
// the first of which starts each run's build step.
export const cycles = (rounds = 1) => `
    const { cycle } = await import(${JSON.stringify(fileURLToPath(new URL('../src/poll/cycle.mts', import.meta.url)))});
    const { listRuns } = await import(${JSON.stringify(fileURLToPath(new URL('../../flow/src/journal.mts', import.meta.url)))});
    const { advanceFlowRun } = await import(${JSON.stringify(fileURLToPath(new URL('../src/flow-runner.mts', import.meta.url)))});
    const memory = { scoped: new Map(), seen: new Map(), green: new Map(), labelled: new Set(), alerted: new Map(), issuesRead: new Map(), discovered: new Map(), unanswered: new Map(), sessionSeen: new Map(), readyLabelled: new Set(), labelers: new Map(), retried: new Map(), red: new Map(), empty: new Set(), reviewsAsked: new Map(), prFiles: new Map(), readyWaits: new Map(), refused: new Map(), machine: { incident: null } };
    await cycle(memory);
    for (let i = 0; i < ${rounds}; i++) {
      for (const r of listRuns().runs) await advanceFlowRun(r.runId);
      await cycle(memory);
    }
  `;
