// Claude Code's transcripts in the usage scan: its tools, skills, subagents and tokens, and the CI watches of a session.
import { readdirSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { claudeProjects, stateFolder } from '@cedarloom/shared/state';
import { accountHash } from '../account.mts';
import { resultChars } from '../context.mts';
import { entries, files, lines, parsed, readObject } from './files.mts';
import { type Counter, credit, creditAll, type Credited, credited, folderOf, hasTokens, NAME, name, references, type Reader, type Scan, skillTimer, type Spent, splitTurn, type Usage } from './usage.mts';

// A command that watches CI: the workflow's wait-checks.mts, gh run watch and gh pr checks --watch, after variable assignments or
// timeout <duration>.
const CI_WATCH = /^(?:\w+=\S*\s+|timeout\s+\S+\s+)*(?:node\s.*\bwait-checks\.m[jt]s\b|gh\s+run\s+watch\b|gh\s+pr\s+checks\b.*\s--watch\b)/;
// Whether a shell call watches CI in the foreground: one of its commands, split at ; && || | & and newlines outside quotes, watches
// CI, and no lone & after its pipeline sends it to the background. Quoted text, such as an echo's, runs nothing.
function watchesCi(command: string): boolean {
  const parts = command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/[;&|\n]/g, ' ')).split(/(&&|\|\||[;|\n]|(?<![<>])&(?!>))/);
  const background = (i: number): boolean => (parts[i + 1] === '|' ? background(i + 2) : parts[i + 1] === '&');
  return parts.some((p, i) => i % 2 === 0 && CI_WATCH.test(p.trim().replace(/^[({!]\s*/, '')) && !background(i));
}

type Block = { type?: unknown; id?: unknown; name?: unknown; input?: Record<string, unknown>; text?: unknown; tool_use_id?: unknown; is_error?: unknown };
type Line = { type?: unknown; timestamp?: unknown; cwd?: unknown; accountUuid?: unknown; isMeta?: unknown; isCompactSummary?: unknown; sourceToolUseID?: unknown; agentId?: unknown; toolUseResult?: unknown; message?: { id?: unknown; model?: unknown; content?: unknown; usage?: Record<string, unknown> } };

// <projects>/<project folder>/<session>.jsonl in each projects folder (claudeProjects); a session's subagent transcripts lie under
// <session>/subagents/ and count for that session, marked as a subagent's.
async function read(scan: Scan) {
  const { wanted, skip, recent, timeOf, note, counter, records, messages, calls, began, done, toolNames, measured, temp, worktree } = scan;
  // Claude Code's foreground calls that watch CI in a session's own transcript, by call id: the row they count for, their call and result times.
  const watches = new Map<string, { row: Usage; from: number; to?: number }>();
  const accounts = new Map<string, string>();
  const away = new Set<string>();
  const passed = new Set<string>(); // the sessions whose first working folder passed the check below
  type Spawn = { file: string; session: string; row: Usage; from: number; to?: number };
  const claudeSpawns = new Map<string, Spawn>();
  const claudeAgentRow = new Map<string, Spawn>();
  const claudeMetaTools = new Set<string>();
  const claudeSubagents: { session: string; file: string; agentId: string | undefined; meta: { toolUseId?: unknown; agentType?: unknown } | undefined; firstTime: number | undefined; lastTime: number; spent: Credited; count: Counter }[] = [];
  // The first working folder a transcript names, without counting its lines.
  const firstCwd = async (file: string) => {
    for await (const text of lines(file)) {
      const cwd = (parsed(text) as Line | undefined)?.cwd;
      if (typeof cwd === 'string') return cwd;
    }
    return undefined;
  };
  // Every Claude Code project folder starts with -, the name of the root folder.
  const tempPrefix = temp === undefined || folderOf(temp) === '-' ? '-' : `${folderOf(temp)}-`;
  // Every session counts, its working folder unchecked: no --worktree, and no other --agent.
  const any = worktree === undefined && wanted('claude');
  // A job's folder the worker made unreadable, or a link or file in it, is skipped: one job never stops the scan of the others.
  const [config, ...jobs] = claudeProjects();
  const listed = (root: string) => { try { return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { return []; } };
  const folders = [...entries(config, false).map((f) => [config, f] as const), ...jobs.flatMap((root) => listed(root).map((f) => [root, f] as const))];
  for (const [claude, folder] of folders) {
    // A session below --temp has a folder named as the temporary folder or a longer name starting with it.
    const tempFolder = temp !== undefined && (folder === folderOf(temp) || folder.startsWith(tempPrefix));
    if (!tempFolder && (!wanted('claude') || (worktree !== undefined && folder !== folderOf(worktree)))) continue;
    for (const entry of files(join(claude, folder)).sort()) {
      const file = join(claude, folder, entry);
      if (!entry.endsWith('.jsonl') || !recent(file)) continue;
      const stem = entry.split(sep)[0]!.replace(/\.jsonl$/, '');
      const session = name(stem);
      const subagent = entry.includes(sep);
      if (away.has(session)) continue;
      // --worktree or --temp: the folder name stands for other paths too (job_a for job-a, tmp-r-x beside tmp-r), so the session's
      // first working folder decides. Its subagents' transcripts, read after it in name order, follow it; when the session's own
      // transcript is older than --since, its first working folder is read here, and a subagent's own decides when it names none.
      if (subagent && !any && !passed.has(session)) {
        const cwd = await firstCwd(join(claude, folder, `${stem}.jsonl`));
        if (cwd !== undefined) {
          if (skip('claude', cwd)) {
            away.add(session);
            continue;
          }
          note(session, cwd);
          passed.add(session);
        }
      }
      // A subagent's sibling meta file, written at its start, names its type.
      const meta = subagent ? readObject(`${file.slice(0, -'.jsonl'.length)}.meta.json`) : undefined;
      const count = counter('claude', folder, session, subagent, typeof meta?.agentType === 'string' ? name(meta.agentType) : undefined);
      // A subagent's role is its type; a session of a job's folder, in the state folder, is a worker's.
      const window = measured?.transcript('claude', folder, session, subagent ? (typeof meta?.agentType === 'string' ? name(meta.agentType) : 'subagent') : claude.startsWith(stateFolder() + sep) ? 'worker' : 'session');
      let command: string | undefined;
      const skill = skillTimer();
      let unmatchedSkill: Usage | undefined;
      const pendingSkills = new Map<string, Usage>();
      let lastTurn: string | undefined;
      let anonTurn = 0;
      const turns = new Map<string, { used?: { spent: Spent; model: string; account: string | null; skill: Usage | undefined }; tools: (Usage | null)[] }>();
      const preCutoffCalls = new Set<string>();
      const subSpent = credited();
      let subAgentId = subagent ? /^agent-(.+)\.jsonl$/.exec(basename(entry))?.[1] : undefined;
      let subFirstTime: number | undefined;
      let lastTime = 0;
      // The signed-in account its session-owner records name, as a hash, for the tokens after them; a subagent's transcript, which
      // names none, takes its session's, read first in name order.
      let account = accounts.get(session) ?? null;
      let checked = any || passed.has(session);
      for await (const line of records(file) as AsyncIterable<Line | null>) {
        if (!checked && typeof line?.cwd === 'string') {
          checked = true;
          if (skip('claude', line.cwd)) {
            away.add(session);
            break;
          }
          passed.add(session);
        }
        note(session, line?.cwd);
        if (typeof line?.accountUuid === 'string') accounts.set(session, (account = accountHash(line.accountUuid)));
        if (subagent && typeof line?.agentId === 'string' && !subAgentId) subAgentId = line.agentId;
        const time = timeOf(line?.timestamp);
        if (!line) continue;
        if (line.isCompactSummary === true) window?.compaction();
        const message = line.message;
        const content = message?.content;
        const blocks = (Array.isArray(content) ? content : []).filter((b): b is Block => typeof b === 'object' && b !== null);
        // Count pre-cutoff tool calls of a multi-line turn so a cutoff mid-turn preserves each remaining call's share.
        if (!time) {
          const rawId = line.type === 'assistant' && typeof message?.id === 'string' ? message.id : undefined;
          if (line.type === 'assistant' && message?.usage) window?.skip();
          if (rawId) {
            const turn = turns.get(rawId) ?? turns.set(rawId, { tools: [] }).get(rawId)!;
            for (const block of blocks) {
              const call = typeof block.id === 'string' ? block.id : undefined;
              if (block.type !== 'tool_use' || (call && (calls.has(call) || preCutoffCalls.has(call)))) continue;
              if (call) preCutoffCalls.add(call);
              turn.tools.push(null);
            }
          }
          continue;
        }
        const day = time.slice(0, 10);
        lastTime = Math.max(lastTime, Date.parse(time));
        // Records of other types, such as a queued prompt or an attachment, come with a prompt after the wait for it.
        if (line.type === 'assistant' || line.isCompactSummary === true || blocks.some((b) => b.type === 'tool_result')) skill.at(Date.parse(time));
        if (subagent && subFirstTime === undefined) subFirstTime = Date.parse(time);
        if (line.type === 'assistant') {
          const rawId = typeof message?.id === 'string' ? message.id : undefined;
          const turnId = rawId ?? `#${++anonTurn}`;
          if (lastTurn !== undefined && turnId !== lastTurn && unmatchedSkill !== undefined) {
            skill.use(unmatchedSkill);
            unmatchedSkill = undefined;
          }
          lastTurn = turnId;
          const turn = turns.get(turnId) ?? turns.set(turnId, { tools: [] }).get(turnId)!;
          // Each content block of one message is its own line with the message's usage repeated: count the usage once.
          // A model that is no name, such as <synthetic> for an interrupted turn, used no tokens.
          const model = typeof message?.model === 'string' && NAME.test(message.model) ? message.model : undefined;
          if (message?.usage && model && rawId && messages.has(rawId) && !turns.get(rawId)?.used) window?.skip();
          if (message?.usage && model && !(rawId && messages.has(rawId))) {
            if (rawId) messages.add(rawId);
            const used = message.usage;
            const spent: Spent = { input_tokens: Number(used['input_tokens']) || 0, output_tokens: Number(used['output_tokens']) || 0, cache_creation_input_tokens: Number(used['cache_creation_input_tokens']) || 0, cache_read_input_tokens: Number(used['cache_read_input_tokens']) || 0 };
            count.spend(day, model, spent, account);
            const creation = used['cache_creation'] as { ephemeral_1h_input_tokens?: unknown } | undefined;
            window?.call(Date.parse(time), spent.input_tokens + spent.cache_creation_input_tokens + spent.cache_read_input_tokens, spent.cache_creation_input_tokens, model, Number(creation?.ephemeral_1h_input_tokens) > 0);
            turn.used = { spent, model, account, skill: skill.row };
            if (subagent) credit(subSpent, spent, model);
            if (skill.row) credit(skill.row, spent, model);
          }
          for (const block of blocks) {
            const call = typeof block.id === 'string' ? block.id : undefined;
            if (block.type !== 'tool_use' || (call && calls.has(call))) continue;
            const tool = name(block.name);
            if (call) toolNames.set(call, tool);
            const input = block.input ?? {};
            const toolRow = count.call(time, tool, JSON.stringify(input));
            turn.tools.push(toolRow);
            const rows = [toolRow];
            if (tool === 'Agent' || tool === 'Task') {
              const subRow = count.bump(time, 'subagent', name(input['subagent_type'] ?? 'general-purpose'));
              rows.push(subRow);
              if (call) claudeSpawns.set(call, { file, session, row: subRow, from: Date.parse(time) });
            }
            if (tool === 'Skill') {
              const skillRow = count.bump(time, 'skill', name(input['skill']));
              rows.push(skillRow);
              if (call) pendingSkills.set(call, skillRow);
              else unmatchedSkill = skillRow;
            }
            const path = input['file_path'];
            if (tool === 'Read' && typeof path === 'string' && basename(path) === 'SKILL.md') {
              const skillRow = count.bump(time, 'skill', name(basename(dirname(path))));
              rows.push(skillRow);
              if (call) pendingSkills.set(call, skillRow);
              else unmatchedSkill = skillRow;
            }
            const command = input['command'];
            if (['Read', 'Bash', 'Grep'].includes(tool)) for (const reference of references(JSON.stringify(input))) rows.push(count.bump(time, 'reference', reference));
            if (call) {
              calls.set(call, rows);
              began(call, toolRow, time);
            }
            if (call && !subagent && tool === 'Bash' && input['run_in_background'] !== true && typeof command === 'string' && watchesCi(command) && Number.isFinite(Date.parse(String(line.timestamp)))) watches.set(call, { row: toolRow, from: Date.parse(String(line.timestamp)) });
          }
        } else if (line.type === 'user') {
          if (unmatchedSkill !== undefined) {
            skill.use(unmatchedSkill);
            unmatchedSkill = undefined;
          }
          lastTurn = undefined;
          const resultAgent = line.toolUseResult && typeof line.toolUseResult === 'object' ? (line.toolUseResult as { agentId?: unknown }).agentId : undefined;
          const matchedSpawns: Spawn[] = [];
          for (const block of blocks) {
            if (typeof block.tool_use_id === 'string' && block.type === 'tool_result') {
              const tool = toolNames.get(block.tool_use_id);
              if (tool !== undefined) measured?.result('claude', folder, session, tool, resultChars((block as { content?: unknown }).content), block.tool_use_id);
              const watch = watches.get(block.tool_use_id);
              if (watch && Number.isFinite(Date.parse(String(line.timestamp)))) watch.to ??= Date.parse(String(line.timestamp));
              done(block.tool_use_id, time);
              const spawn = claudeSpawns.get(block.tool_use_id);
              if (spawn) {
                spawn.to ??= Date.parse(time);
                matchedSpawns.push(spawn);
              }
              const pending = pendingSkills.get(block.tool_use_id);
              if (pending) {
                pendingSkills.delete(block.tool_use_id);
                if (block.is_error !== true) skill.use(pending);
              }
            }
          }
          if (typeof resultAgent === 'string') {
            const bySource = typeof line.sourceToolUseID === 'string' ? claudeSpawns.get(line.sourceToolUseID) : undefined;
            const target = bySource ?? (matchedSpawns.length === 1 ? matchedSpawns[0] : undefined);
            if (target) claudeAgentRow.set(`${session}\0${resultAgent}`, target);
          }
          for (const block of blocks) if (block.type === 'tool_result' && block.is_error === true) {
            for (const row of calls.get(block.tool_use_id) ?? []) row.errors++;
            if (calls.has(block.tool_use_id)) calls.set(block.tool_use_id, []);
          }
          if (line.isMeta !== true && line.isCompactSummary !== true && !blocks.some((b) => b.type === 'tool_result')) skill.prompt(Date.parse(time));
          for (const t of typeof content === 'string' ? [content] : blocks.map((b) => b.text)) {
            if (typeof t !== 'string') continue;
            const slash = /<command-name>\/?([^<]+)<\/command-name>/.exec(t);
            if (slash) command = slash[1];
            // A slash command is a skill when its skill text follows; a built-in command such as /clear has none.
            else if (command && line.isMeta === true && line.sourceToolUseID === undefined && t.startsWith('Base directory for this skill')) {
              skill.use(count.bump(time, 'skill', name(command)));
              command = undefined;
            }
          }
        }
      }
      skill.use(undefined);
      if (!away.has(session)) {
        for (const { used, tools } of turns.values()) {
          if (!used) continue;
          splitTurn(tools, used.spent, used.model);
          count.attribute(used.model, used.spent, used.skill, tools.map((t) => t && t.name), used.account);
        }
        if (subagent) {
          if (typeof meta?.toolUseId === 'string') claudeMetaTools.add(meta.toolUseId);
          if (hasTokens(subSpent)) claudeSubagents.push({ session, file, agentId: subAgentId, meta, firstTime: subFirstTime, lastTime, spent: subSpent, count });
        }
        scan.read.push([folder, session]);
      }
    }
  }
  const matchedClaude = new Set(claudeAgentRow.values());
  for (const id of claudeMetaTools) {
    const spawn = claudeSpawns.get(id);
    if (spawn) matchedClaude.add(spawn);
  }
  // A subagent's tokens go to the row of its spawn, its time up to its last record: a background spawn's result comes at its start.
  const matched = (spawn: Spawn, sub: (typeof claudeSubagents)[number]) => {
    creditAll(spawn.row, sub.spent);
    spawn.to = Math.max(spawn.to ?? 0, sub.lastTime);
    sub.count.subagentIs(spawn.row.name);
    matchedClaude.add(spawn);
  };
  const unresolvedClaude: typeof claudeSubagents = [];
  for (const sub of claudeSubagents) {
    const byAgent = sub.agentId ? claudeAgentRow.get(`${sub.session}\0${sub.agentId}`) : undefined;
    if (byAgent) {
      matched(byAgent, sub);
      continue;
    }
    const byTool = typeof sub.meta?.toolUseId === 'string' ? claudeSpawns.get(sub.meta.toolUseId) : undefined;
    if (byTool) {
      matched(byTool, sub);
      continue;
    }
    unresolvedClaude.push(sub);
  }
  for (const sub of unresolvedClaude.toSorted((a, b) => (a.firstTime ?? Infinity) - (b.firstTime ?? Infinity))) {
    if (sub.firstTime === undefined) continue;
    const role = typeof sub.meta?.agentType === 'string' ? name(sub.meta.agentType) : undefined;
    const enclosing = [...claudeSpawns.values()].filter((s) => !matchedClaude.has(s) && s.session === sub.session && s.file !== sub.file && s.to !== undefined && (role === undefined || s.row.name === role) && s.from <= sub.firstTime! && sub.firstTime! <= s.to);
    if (enclosing.length === 1) matched(enclosing[0]!, sub);
  }
  for (const { row, from, to } of claudeSpawns.values()) if (to !== undefined) row.wall_ms += Math.max(0, to - from);

  // A watch without its result still waits: it counts up to now.
  const now = Date.now();
  for (const { row, from, to } of watches.values()) (row.ci_waits ??= []).push([new Date(from).toISOString(), new Date(Math.max(from, to ?? now)).toISOString()]);
}

export const claude: Reader = { agent: 'claude', read };
