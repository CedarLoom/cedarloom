// Prints the summary of a results folder and writes it to <folder>/summary.md.
// Usage: node bench/summary.mts <folder>
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ARMS, type Arm, readResults, type Result, tokensOf } from './lib.mts';

const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const sd = (xs: number[]) => {
  const m = mean(xs);
  return m === null || xs.length < 2 ? null : Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};
const known = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
const fmt = (x: number | null, digits = 0) => (x === null ? '-' : x.toFixed(digits));
const secs = (ms: number | null) => (ms === null ? null : ms / 1000);
const spread = (xs: number[], digits = 0) => `${fmt(mean(xs), digits)} (${fmt(sd(xs), digits)})`;
// A total over the tasks, or null when any task's value is unread: a missing task never counts as 0.
const sum = (xs: (number | null)[]) => (xs.every((x) => x !== null) ? (xs as number[]).reduce((s, x) => s + x, 0) : null);

// The paired numbers of one arm over the tasks: a task counts as accepted when more than half of its passes are.
function armStats(runs: Result[], arm: Arm, tasks: string[]) {
  const per = tasks.map((t) => runs.filter((r) => r.task === t && r.arm === arm));
  const accepted = per.filter((rs) => rs.filter((r) => r.accepted).length * 2 > rs.length).length;
  const cost = sum(per.map((rs) => mean(known(rs.map((r) => r.total_cost_usd)))));
  return {
    accepted,
    tokens: sum(per.map((rs) => mean(known(rs.map(tokensOf))))),
    wall: sum(per.map((rs) => mean(rs.map((r) => r.wall_ms)))),
    cost,
    regressions: sum(per.map((rs) => mean(known(rs.map((r) => r.regressions))))),
    diff: sum(per.map((rs) => mean(known(rs.map((r) => r.diff_lines_outside))))),
    costPerAccepted: accepted && cost !== null ? cost / accepted : null,
  };
}

const paired = (runs: Result[], arms: Arm[]) => [...new Set(runs.map((r) => r.task))].filter((t) => arms.every((a) => runs.some((r) => r.task === t && r.arm === a))).sort();

// The cut rule: the arm without the element wins when it accepts at most one task fewer and costs 20% less in tokens or wall time; the element stays when removing it loses two or more tasks.
function cut(runs: Result[], withArm: Arm, without: Arm, element: string) {
  const tasks = paired(runs, [withArm, without]);
  if (!tasks.length) return `- ${element} (${withArm} against ${without}): no paired task.`;
  const w = armStats(runs, withArm, tasks), wo = armStats(runs, without, tasks);
  const cheaper = (w.tokens !== null && wo.tokens !== null && wo.tokens <= 0.8 * w.tokens) || (w.wall !== null && wo.wall !== null && wo.wall <= 0.8 * w.wall);
  const verdict = wo.accepted >= w.accepted - 1 && cheaper ? `cut ${element}` : w.accepted - wo.accepted >= 2 ? `keep ${element}` : 'needs more runs';
  return `- ${element} (${withArm} against ${without}, ${tasks.length} tasks): accepted ${w.accepted} against ${wo.accepted}, tokens ${fmt(w.tokens)} against ${fmt(wo.tokens)}, wall ${fmt(secs(w.wall))} s against ${fmt(secs(wo.wall))} s. Verdict: ${verdict}.`;
}

function summary(folder: string) {
  const all = readResults(join(folder, 'results.jsonl'));
  // A run whose transcript check failed or could not run proves nothing about its arm.
  const runs = all.filter((r) => r.invalid === false);
  const values = (f: (r: Result) => unknown) => [...new Set(all.map((r) => String(f(r))))].join(', ') || '-';
  const lines = [
    '# Bench summary', '',
    `Commit ${values((r) => r.bench_commit.slice(0, 7))}, model ${values((r) => `${r.model} ${r.effort}`)}, Claude Code ${values((r) => r.claude_code_version)}, date ${new Date().toISOString().slice(0, 10)}.`,
    `${all.length} runs, ${all.length - runs.length} left out as invalid or unchecked.`, '',
    '## Per task and arm', '',
    '| Task | Arm | Accepted passes | Tokens mean (SD) | Cost USD mean (SD) | Time s mean (SD) |', '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const task of [...new Set(runs.map((r) => r.task))].sort()) for (const arm of ARMS) {
    const rs = runs.filter((r) => r.task === task && r.arm === arm);
    if (rs.length) lines.push(`| ${task} | ${arm} | ${rs.filter((r) => r.accepted).length}/${rs.length} | ${spread(known(rs.map(tokensOf)))} | ${spread(known(rs.map((r) => r.total_cost_usd)), 3)} | ${spread(rs.map((r) => r.wall_ms / 1000))} |`);
  }
  const present = ARMS.filter((a) => runs.some((r) => r.arm === a));
  const tasks = paired(runs, present);
  lines.push('', `## Per arm, paired over ${tasks.length} tasks`, '', '| Arm | Accepted tasks | Regressions | Diff lines outside | Cost USD per accepted task |', '| --- | --- | --- | --- | --- |');
  for (const arm of present) {
    const s = armStats(runs, arm, tasks);
    lines.push(`| ${arm} | ${s.accepted}/${tasks.length} | ${fmt(s.regressions, 1)} | ${fmt(s.diff, 1)} | ${fmt(s.costPerAccepted, 3)} |`);
  }
  lines.push('', '## Cut rules', '', cut(runs, 'full', 'rules', 'the workflow'), cut(runs, 'rules', 'minimal', 'the rules text'));
  const mv = paired(runs, ['minimal', 'vanilla']);
  if (mv.length) {
    const m = armStats(runs, 'minimal', mv), va = armStats(runs, 'vanilla', mv);
    lines.push(`- protected hooks (minimal against vanilla, ${mv.length} tasks, never cut): accepted ${m.accepted} against ${va.accepted}, tokens ${fmt(m.tokens)} against ${fmt(va.tokens)}, wall ${fmt(secs(m.wall))} s against ${fmt(secs(va.wall))} s.`);
  }
  const text = `${lines.join('\n')}\n`;
  writeFileSync(join(folder, 'summary.md'), text);
  console.log(text);
}

try {
  const folder = process.argv[2];
  if (!folder || process.argv.length > 3) throw new Error('name one results folder: node bench/summary.mts <folder>');
  summary(folder);
} catch (e) {
  console.error(`summary: ${(e as Error).message}`);
  process.exitCode = 1;
}
