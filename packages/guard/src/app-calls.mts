// Whether a command leads around what the app holds back from a session: an app that a session starts only reads, as it finds the
// session's marks in its environment (@cedarloom/hosts/agents), and the owner's own app answers whoever holds its one-time link.
import { program, RUNNERS, shown } from '@cedarloom/config/guard-names';
import { SESSION_MARKS } from '@cedarloom/hosts/agents';
import { SHELLS } from './commands.mts';
import { reads } from './reads.mts';
import { filled } from './unwrap.mts';

const NAMES_APP = /(?:^|[^\w-])(?:cedarloom-app(?!\.(?:html|png|md)\b)|@cedarloom\/app)(?![\w-])/;
const MARK = `(?:${SESSION_MARKS.join('|')})\\b`;
// A mark emptied, unset, read anew or no longer exported; one given a value stays a mark. Each distance is bounded, as a command may be long.
const DROPS_MARK = new RegExp(`(?:^|[\\s;&|("'])(?:${MARK}\\+?=(?!["']?[\\w./-])|(?:-u\\s{0,8}|--unset(?:=|\\s{1,8}))["']?${MARK}|(?:unset|read|export\\s{1,8}-n|printf\\s{1,8}-v|(?:declare|typeset)\\s{1,8}\\+x)\\s[^;&|\\n]{0,500}?${MARK})`);
// Those that give a program an environment without the session's.
const OTHER_USER = /^(?:sudo|su|doas|runuser)$/;
// Programs that start another beside the shells and the package managers.
const STARTERS = /^(?:mise|corepack|volta|direnv|unbuffer|coproc|find)$/;
// Those that have another process start the program: by their own words, or by a job they read from their input or a file. A terminal command
// of any program is one too.
const LAUNCHERS = /^(?:tmux|screen|zellij|kitty|wezterm|alacritty|ghostty|xterm|gnome-terminal|konsole|pm2|ssh|osascript|open|xdg-open|script|launchctl|systemd-run|systemctl|at|batch|crontab)$/;
const JOBS = /^(?:launchctl|systemctl|at|batch|crontab)$/;
// Their subcommands that start nothing.
const LOOKS = /^(?:status|show|list|ls|list-\w+|print|read|cat|describe|logs?|wait|is-active|is-enabled|stop|kill|kill-\w+|capture-pane|capturep|has-session|has)$/;
const NODE = /^(?:node|tsx|bun|deno)$/;
const CODE = /^(?:python[\d.]*|perl|ruby|php|osascript)$/;
const CLIENTS = /^(?:curl|wget|https?|httpie|xhs?|curlie)$/;
const STARTS = /\b(?:spawn|exec|system|popen)\w*\(|subprocess|\b(?:import|require)\([^)]{0,200}cedarloom-app/i;
const REQUESTS = /\b(?:fetch|requests?|urlopen|urllib|httpx?|axios)\b/;
const CSRF = /x-cedarloom-csrf/i;
// The page with the one-time link of an app that opens the browser (app/packages/app/src/redirect.ts), by its name, a pattern or a search.
const PAGE = /\bopen-(?:(?!source)\w{6}|(?=[^\s/]{0,80}[*?[{$])[^\s/]{1,80})\/["']?(?:cedarloom-app|[^\s/]{0,80}[*?[{$])|state\/cedarloom["']?\/[^\s/]{0,80}[*?][^\s/]{0,80}\/[^\s/]{0,80}\*/;
const STATE = /^\S*\/state\/cedarloom(?:\/|$)/, LINK = /#t=|\.html\b/;
// Programs that print the names of files, not what they hold.
const NAMES_ONLY = /^(?:ls|cd|pushd|echo|stat|du)$/;

// Whether a call shows names of files alone, of a pipe's input too.
const namesOnly = (words: string[]) => NAMES_ONLY.test(program(words[0] ?? '')) || (/^(?:head|tail|wc|sort)$/.test(program(words[0] ?? '')) && !words.slice(1).some((w) => w.includes('/')));
// Whether a call searches the app's state for the link.
const searches = (words: string[]) => !/^(?:git|gh)$/.test(program(words[0] ?? '')) && words.some((w) => STATE.test(shown(w))) && words.some((w) => LINK.test(w));
const names = (words: string[]) => words.some((w) => NAMES_APP.test(shown(w)));
// Whether a call starts the app, itself or through a runner; a package a runner only filters by is none.
const starts = ([first = '', ...rest]: string[]) =>
  names([first]) || ((RUNNERS.has(program(first)) || SHELLS.has(program(first)) || OTHER_USER.test(program(first)) || STARTERS.test(program(first))) && rest.some((w, i) => !w.startsWith('-') && !/^(?:-F|--filter)$/.test(rest[i - 1] ?? '') && names([w])));

// Whether a simple command empties the environment of the app it starts, or takes a variable the shell fills in out of it.
function bare(words: string[]): boolean {
  const programs = words.map(program), unset = programs.indexOf('unset');
  if (unset >= 0 && words.slice(unset + 1).some(filled)) return true;
  // The app, or a shell that reads its commands from its input.
  const app = words.findIndex((w) => names([w])), last = words.findLastIndex((w) => !w.startsWith('-'));
  const at = app >= 0 ? app : SHELLS.has(programs[last] ?? '') ? last : 0;
  const before = programs.slice(0, at), exec = before.indexOf('exec'), env = before.indexOf('env');
  if (before.some((name) => OTHER_USER.test(name)) || (exec >= 0 && /^-[a-z]*c/.test(words[exec + 1] ?? ''))) return true;
  return env >= 0 && words.slice(env + 1, at).some((w, i, options) => /^-(?:$|[0v]*i|-i)/.test(w) || (/^(?:-u|--unset)/.test(w) && (filled(w) || filled(options[i + 1] ?? ''))));
}

// Whether a call has another process start the app.
function launches(words: string[]): boolean {
  const name = program(words[0] ?? ''), terminal = reads(words) ? -1 : words.slice(0, 4).indexOf('terminal');
  if (!LAUNCHERS.test(name) && terminal < 1) return false;
  const rest = words.slice(Math.max(terminal, 0) + 1), sub = rest.find((w) => !/^--(?:user|no-pager)$/.test(w));
  // tmux takes further commands behind a ;.
  if ((LOOKS.test(sub ?? '') || (name === 'crontab' && sub === '-l')) && !words.some((w) => w.endsWith(';'))) return false;
  return JOBS.test(name) || names(/open$/.test(name) ? words.filter((w) => !/^https?:/.test(w)) : words);
}

// Whether a call runs a program given as text, on the line or in a here-document.
function runsText(words: string[]): boolean {
  const at = /^(?:uv|npx|bunx|pnpm|yarn)$/.test(program(words[0] ?? '')) ? words.findIndex((w) => CODE.test(program(w)) || NODE.test(program(w))) : 0;
  const name = program(words[at] ?? ''), rest = words.slice(at + 1);
  return (CODE.test(name) || NODE.test(name)) && (rest.every((w) => w.startsWith('-')) || rest.some((w) => w === '-' || w === '/dev/stdin' || w.startsWith('--input-type')) || rest.some((w) => /^(?:-[a-zA-Z]*[cepr]|--eval|--print|eval)(?:=|$)/.test(w)));
}

/** Whether a command starts the app without the session's marks, sends the app a write or reads its one-time link. raw: its simple commands as written; calls: as the judges read them (calls.mts readCalls). */
export function aroundApp(command: string, raw: string[][], calls: string[][]): boolean {
  if (!/cedarloom/i.test(command)) return false;
  const all = [...raw, ...calls];
  if (all.some(searches) || (PAGE.test(command) && (command.includes('<') || !raw.every(namesOnly)))) return true;
  if (CSRF.test(command) && (all.some(([first = '']) => CLIENTS.test(program(first))) || (REQUESTS.test(command) && /127\.0\.0\.1|localhost/.test(command) && all.some(runsText)))) return true;
  if (!NAMES_APP.test(command)) return false;
  if (all.some(launches) || (calls.some(starts) && (DROPS_MARK.test(command) || raw.some(bare)))) return true;
  return STARTS.test(command) && /\benv\b|environ/.test(command) && all.some(runsText);
}
