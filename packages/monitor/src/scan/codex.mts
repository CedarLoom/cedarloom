// Codex's rollouts in the usage scan: its tools, skills, subagents and tokens.
import { join, sep } from 'node:path';
import { codexSessions } from '@cedarloom/shared/state';
import { resultChars } from '../context.mts';
import { entries, files, parsed } from './files.mts';
import { type Counter, credit, creditAll, type Credited, credited, folderOf, hasTokens, NAME, name, references, type Reader, type Scan, skillTimer, type Spent, splitTurn, type Usage, type Window } from './usage.mts';

type CodexLine = { type?: unknown; timestamp?: unknown; payload?: { type?: unknown; id?: unknown; role?: unknown; content?: unknown; cwd?: unknown; source?: { subagent?: { thread_spawn?: { parent_thread_id?: unknown; agent_role?: unknown } } }; name?: unknown; call_id?: unknown; input?: unknown; arguments?: unknown; output?: unknown; model?: unknown; effort?: unknown; response_id?: unknown; usage?: Record<string, unknown> } };

// <sessions>/<year>/<month>/<day>/rollout-*.jsonl in each sessions folder (codexSessions), one per session, whose session_meta record
// names its folder; a subagent's file names its parent thread and counts for that session, marked as a subagent's. A job's folder is
// read through real folders only (files), as a worker writes it.
async function read(scan: Scan) {
  const { skip, recent, timeOf, note, counter, records, messages, calls, began, done, toolNames, measured, parts } = scan;
  const [codex, ...codexJobs] = codexSessions();
  const codexFiles = [...entries(codex, true).map((e) => join(codex, e)), ...codexJobs.flatMap((root) => files(root).map((e) => join(root, e)))];
  const codexSpawns: { session: string; role: string; row: Usage; from: number; call: string | undefined; to?: number }[] = [];
  const codexSubagents: { session: string; role: string; firstTime: number | undefined; lastTime: number; spent: Credited }[] = [];
  for (const file of codexFiles) {
    if (!file.endsWith('.jsonl') || !recent(file)) continue;
    let count: Counter | undefined;
    let sessionId = '';
    let isSubagent = false;
    let parentRole: string | undefined;
    let subFirstTime: number | undefined;
    let lastTime = 0;
    const subSpent = credited();
    const timer = skillTimer();
    let pendingTools: Usage[] = [];
    let window: Window | undefined;
    let effort = '';
    let codexFolder = 'other';
    // The skills credited in turn, the active one last: a failed load leaves it wherever it sits, so the latest load that has not failed is active.
    let skills: { call: string | undefined; row: Usage }[] = [];
    let pendingSkills: { call: string | undefined; row: Usage }[] = [];
    for await (const line of records(file) as AsyncIterable<CodexLine | null>) {
      const p = line?.payload;
      if (line?.type === 'session_meta' && !count) {
        if (skip('codex', p?.cwd)) break;
        const folder = typeof p?.cwd === 'string' && p.cwd ? folderOf(p.cwd) : 'other';
        codexFolder = folder;
        const spawn = p?.source?.subagent?.thread_spawn;
        const parent = spawn?.parent_thread_id;
        isSubagent = parent !== undefined;
        parentRole = typeof spawn?.agent_role === 'string' ? name(spawn.agent_role) : undefined;
        const metaTime = typeof line.timestamp === 'string' ? Date.parse(line.timestamp) : NaN;
        if (isSubagent && Number.isFinite(metaTime)) subFirstTime = metaTime;
        sessionId = name(parent ?? p?.id);
        const own = `codex\0${sessionId}`;
        if (typeof p?.id === 'string') (parts.get(own) ?? parts.set(own, []).get(own)!).push(p.id);
        scan.read.push([folder, sessionId]);
        note(sessionId, p?.cwd);
        count = counter('codex', folder, sessionId, isSubagent, isSubagent ? parentRole : undefined);
        window = measured?.transcript('codex', folder, sessionId, isSubagent ? (parentRole ?? 'subagent') : file.startsWith(codex + sep) ? 'session' : 'worker');
        continue;
      }
      if (line?.type === 'compacted') window?.compaction();
      // A turn's context names its reasoning effort, which changes the prompt as a model switch does.
      if (line?.type === 'turn_context' && typeof p?.effort === 'string') effort = p.effort;
      const time = timeOf(line?.timestamp);
      if (line?.type === 'token_usage_record' && !time) window?.skip();
      if (!count || !p || !time) continue;
      if (isSubagent && subFirstTime === undefined) subFirstTime = Date.parse(time);
      const day = time.slice(0, 10);
      lastTime = Math.max(lastTime, Date.parse(time));
      // The turn's context and settings and the developer's and user's messages come with a prompt after the wait for it.
      if (line?.type === 'token_usage_record' || (line?.type === 'response_item' && (p.type !== 'message' || p.role === 'assistant'))) timer.at(Date.parse(time));
      if (line?.type === 'token_usage_record') {
        const turnTools = pendingTools;
        pendingTools = [];
        const loaded = pendingSkills.at(-1);
        pendingSkills = [];
        const model = typeof p.model === 'string' && NAME.test(p.model) ? p.model : undefined;
        const id = typeof p.response_id === 'string' ? p.response_id : undefined;
        if (p.usage && model && id && messages.has(id)) window?.skip();
        if (p.usage && model && !(id && messages.has(id))) {
          if (id) messages.add(id);
          // input_tokens holds the cache reads and writes, and output_tokens the reasoning tokens.
          const readTokens = Number(p.usage['cached_input_tokens']) || 0;
          const write = Number(p.usage['cache_write_input_tokens']) || 0;
          const spent: Spent = { input_tokens: Math.max(0, (Number(p.usage['input_tokens']) || 0) - readTokens - write), output_tokens: Number(p.usage['output_tokens']) || 0, cache_creation_input_tokens: write, cache_read_input_tokens: readTokens };
          count.spend(day, model, spent);
          // Codex writes its prompt cache by itself: the uncached input is what it wrote again.
          window?.call(Date.parse(time), Number(p.usage['input_tokens']) || 0, spent.input_tokens + spent.cache_creation_input_tokens, effort ? `${model} ${effort}` : model);
          if (isSubagent) credit(subSpent, spent, model);
          const active = skills.at(-1)?.row;
          if (active) credit(active, spent, model);
          splitTurn(turnTools, spent, model);
          count.attribute(model, spent, active, turnTools.map((t) => t.name));
        }
        if (loaded !== undefined) skills.push(loaded);
        timer.use(skills.at(-1)?.row);
      } else if (line?.type === 'response_item' && (p.type === 'function_call' || p.type === 'custom_tool_call')) {
        const call = typeof p.call_id === 'string' && p.call_id ? p.call_id : undefined;
        if (call && calls.has(call)) continue;
        const tool = name(p.name);
        if (call) toolNames.set(call, tool);
        const input = String(p.input ?? p.arguments ?? '');
        const toolRow = count.call(time, tool, input);
        pendingTools.push(toolRow);
        const rows = [toolRow];
        if (tool === 'spawn_agent') {
          const role = name((parsed(p.arguments) as { agent_type?: unknown } | undefined)?.agent_type);
          const subRow = count.bump(time, 'subagent', role);
          rows.push(subRow);
          codexSpawns.push({ session: sessionId, role, row: subRow, from: Date.parse(time), call });
        }
        // Codex reads a skill with a shell command or a script: each SKILL.md path in the call's input counts for its folder.
        for (const skill of new Set([...input.matchAll(/([^\s/'"`]+)\/SKILL\.md\b/g)].map((m) => m[1]))) {
          const skillRow = count.bump(time, 'skill', name(skill));
          rows.push(skillRow);
          pendingSkills.push({ call, row: skillRow });
        }
        for (const reference of references(input)) rows.push(count.bump(time, 'reference', reference));
        if (call) {
          calls.set(call, rows);
          began(call, toolRow, time);
        }
      } else if (line?.type === 'response_item' && p.type === 'message' && p.role === 'user') {
        // A skill the user names ($<skill>) arrives as a user message that opens with its name.
        const id = typeof p.id === 'string' ? p.id : undefined;
        if (id && messages.has(id)) continue;
        if (id) messages.add(id);
        pendingTools = [];
        let loaded: Usage | undefined;
        for (const part of Array.isArray(p.content) ? (p.content as { text?: unknown }[]) : []) {
          const skill = typeof part?.text === 'string' ? /^<skill>\s*<name>([^<]+)<\/name>/.exec(part.text)?.[1] : undefined;
          if (skill) loaded = count.bump(time, 'skill', name(skill));
        }
        skills = loaded ? [{ call: undefined, row: loaded }] : [];
        timer.prompt(Date.parse(time));
        timer.use(loaded);
        pendingSkills = [];
      } else if (line?.type === 'response_item' && (p.type === 'custom_tool_call_output' || p.type === 'function_call_output')) {
        // The exec tool, which runs every other tool from a script, reports one that threw as "Script failed"; a script that
        // outlasts its call reports it in the output of the wait call that collects it.
        const tool = typeof p.call_id === 'string' ? toolNames.get(p.call_id) : undefined;
        if (tool !== undefined) measured?.result('codex', codexFolder, sessionId, tool, resultChars(p.output), p.call_id as string);
        done(p.call_id, time);
        const spawned = codexSpawns.find((s) => s.call !== undefined && s.call === p.call_id);
        if (spawned) spawned.to ??= Date.parse(time);
        const first: unknown = Array.isArray(p.output) ? p.output[0] : undefined;
        const text = (first as { text?: unknown } | undefined)?.text;
        if (typeof text !== 'string' || !text.startsWith('Script failed')) continue;
        if (typeof p.call_id === 'string') {
          pendingSkills = pendingSkills.filter((s) => s.call !== p.call_id);
          skills = skills.filter((s) => s.call !== p.call_id);
          timer.use(skills.at(-1)?.row);
        }
        for (const row of calls.get(p.call_id) ?? []) row.errors++;
        if (calls.has(p.call_id)) calls.set(p.call_id, []);
      }
    }
    timer.use(undefined);
    if (isSubagent && parentRole && hasTokens(subSpent)) codexSubagents.push({ session: sessionId, role: parentRole, firstTime: subFirstTime, lastTime, spent: subSpent });
  }
  const matchedCodex = new Set<(typeof codexSpawns)[number]>();
  for (const sub of codexSubagents.toSorted((a, b) => (a.firstTime ?? Infinity) - (b.firstTime ?? Infinity))) {
    if (sub.firstTime === undefined) continue;
    const eligible = codexSpawns.filter((s) => !matchedCodex.has(s) && s.session === sub.session && s.role === sub.role && s.from <= sub.firstTime!);
    if (!eligible.length) continue;
    const latestFrom = Math.max(...eligible.map((s) => s.from));
    const chosen = eligible.find((s) => s.from === latestFrom)!;
    creditAll(chosen.row, sub.spent);
    chosen.to = Math.max(chosen.to ?? 0, sub.lastTime);
    matchedCodex.add(chosen);
  }
  // spawn_agent returns at once, so a matched subagent's time runs to its rollout's last record.
  for (const { row, from, to } of codexSpawns) if (to !== undefined) row.wall_ms += Math.max(0, to - from);
}

export const codex: Reader = { agent: 'codex', read };
