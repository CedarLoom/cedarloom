// cedarloom answer: posts the owner's choice on a question.
import { REPO_NAME } from '@cedarloom/contracts/names';
import { dispatchedWorker } from '@cedarloom/providers/session/dispatched';
import { entryOf } from '@cedarloom/watcher/queue';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { host, labelsFor, pluginScript, resolving } from '../plugin.mts';
import { run } from '../process.mts';
import { printable } from '../values.mts';
import { wake } from '../wake.mts';

// Reads the newest CedarLoom question on an open pull request or issue again, validates the choice through the installed plugin's
// question script, posts the letter (and optional text) as the host login with no agent marker, and wakes the watcher. The choice is the
// owner's: in a worker the watcher or an orchestrator started, where no person answers, it posts nothing.
async function answer(c: Answer) {
  if (process.env['CEDARLOOM_WORKER'] || dispatchedWorker(process.env)) throw new Error(`${c.target}: not answered: this session is a worker, and the answer is the owner's`);
  const script = pluginScript('packages/shared/src/question.mts');
  // An outside tracker's issue goes by KEY-n or, on a tracker repository, by owner/repo#n, its key or path a providers.issueMap key; its
  // labels are those of the repository the map names.
  const key = c.target.includes('#') ? null : /^(.+)-(\d+)$/.exec(c.target);
  const [target = '', n = ''] = key ? [key[1], key[2]] : c.target.split('#');
  const mapped = Object.entries((await resolving()).issueMap ?? {}).find(([k]) => k.toLowerCase() === target.toLowerCase())?.[1].repo ?? (key ? undefined : target);
  if (!mapped) throw new Error(`${c.target}: ${target} is not in providers.issueMap`);
  const { needsHuman } = await labelsFor(mapped);
  const { repo, ...read } = await host<{ repo: string; kind: 'Issue' | 'PullRequest' }>('issues', 'questionRead', target, target, Number(n), needsHuman);
  if (!REPO_NAME.test(repo) && !(key && repo.toLowerCase() === target.toLowerCase())) throw new Error(`${c.target}: unexpected repository name from the host: ${printable(repo)}`);
  const payload = { ...read, letter: c.letter, ...(c.text === undefined ? {} : { text: c.text }), ...(c.question === undefined ? {} : { question: c.question }) };
  const checked = run(process.execPath, [script, 'answer'], { input: JSON.stringify(payload) });
  if (checked.status !== 0) throw new Error(`${repo}#${n}: not answered: ${printable(checked.stderr) || `exit status ${checked.status}`}`);
  const result = JSON.parse(checked.stdout) as { letter: string; label: string; body: string };
  const url = await (read.kind === 'Issue' ? host<string>('issues', 'comment', repo, repo, Number(n), result.body) : host<string>('repository', 'commentPullRequest', repo, repo, Number(n), result.body));
  console.log(printable(`${repo}#${n}: answered ${result.letter} (${result.label})${url ? ` ${url}` : ''}`));
  wake();
}

// answer <owner/repo#n|KEY-n> <letter> [<text>] [--question <id>]; unknown flags fail Usage so a typo is never posted as text.
const ANSWER_USAGE = 'answer <owner/repo#n|KEY-n> <letter> [<text>] [--question <id>]';
function answerArgs(argv: string[]): Answer {
  const s = scan(argv, { question: { value: 'plain' } }, ANSWER_USAGE, { max: 3, literal: true });
  const question = s.one('question');
  const positional = s.positionals;
  const [target, rawLetter, rawText] = positional;
  if (!target || !rawLetter) throw new Usage(ANSWER_USAGE);
  if (!entryOf(target)) throw new Usage(`not a pull request or issue as owner/repo#number or KEY-number: ${target}`);
  if (!/^[A-Da-d]$/.test(rawLetter)) throw new Usage(`not an option letter (A to D): ${rawLetter}`);
  const text = rawText?.trim();
  return { name: 'answer', target, letter: rawLetter.toUpperCase(), ...(text ? { text } : {}), ...(question === undefined ? {} : { question }) };
}

type Answer = { name: 'answer'; target: string; letter: string; text?: string; question?: string };
export default command({
  help: { order: 170, text: `  answer <owner/repo#n|KEY-n> <letter> [<text>] [--question <id>]
                                   post your option letter (and text) on an open pull request or issue after reading its newest
                                   CedarLoom question again; refuses when the letter is not an option, a newer question or answer
                                   exists, or the needs-human label is no longer on` },
  parse: answerArgs,
  run: answer,
  action: (c) => ({ command: c.name, target: c.target }),
});
