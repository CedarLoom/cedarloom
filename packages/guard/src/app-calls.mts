// Whether a command leads around what the app holds back from a session: an app that a session starts only reads, as it finds the
// session's marks in its environment (@cedarloom/hosts/agents), and the owner's own app answers whoever holds its one-time link.
import { program, RUNNERS, shown } from '@cedarloom/config/guard-names';
import { SESSION_MARKS } from '@cedarloom/hosts/agents';
import { SHELLS } from './commands.mts';
import { filled } from './unwrap.mts';

const NAMES_APP = /(?:^|[^\w-])(?:cedarloom-app(?!\.html)|@cedarloom\/app)(?![\w-])/;
const MARK = `(?:${SESSION_MARKS.join('|')})\\b`;
// A mark emptied, unset, read anew or no longer exported; one given a value stays a mark. Each distance is bounded, as a command may be long.
const DROPS_MARK = new RegExp(`(?:^|[\\s;&|("'])(?:${MARK}\\+?=(?!["']?[\\w./-])|(?:-u\\s?|--unset[= ])["']?${MARK}|(?:unset|read|export -n|printf -v|(?:declare|typeset) \\+x)\\s[^;&|\\n]{0,200}?${MARK})`);
// Those that give a program an environment without the session's.
const OTHER_USER = /^(?:sudo|su|doas|runuser)$/;
// Those that have another process start the program: by their own words, or by a job they read from their input or a file. A terminal command
// of any program is one too.
const LAUNCHERS = /^(?:tmux|screen|zellij|kitty|wezterm|alacritty|ghostty|xterm|gnome-terminal|konsole|pm2|ssh|osascript|open|xdg-open|script|launchctl|systemd-run|systemctl|at|batch|crontab)$/;
const JOBS = /^(?:launchctl|systemctl|at|batch|crontab)$/;
// Their subcommands that start nothing.
const LOOKS = /^(?:status|show|list|ls|list-\w+|print|read|logs?|wait|is-active|stop|kill|kill-\w+|capture-pane|capturep|has-session|has|-l)$/;
const NODE = /^(?:node|tsx|bun|deno)$/;
const CODE = /^(?:python[\d.]*|perl|ruby|php|osascript)$/;
const CLIENTS = /^(?:curl|wget|https?|httpie|xhs?|curlie)$/;
const STARTS = /\b(?:spawn|exec|system|import|require|popen)\w*\(|subprocess/i;
const REQUESTS = /\b(?:fetch|requests?|urlopen|urllib|httpx?|axios)\b/;
const CSRF = /x-cedarloom-csrf/i;
// The page with the one-time link of an app that opens the browser (app/packages/app/src/redirect.ts), by its name, a pattern or a search.
const PAGE = /\bopen-(?:(?!source)\w{6}|(?=[^\s/]{0,80}[*?[{$])[^\s/]{1,80})\/["']?(?:cedarloom-app|[^\s/]{0,80}[*?[{$])|state\/cedarloom["']?\/[^\s/]{0,80}[*?][^\s/]{0,80}\/[^\s/]{0,80}\*/;
const STATE = /state\/cedarloom\b/, LINK = /#t=|\.html\b/;
// Programs that print the names of files, not what they hold.
const NAMES_ONLY = /^(?:ls|cd|pushd|echo|stat|du)$/;

const names = (words: string[]) => words.some((w) => NAMES_APP.test(shown(w)));
// Whether a call starts the app, itself or through a runner; a package a runner only filters by is none.
const starts = ([first = '', ...rest]: string[]) =>
  names([first]) || ((RUNNERS.has(program(first)) || SHELLS.has(program(first))) && rest.some((w, i) => !w.startsWith('-') && !/^(?:-F|--filter)$/.test(rest[i - 1] ?? '') && names([w])));

// Whether a simple command empties the environment of the app it starts, or takes a variable the shell fills in out of it.
const bare = (words: string[]) =>
  words.some((word, k) => {
    const name = program(word), after = words.slice(k + 1);
    if (name === 'unset') return after.some(filled);
    if (!names(after)) return false;
    if (name === 'exec') return /^-[a-z]*c/.test(after[0] ?? '');
    if (name !== 'env') return OTHER_USER.test(name);
    const options = after.slice(0, after.findIndex((w) => names([w])));
    return options.some((w, i) => /^-(?:$|[0v]*i|-i)/.test(w) || (/^(?:-u|--unset)/.test(w) && (filled(w) || filled(options[i + 1] ?? ''))));
  });

// Whether a call has another process start the app.
function launches(words: string[]): boolean {
  const name = program(words[0] ?? ''), terminal = words.slice(0, 4).indexOf('terminal');
  if (!LAUNCHERS.test(name) && terminal < 1) return false;
  const rest = words.slice(Math.max(terminal, 0) + 1), sub = rest[0] === '--user' ? rest[1] : rest[0];
  // tmux takes further commands behind a ;.
  if (LOOKS.test(sub ?? '') && !words.some((w) => w.endsWith(';'))) return false;
  return JOBS.test(name) || names(/open$/.test(name) ? words.filter((w) => !/^https?:/.test(w)) : words);
}

// Whether a call runs a program given as text, on the line or in a here-document.
function runsText(words: string[]): boolean {
  const at = /^(?:uv|npx|bunx|pnpm|yarn)$/.test(program(words[0] ?? '')) ? words.findIndex((w) => CODE.test(program(w)) || NODE.test(program(w))) : 0;
  const name = program(words[at] ?? ''), rest = words.slice(at + 1);
  return (CODE.test(name) || NODE.test(name)) && (rest.every((w) => w.startsWith('-')) || rest.some((w) => /^(?:-[a-zA-Z]*[cepr]|--eval|--print|eval)(?:=|$)/.test(w)));
}

/** Whether a command starts the app without the session's marks, sends the app a write or reads its one-time link. raw: its simple commands as written; calls: as the judges read them (calls.mts readCalls). */
export function aroundApp(command: string, raw: string[][], calls: string[][]): boolean {
  if (!/cedarloom/i.test(command)) return false;
  const all = [...raw, ...calls];
  if ((PAGE.test(command) || (STATE.test(command) && LINK.test(command))) && !raw.every(([first = '']) => NAMES_ONLY.test(program(first)))) return true;
  if (CSRF.test(command) && (all.some(([first = '']) => CLIENTS.test(program(first))) || (REQUESTS.test(command) && /127\.0\.0\.1|localhost/.test(command) && all.some(runsText)))) return true;
  if (!NAMES_APP.test(command)) return false;
  if (all.some(launches) || (calls.some(starts) && (DROPS_MARK.test(command) || raw.some(bare)))) return true;
  return STARTS.test(command) && /\benv\b|environ/.test(command) && all.some(runsText);
}
