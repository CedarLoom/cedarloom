// The next round of setup's questions, as the render-only payload of the shape skill (docs/decisions/0016-guided-setup.md): from
// the detection (detect.mts's report) and the answers so far, by assets/areas.json. Round 1 asks which areas to set up and which
// installed agents the project uses; each later round asks what the answers before it opened. A round's decisions are what it
// settles without asking: a single allowed scope or option, and the notes the answers open. With every question answered, the
// payload holds every decision and no question: setup goes on to its plan.
// Usage: node questions.mts <detection file> <answers file> <payload file>
// The answers file: { "<question id>": "<answer>" }, {} before round 1, a list answer (areas, agents) comma-separated, as the reply
// gave it; an answer to a settled decision must repeat it. Writes the payload file, and prints each question's number in the
// rendered round and its id, one per line, or "no question left".
// Exit 0, 2 usage error or an answer the round does not take.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configSchema } from '@cedarloom/config/config';
import { AGENTS, HOSTS } from '@cedarloom/hosts/registry';
import { help } from '@cedarloom/shared/help';
import { userFolder } from '@cedarloom/shared/state';

type Option = string | { text: string; agents?: string[] };
type When = Record<string, string[]>;
// A list of recommendations takes the first option the selected agents keep.
type Pick = string | string[];
// also: other areas that open the question; with none of its own area chosen and its needs fact empty, it offers only also's recommendation.
type Ask = { id: string; area: string; also?: { areas: string[]; recommended: Pick; reason: string; needs?: string }; question: string; context: string; options?: Record<string, Option>; recommended: Pick; reason: string; when?: When; unless?: string; from?: string; present?: { fact: string; option: Pick; reason: string } };
type Note = { id: string; area: string; title: string; decision: string; reason: string; when?: When; missing?: string };
type Area = { title: string; text: string; keys?: string[]; scopes?: string[]; scope?: string; missing?: string; recommend?: boolean };
type Data = { areas: Record<string, Area>; questions: Ask[]; notes: Note[] };
type Answers = Record<string, string>;
type Question = { topic: string; question: string; context: string; options?: Record<string, string>; recommended: string; reason: string; confidence: 'high' | 'medium' };
type Decision = { id: string; topic: string; title: string; decision: string; reason: string; confidence: 'high' };

const LISTS = new Set(['areas', 'agents']);
const SCOPES: Record<string, string> = {
  user: 'every repository on this machine',
  project: 'committed in the repository, shared with the team',
  local: 'this repository, only you, never committed',
};

class Usage extends Error {}

const fact = (facts: unknown, path: string) => path.split('/').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), facts);
// Empty: what detection reports for something missing.
const empty = (v: unknown) => v === undefined || v === null || v === false || v === 'none' || (Array.isArray(v) && v.length === 0);
const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter((s) => s && s !== 'none');
const text = (o: Option) => (typeof o === 'string' ? o : o.text);

// The scopes an area may write: those x-scopes allows for every key it names, or the ones it lists.
function scopesOf(area: Area, schema: { properties: Record<string, { 'x-scopes': string[] }> }) {
  if (area.scopes) return area.scopes;
  if (!area.keys) return [];
  return ['user', 'project', 'local'].filter((s) => area.keys!.every((k) => schema.properties[k]?.['x-scopes'].includes(s)));
}

