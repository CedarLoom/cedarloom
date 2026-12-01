// Fails on a tracked .mjs under plugins/*/ outside test/ that has no .mts source beside it and is not on the unconverted list,
// and on a listed path that has its .mts or is no longer tracked. tsc never sees a .mjs whose source was deleted, so the
// drift check after the build misses one.
// Usage: node .github/scripts/typescript-sources.mjs
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// The plugin scripts that are still written in JavaScript (docs/typescript-plan.md, Conversion order).
const UNCONVERTED = [
  'plugins/cl-orchestration/hooks/dispatch-guard/dispatch-guard.mjs',
  'plugins/cl-orchestration/hooks/dispatch-guard/shell-commands.mjs',
  'plugins/cl-orchestration/skills/coordinate/approval.mjs',
  'plugins/cl-orchestration/skills/coordinate/approve.mjs',
  'plugins/cl-orchestration/skills/coordinate/backlog.mjs',
  'plugins/cl-orchestration/skills/coordinate/bot-settings.mjs',
  'plugins/cl-orchestration/skills/coordinate/catch-up.mjs',
  'plugins/cl-orchestration/skills/coordinate/cleanup.mjs',
  'plugins/cl-orchestration/skills/coordinate/commit-push.mjs',
  'plugins/cl-orchestration/skills/coordinate/delete-branch.mjs',
  'plugins/cl-orchestration/skills/coordinate/handoff.mjs',
  'plugins/cl-orchestration/skills/coordinate/merge-checks.mjs',
  'plugins/cl-orchestration/skills/coordinate/merge.mjs',
  'plugins/cl-orchestration/skills/coordinate/policy.mjs',
  'plugins/cl-orchestration/skills/coordinate/precheck.mjs',
  'plugins/cl-orchestration/skills/coordinate/reconcile.mjs',
  'plugins/cl-orchestration/skills/coordinate/red-run.mjs',
  'plugins/cl-orchestration/skills/coordinate/risk-facts.mjs',
  'plugins/cl-orchestration/skills/coordinate/security.mjs',
  'plugins/cl-orchestration/skills/coordinate/spec.mjs',
  'plugins/cl-orchestration/skills/coordinate/start-checks.mjs',
  'plugins/cl-orchestration/skills/coordinate/state.mjs',
  'plugins/cl-orchestration/skills/coordinate/thread.mjs',
  'plugins/cl-orchestration/skills/coordinate/worker-settings.mjs',
  'plugins/cl-repo/skills/debloat/token-budget.mjs',
  'plugins/cl-repo/skills/maintain/knowledge.mjs',
  'plugins/cl-repo/skills/setup/labels.mjs',
  'plugins/cl-skills/hooks/working-rules.mjs',
  'plugins/cl-workflow/generator/generate.mjs',
  'plugins/cl-workflow/hooks/ask/ask.mjs',
  'plugins/cl-workflow/hooks/ask/questions-log.mjs',
  'plugins/cl-workflow/skills/workflow/models.mjs',
];

const tracked = new Set(execFileSync('/usr/bin/git', ['ls-files', '-z', '--', 'plugins'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean));
const hasSource = (path) => tracked.has(path.replace(/\.mjs$/, '.mts'));
const scripts = [...tracked].filter((path) => /^plugins\/[^/]+\/.+\.mjs$/.test(path) && !path.split('/').includes('test'));
const errors = [
  ...scripts.filter((path) => !hasSource(path) && !UNCONVERTED.includes(path)).map((path) => `${path}: no .mts source beside it; write the source as .mts and build it (npx --no -- tsc -p .)`),
  ...UNCONVERTED.filter(hasSource).map((path) => `${path}: has its .mts source; remove it from the unconverted list`),
  ...UNCONVERTED.filter((path) => !tracked.has(path)).map((path) => `${path}: not tracked; remove it from the unconverted list`),
];
for (const e of errors) console.log(`::error::${e}`);
console.log(`${scripts.length} plugin scripts checked, ${UNCONVERTED.length} unconverted, ${errors.length} errors`);
process.exit(errors.length ? 1 : 0);
