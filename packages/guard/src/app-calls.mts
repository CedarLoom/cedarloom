// Whether a command leads around what the app holds back from a session: an app that a session starts only reads, as it finds the
// session's marks in its environment (@cedarloom/hosts/agents), and the owner's own app answers whoever holds its one-time link.
import { program, shown } from '@cedarloom/config/guard-names';
import { SESSION_MARKS } from '@cedarloom/hosts/agents';
import { reads } from './reads.mts';
import { filled } from './unwrap.mts';

const NAMES_APP = /(?:^|[^\w-])(?:cedarloom-app(?!\.html)|@cedarloom\/app)(?![\w-])/;
const MARK = `(?:${SESSION_MARKS.join('|')})\\b`;
// A mark emptied, unset or no longer exported; one given a value stays a mark.
const DROPS_MARK = new RegExp(`(?:^|[\\s;&|("'])(?:${MARK}\\+?=(?!["']?[\\w./-])|(?:-u\\s*|--unset[= ])["']?${MARK}|(?:unset|export\\s+-n|(?:declare|typeset)\\s+\\+x)\\s[^;&|\\n]*?${MARK})`);
// Those that give a program an environment without the session's.
const OTHER_USER = /^(?:sudo|su|doas|runuser)$/;
// Those that have another process start the program: by their own words, or by a job they read from their input or a file. A terminal command
// of any program is one too.
const LAUNCHERS = /^(?:tmux|screen|zellij|ssh|osascript|open|xdg-open|script|launchctl|systemd-run|systemctl|at|batch|crontab)$/;
const JOBS = /^(?:launchctl|systemctl|at|batch|crontab)$/;
const CODE = /^(?:python[\d.]*|perl|ruby|php|osascript)$/;
const CLIENTS = /^(?:curl|wget|https?|httpie|xhs?|curlie)$/;
const STARTS = /spawn|exec|popen|subprocess|system/i;
const CSRF = /x-cedarloom-csrf/i;
// The page with the one-time link of an app that opens the browser (app/packages/app/src/redirect.ts), by its name or a pattern.
const PAGE = /\bopen-(?:\w{6}|[^\s/]*[*?[{$][^\s/]*)\/["']?(?:cedarloom-app|[^\s/]*[*?[{$])|state\/cedarloom\b[^;&|\n]*(?:cedarloom-app\.html|\/[^\s/]*[*?][^\s/]*\/(?:[^\s/]*\.html|\*)(?:["'\s;&|)]|$))/;

// Whether a simple command empties the environment of what it runs, or takes a variable the shell fills in out of it.
const bare = (words: string[]) =>
  words.some((word, k) => {
    const name = program(word), next = words[k + 1] ?? '';
    if (name === 'exec') return /^-[a-z]*c/.test(next);
    if (name === 'unset') return words.slice(k + 1).some(filled);
    if (name !== 'env') return OTHER_USER.test(name);
    const end = words.findIndex((w, i) => i > k && NAMES_APP.test(shown(w)));
    return words.slice(k + 1, end < 0 ? undefined : end).some((w, i, all) => /^-(?:$|[0v]*i|-i)/.test(w) || (/^(?:-u|--unset)/.test(w) && (filled(w) || filled(all[i + 1] ?? ''))));
  });

/** Whether a command starts the app without the session's marks, sends the app a write or reads its one-time link. raw: its simple commands as written (calls.mts readCalls). */
export function aroundApp(command: string, raw: string[][]): boolean {
  const named = NAMES_APP.test(command);
  const starts = named && raw.some((words) => !reads(words) && words.some((w) => NAMES_APP.test(shown(w))));
  if (starts && (DROPS_MARK.test(command) || raw.some(bare))) return true;
  if (/cedarloom/i.test(command) && PAGE.test(command)) return true;
  return raw.some((words) => {
    const name = program(words[0] ?? ''), text = words.map(shown).join(' ');
    if (named && (LAUNCHERS.test(name) || words[1] === 'terminal') && (JOBS.test(name) || NAMES_APP.test(text))) return true;
    // A program given as text, on the line or in a here-document.
    const code = CODE.test(name) || (/^(?:node|tsx|bun|deno)$/.test(name) && (command.includes('<<') || words.some((w) => /^(?:-e|-p|-pe|--eval|--print|eval)\b/.test(w))));
    if (CSRF.test(command) && (CLIENTS.test(name) || (code && command.includes('/api/')))) return true;
    return code && named && STARTS.test(command) && /\benv/.test(command);
  });
}