function round(data: Data, facts: Record<string, unknown>, given: Answers) {
  const schema = configSchema() as never;
  const installed = AGENTS.map((a) => HOSTS[a].program).filter((a) => fact(facts, `agents/${a}`) === true);
  const answers: Answers = { ...given };
  const decisions: (Decision & { level: number })[] = [];
  const asks: (Question & { id: string; level: number; keys?: string[] })[] = [];
  // The ids a round settles without asking, with their value: an answer to one must repeat it.
  const settled: Answers = {};
  const decide = (level: number, id: string, topic: string, title: string, decision: string, reason: string) => decisions.push({ level, id, topic, title, decision, reason, confidence: 'high' });

  // Round 1.
  const recommended = Object.entries(data.areas).filter(([, a]) => a.recommend || (a.missing && empty(fact(facts, a.missing)))).map(([k]) => k);
  asks.push({ level: 1, id: 'areas', topic: 'Setup', question: 'Which areas do you set up?', context: Object.entries(data.areas).map(([k, a]) => `${k} (${a.text})`).join('; ') + '.', keys: Object.keys(data.areas), recommended: recommended.join(', '), reason: 'Detection finds these missing; cedarloom setup adds only what lacks.', confidence: 'medium' });
  if (installed.length > 1) asks.push({ level: 1, id: 'agents', topic: 'Setup', question: 'Which installed agents does this project use?', context: `Installed: ${installed.join(', ')}.`, keys: installed, recommended: installed.join(', '), reason: 'Each installed one.', confidence: 'medium' });
  else {
    answers['agents'] = settled['agents'] = installed.join(',');
    decide(1, 'agents', 'Setup', 'Agents', installed.length ? `${installed[0]}, the one installed.` : 'None: install an agent CLI, then run setup again.', 'Setup takes the agents detection finds.');
  }
  const matches = (id: string, values: string[]) => {
    const answer = answers[id];
    if (answer === undefined) return false;
    if (values.includes('*')) return list(answer).length > 0;
    return LISTS.has(id) ? list(answer).some((a) => values.includes(a)) : values.includes(answer);
  };
  const chosen = (area: string) => matches('areas', [area]);
  const level: Record<string, number> = { areas: 1, agents: 1 };
  const levelOf = (when: When = {}) => Math.max(1, ...Object.keys(when).map((k) => level[k] ?? 2)) + 1;
  const opens = (areas: string[], when: When = {}) => areas.some(chosen) && Object.entries(when).every(([id, values]) => matches(id, values));

  for (const [key, area] of Object.entries(data.areas)) {
    const scopes = scopesOf(area, schema);
    if (!chosen(key) || scopes.length === 0) continue;
    if (scopes.length === 1) settled[`${key}.scope`] = scopes[0]!;
    if (scopes.length === 1) decide(2, `${key}.scope`, area.title, 'Scope', `${scopes[0]}: ${SCOPES[scopes[0]!]}`, 'The only scope its settings take.');
    else asks.push({ level: 2, id: `${key}.scope`, topic: area.title, question: `Where does ${area.title.toLowerCase()} apply?`, context: `Its settings: ${(area.keys ?? []).join(', ')}.`, options: Object.fromEntries(scopes.map((s) => [s, SCOPES[s]!])), recommended: area.scope && scopes.includes(area.scope) ? area.scope : scopes[0]!, reason: 'Where teams most often keep it.', confidence: 'medium' });
  }
  for (const q of data.questions) {
    level[q.id] = levelOf(q.when);
    if (!opens([q.area, ...(q.also?.areas ?? [])], q.when) || (q.unless && !empty(fact(facts, q.unless)))) continue;
    const selected = list(answers['agents']);
    const alone = q.also && !chosen(q.area);
    const bare = alone && q.also!.needs !== undefined && empty(fact(facts, q.also!.needs));
    const options = q.options && Object.fromEntries(Object.entries(q.options).filter(([k, o]) => (!bare || [q.also!.recommended].flat().includes(k)) && (typeof o === 'string' || !o.agents || o.agents.some((a) => selected.includes(a)))).map(([k, o]) => [k, text(o)]));
    const topic = data.areas[q.area]!.title;
    if (options && Object.keys(options).length < 2) {
      const only = Object.keys(options)[0]!;
      answers[q.id] = settled[q.id] = only;
      decide(level[q.id]!, q.id, topic, q.question, options[only]!, bare ? q.also!.reason : 'The only answer the selected agents take.');
      continue;
    }
    const current = q.from ? fact(facts, q.from) : undefined;
    const fromValue = Array.isArray(current) ? current.join(', ') : typeof current === 'string' ? current : undefined;
    const first = (pick: Pick) => [pick].flat().find((o) => !options || o in options);
    const presentPick = q.present && !empty(fact(facts, q.present.fact)) ? first(q.present.option) : undefined;
    const [recommended, reason, confidence] = fromValue && !empty(current) && (!options || fromValue in options) ? [fromValue, 'Your current setting.', 'high' as const]
      : presentPick ? [presentPick, q.present!.reason, 'high' as const]
      : alone ? [first(q.also!.recommended), q.also!.reason, 'medium' as const]
      : [first(q.recommended), q.reason, 'medium' as const];
    if (recommended === undefined) throw new Error(`areas.json: ${q.id} recommends no option the agents keep`);
    asks.push({ level: level[q.id]!, id: q.id, topic, question: q.question, context: q.context, ...(options ? { options } : {}), reason, confidence,
      recommended: recommended.replace('{config}', userFolder()).replace('{repo}', String(facts['repo'] ?? 'repository').toLowerCase().replaceAll('/', '-')) });
  }
  for (const n of data.notes) if (opens([n.area], n.when) && (!n.missing || empty(fact(facts, n.missing)))) decide(levelOf(n.when), n.id, data.areas[n.area]!.title, n.title, n.decision, n.reason);

  // Each answer must answer a question asked; an option question takes one of its keys, a list question its own items.
  for (const [id, answer] of Object.entries(given)) {
    if (id in settled) {
      if (list(answer).join(',') !== list(settled[id]).join(',')) throw new Usage(`${id}: settled as ${settled[id]}`);
      continue;
    }
    const ask = asks.find((q) => q.id === id);
    if (!ask) throw new Usage(`${id}: no such question is open`);
    const bad = ask.options ? (answer in ask.options ? [] : [answer]) : ask.keys ? list(answer).filter((a) => !ask.keys!.includes(a)) : [];
    if (bad.length) throw new Usage(`${id}: ${bad.join(', ')} is no answer; answers: ${(ask.options ? Object.keys(ask.options) : ask.keys!).join(', ')}`);
  }
  const open = asks.filter((q) => !(q.id in given));
  const now = open.length ? Math.min(...open.map((q) => q.level)) : 0;
  const asked = open.filter((q) => q.level === now);
  return {
    ids: asked.map((q) => q.id),
    summary: now ? `Setup round ${now}: answer each question; ok takes every recommendation.` : 'Every question is answered: next, the plan.',
    decisions: decisions.filter((d) => !now || d.level === now).map(({ id, topic, title, decision, reason, confidence }) => ({ id, topic, title, decision, reason, confidence })),
    questions: asked.map(({ topic, question, context, options, recommended, reason, confidence }) => ({ topic, question, context, ...(options ? { options } : {}), recommended, reason, confidence })),
  };
}

const [detection, answersFile, payloadFile] = process.argv.slice(2);
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)) && !help(import.meta.url, process.argv.slice(2))) {
  try {
    if (!payloadFile || process.argv.length > 5) throw new Usage('usage: node questions.mts <detection file> <answers file> <payload file>');
    const data = JSON.parse(readFileSync(new URL('../assets/areas.json', import.meta.url), 'utf8')) as Data;
    const read = (file: string) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Usage(`${file}: ${(e as Error).message}`); } };
    const { ids, ...payload } = round(data, read(detection!), read(answersFile!));
    writeFileSync(payloadFile, `${JSON.stringify(payload, null, 2)}\n`);
    process.stdout.write(ids.length ? ids.map((id, i) => `${i + 1} ${id}\n`).join('') : 'no question left\n');
  } catch (e) {
    if (!(e instanceof Usage)) throw e;
    console.error(e.message);
    process.exitCode = 2;
  }
}
