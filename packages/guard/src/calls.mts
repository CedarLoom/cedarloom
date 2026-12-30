// The calls a shell command makes, each as the words the judges read: behind wrappers, in sh -c, eval, substitutions, git aliases and
// package runners.
import { CLI_FILES, CLI_PACKAGE, FILLED, OVER, program, RUNNERS, SCRIPT_EXTENSIONS, scriptCommand, shown, SPLIT } from '@cedarloom/config/guard-names';
import { charge, commands, data, forgetRedirects, GIT_VALUES, READINGS, redirects, SHELLS, type Sub, written } from './commands.mts';
import { reads } from './reads.mts';
import { shellTexts } from './shell-text.mts';
import { filled, IN_FOLDER, KEYWORDS, option, RUN_FILL, unwrap, type Valued } from './unwrap.mts';
import { withArguments } from './arguments.mts';

// Programs that run their words as a command line.
const EVALS = new Set(['eval', 'iex', 'invoke-expression']);
// The cedarloom command's host call script, which a runner runs by its path (callCategory).
export const CALL_FILES = SCRIPT_EXTENSIONS.map((e) => `call${e}`);
// npm/npx boolean flags that take no following value word when npm strips its own options before --.
const NPM_BOOL = new Set(['-y', '--yes', '--no', '-s', '--silent', '-q', '--quiet', '--verbose', '--offline', '--prefer-offline', '--prefer-online', '--ws', '--workspaces', '--include-workspace-root']);
const alone = (option: string) => option.includes('=') || option.startsWith('--no-') || NPM_BOOL.has(option) || /^-[ysqdvgl]+$/.test(option);
// The options by which a package runner (pnpm, yarn, bun) names the folder a command runs in, and its filters, which take a value too.
const RUN_IN: Valued = { C: 'folder', '--dir': 'folder', '--prefix': 'folder', '--cwd': 'folder', F: 'other', '--filter': 'other', '--filter-prod': 'other' };
// The call aliased gives for an alias past its depth limit, which gitCategory refuses as git-alias-unread.
export const DEEP_ALIAS = '\0alias';

// Each simple command of the text as written, its keywords, wrappers and paths included, which the judges' calls leave out.
let raw: string[][] = [];

// The calls of a shell call. One whose text the guard cannot tell from its options is one it cannot read (a RUN_FILL program), where the
// program is known to be a shell.
function shellCalls(words: string[], depth: number, known: boolean): string[][] {
  raw.push(words);
  const { texts, maybe, script, unread } = shellTexts(words);
  if (known && unread) return [words, [RUN_FILL]];
  const read = (text: string) => guardLine(text, depth + 1, false);
  // Of the variables a filled text starts with, the last one stands for all.
  const shows = maybe.flatMap((text) => read(text.replace(/^(?:\$[\w{}$:,./-]*\s+)+(?=\$)/, '')));
  return [...(script ? [words] : []), ...texts.flatMap(read), ...shows.filter((call) => call[0] === RUN_FILL || !filled(call[0] ?? ''))];
}

// The folders the options of a runner's words name, wherever they stand; wide: also those a wrapper behind it may take one of them, or -D
// and --chdir, to name. A runner drops the = after a short option, a wrapper does not.
const runFolders = (words: string[], wide = false) => words.flatMap((word, k) => {
  const { take, is, value } = option(word, words[k + 1], wide ? { ...RUN_IN, D: 'folder', '--chdir': 'folder' } : RUN_IN);
  const own = take === 1 && !word.startsWith('--') ? value.replace(/^=/, '') : value;
  return is !== 'folder' ? [] : wide && own !== value ? [own, value] : [own];
});
// Where the command a runner runs may start, with or without exec: a program of the PATH like any other, but not a package it fetches. An
// option the guard does not know may take the word after it, so the command is read from there and from behind it, up to MOST_READ times.
const MOST_READ = 16;
// Runners of a project's environment, which run a command behind run or exec alone.
const IN_ENVIRONMENT = /^(?:direnv|pipenv)$/;
function runs(words: string[]): number[] {
  const starts: number[] = [], name = program(words[0]!);
  let running = !IN_ENVIRONMENT.test(name);
  for (let k = 1; k < words.length; ) {
    const word = words[k]!;
    if (word.startsWith('-')) k += option(word, words[k + 1], RUN_IN).take;
    else {
      const verb = /^(?:exec|run|recursive|multi|m)$/.test(word);
      // yarn workspace names a package and direnv exec a folder before the command.
      if (name === 'yarn' ? word === 'workspace' : name === 'direnv' && word === 'exec') { running = true; k += 2; continue; }
      running ||= verb;
      if (running && !verb && !filled(word) && !/^(?:dlx|x|create)$/.test(word)) starts.push(k);
      if (starts.length > MOST_READ) throw OVER;
      if (!verb && !/^-[^=]*$/.test(words[k - 1]!)) break;
      k++;
    }
  }
  return starts;
}
// The calls of the command a runner runs, those its readings share once; one that leads to a folder stays, as its place counts.
function started(words: string[], depth: number): string[][] {
  const starts = runs(words), read = new Set<string>();
  if (starts.length && depth > 6) throw OVER;
  return starts.flatMap((k) => {
    charge(words.length - k);
    const calls = inside(runFolders(words.slice(0, k)), () => guarded(words.slice(k), depth + 1));
    // Without exec it may be a package script named like a wrapper, and what the shell fills in an argument of it.
    return words.lastIndexOf('exec', k) > 0 || SHELLS.has(program(words[k]!)) ? calls : calls.filter(([run = '']) => !filled(run));
  }).filter((call) => { const key = call.join('\n'); return /^(?:cd|pushd)$/.test(program(call[0] ?? '')) || call[0] === IN_FOLDER || (!read.has(key) && read.add(key)); });
}
const gitFolders = (options: string[]) => options.flatMap((w, k) => (w === '-C' ? [options[k + 1] ?? ''] : []));
const inFolder = (folder: string) => [IN_FOLDER, folder];
// The folders the command being read is started in, in turn, and those of each git push read (pushedIn).
let within: string[] = [], pushed: string[][] = [];
function inside<T>(folders: string[], read: () => T): T {
  const outer = within;
  if (folders.length) within = [...outer, ...folders];
  try { return read(); } finally { within = outer; }
}

// The calls of a simple command (ran), each folder an option of a wrapper starts it in before them as a call of its own (IN_FOLDER).
function guarded(words: string[], depth: number): string[][] {
  raw.push(words);
  const folders: string[] = [], rest = unwrap(words, folders);
  // A cd in a shell started in a folder moves the commands after it there; one outside is read from the text (git-push.mts).
  if (within.length && /^(?:cd|pushd)$/.test(program(rest[0] ?? ''))) within.push((rest.slice(1) as string[]).find((w) => !w.startsWith('-')) ?? '~');
  return [...folders.map(inFolder), ...inside(folders, () => ran(rest, depth))];
}
// The commands of cedarloom that change a setting, by the subcommand, key or scope after them.
const SETTINGS = /^(?:chat|config|flow|hooks|merge|triggers|watch)$/;
// The words of a cedarloom call with the mark FILLED on what a wrapper fills in, as on what an expansion does: the command, words[at],
// where own, and each word after it where one of SETTINGS stands anywhere in the call, as a runner's options may stand before the command.
const marked = (words: string[], at: number, own = true) => {
  const settings = words.slice(at).some((w) => SETTINGS.test(w));
  return words.map((w, k) => (filled(w) && (k === at ? own : k > at && settings) ? w + FILLED : w));
};
// An option of a runner, or a word by which it runs a command; behind --filter (-F) and node's --check and --test stands a package or a file instead.
const RUNS = /^(?:-(?!F$|-(?:filter|check|test)$).*|exec|x|dlx|run|tsx)$/s;
const SEARCH = /^(?:[ef]?grep|rg)$/;
// The words of a call a judge reads (JUDGES) after its keywords, wrappers and assignments, the text of sh -c, env -S, eval or
// npx/npm -c/--call read again; [] for any other program. A RUNNERS call reads every word that names cedarloom (CLI_FILES or
// @cedarloom/cli) or a script of its commands (scriptCommand) as a candidate cedarloom call, skipping runner options (including npm/npx options placed
// before --). A credential helper run as git-credential[-<name>] reads as git credential[-<name>]. A text read again reads every
// here-document body as commands, since its output may run. find -exec, parallel and gh alias set read the command they run or
// store too, a program the shell fills in also the call after it, as a wrapper's.
function ran(rest: string[] | string, depth: number): string[][] {
  if (typeof rest === 'string') return guardLine(rest, depth + 1, false);
  const name = program(rest[0] ?? ''), sub = rest.findIndex((w, k) => k > 0 && !w.startsWith('-') && !GIT_VALUES.has(rest[k - 1]!));
  if ((name === 'git' || filled(rest[0] ?? '')) && shown(rest[sub] ?? '').toLowerCase() === 'push') pushed.push([...within]);
  if (EVALS.has(name)) return guardLine(rest.slice(1).join(' '), depth + 1, false);
  // A program the shell fills in may be a wrapper, a shell or eval.
  if (filled(rest[0] ?? '')) return [rest, ...guarded(rest.slice(1), depth + 1), ...shellCalls(['sh', ...rest.slice(1)], depth, false), ...guarded(['eval', ...rest.slice(1)], depth)];
  // find runs each -exec, -execdir, -ok and -okdir command up to ; or +, a path in place of each {}.
  if (name === 'find') return [rest, ...rest.flatMap((w, k) => {
    if (!/^-(?:exec|execdir|ok|okdir)$/.test(w)) return [];
    const end = rest.findIndex((e, j) => j > k && (e === ';' || e === '+'));
    charge((end < 0 ? rest.length : end) - k);
    return guarded(rest.slice(k + 1, end < 0 ? rest.length : end).map((e) => (e.includes('{}') ? e.replaceAll('{}', '$') + SPLIT : e)), depth + 1);
  })];
  // parallel runs its command up to ::: through a shell, an input in place of each {...} or after it, or the input itself without
  // a command; read from each word that may start it, as the guard does not know every option of parallel's that takes a value.
  if (name === 'parallel') {
    const end = rest.findIndex((w) => /^:::[:+]*$/.test(w));
    const command = rest.slice(1, end < 0 ? rest.length : end);
    const first = command.findIndex((w) => !w.startsWith('-'));
    if (first < 0) return [rest, [RUN_FILL]];
    return [rest, ...command.flatMap((w, k) => {
      if (w.startsWith('-') || k < first || (k > first && /^\{[^{}\s]*\}$/.test(w))) return [];
      const line = command.slice(k).join(' ');
      const placed = line.replace(/\{[^{}\s]*\}/g, '$P');
      return guardLine(placed === line ? `${line} $P` : placed, depth + 1, false);
    })];
  }
  // gh alias set stores a command that gh expands later: its words, or with --shell or ! a shell line; one from stdin, and gh alias
  // import's, the guard cannot read (a RUN_FILL program).
  if (name === 'gh' && rest[1] === 'alias' && (rest[2] === 'set' || rest[2] === 'import')) {
    const [, expansion] = rest.slice(3).filter((w) => !w.startsWith('-'));
    if (rest[2] === 'import' || expansion === undefined || expansion === '-') return [rest, [RUN_FILL]];
    const shell = expansion.startsWith('!') || rest.some((w) => w === '--shell' || /^-[A-Za-z]*s[A-Za-z]*$/.test(w));
    return [rest, ...(shell ? guardLine(expansion.replace(/^!/, ''), depth + 1, false) : guarded(['gh', ...aliasWords(expansion)], depth + 1))];
  }
  if (name === 'pwsh' || name === 'powershell') {
    // pwsh runs every word after -Command as the command.
    const flag = rest.findIndex((w, k) => k > 0 && /^-c(o(m(m(a(n(d)?)?)?)?)?)?$/i.test(w));
    return flag > 0 ? guardLine(rest.slice(flag + 1).join(' '), depth + 1, false) : [rest];
  }
  if (SHELLS.has(name)) return shellCalls(rest, depth, true);
  if (/^git-credential(-|$)/.test(name)) return [['git', name.slice(4), ...rest.slice(1)]];
  if (CLI_FILES.has(name)) return [['cedarloom', ...marked(rest, 1).slice(1)]];
  const called = scriptCommand(rest[0] ?? '');
  if (called) return [marked(['cedarloom', called, ...rest.slice(1)], 1), rest];
  if (IN_ENVIRONMENT.test(name)) return [rest, ...started(rest, depth)];
  if (RUNNERS.has(name)) {
    const out: string[][] = [];
    const npmLike = name === 'npm' || name === 'npx';
    const dash = npmLike ? rest.indexOf('--') : -1;
    const npmEnd = npmLike ? (dash > 0 ? dash : rest.length) : 0;
    const pushWithNpmVariants = (prefix: string[], tail: string[], beforeDash: number) => {
      out.push([...prefix, ...tail]);
      if (!npmLike || beforeDash < 0) return;
      const head = tail.slice(0, beforeDash);
      const hasDash = tail[beforeDash] === '--';
      if (!hasDash && !head.some((w) => w.startsWith('-'))) return;
      const after = hasDash ? tail.slice(beforeDash + 1) : tail.slice(beforeDash);
      let variants: string[][] = [[]];
      for (let j = 0; j < head.length; j++) {
        const w = head[j]!;
        charge(variants.length);
        if (!w.startsWith('-')) {
          for (const v of variants) v.push(w);
          continue;
        }
        if (alone(w) || j + 1 >= head.length || head[j + 1]!.startsWith('-')) continue;
        // Ambiguous npm flag without '=': emit both 0-arg (keep next word) and 1-arg (consume next word), capped at 16.
        const nextWord = head[j + 1]!;
        const expanded: string[][] = [];
        for (const v of variants) {
          expanded.push(v);
          if (expanded.length < 16) expanded.push([...v, nextWord]);
        }
        variants = expanded;
        j += 1;
      }
      for (const v of variants) {
        charge(v.length + after.length);
        out.push([...prefix, ...v, ...after]);
      }
    };
    if (npmLike) {
      for (let k = 1; k < npmEnd; k++) {
        const w = rest[k]!;
        if ((w === '--call' || /^-[A-Za-z]*c$/.test(w)) && rest[k + 1] !== undefined) {
          out.push(...guardLine(rest[k + 1]!, depth + 1, false));
        } else if (/^(?:--call|-[A-Za-z]*c)=/.test(w)) {
          out.push(...guardLine(w.slice(w.indexOf('=') + 1), depth + 1, false));
        }
      }
    }
    // node and its like run the first script file; CedarLoom after it, written as the organization's name, is an argument, unless that file is
    // a package runner's own.
    const script = npmLike || ['npx', 'pnpm', 'yarn', 'bunx'].includes(name) ? -1 : rest.findIndex((w, k) => k > 0 && /^[^-].*\.[cm]?[jt]s$/.test(w) && !rest[k - 1]!.startsWith('-'));
    const runner = /^(?:p?np[mx]|yarn|bunx?|corepack|tsx)\b/.test(program(rest[script] ?? ''));
    for (let k = 1; k < rest.length; k++) {
      const w = rest[k]!;
      if (script > 0 && k > script && !runner && w === 'CedarLoom') continue;
      // A word that names a call script (CALL_FILES) hides neither the script the runner runs nor a cedarloom command (node --title call.mts <call.mts>
      // ..., node --import <call.mts> cedarloom.mts merge): each reading is judged.
      if (CALL_FILES.includes(program(w))) { charge(rest.length); out.push(rest.slice(k)); }
      // A package given by -p or --package names no command: the command is the later word that names cedarloom or one of its scripts.
      // A package given as the command, as in npx @cedarloom/cli merge, runs with the words after it.
      const isPkg = CLI_PACKAGE.test(shown(w)) && !/^(-p|--package)$/.test(rest[k - 1] ?? '');
      if (CLI_FILES.has(program(w)) || isPkg) {
        charge(rest.length);
        let next = k + 1;
        while (rest[next]?.startsWith('-') || CLI_FILES.has(program(rest[next] ?? ''))) next += 1;
        // Behind another program (npx eslint cedarloom.mts) the word is an argument of that one, and what follows it no command. Behind a search
        // (npx -y rg cedarloom config) nothing is marked, unless the search's name may be an option's value (npx -p rg cedarloom).
        const before = rest.slice(1, k), search = before.some((p, i) => SEARCH.test(program(p)) && !/^-(?!(?:-|y|-yes|q|-quiet)$)/.test(before[i - 1] ?? ''));
        const call = search ? rest : marked(rest, next, before.every((p) => RUNS.test(p) || CLI_PACKAGE.test(p)));
        pushWithNpmVariants(['cedarloom'], call.slice(next), npmEnd - next);
        if (npmLike && k < npmEnd && next > k + 1) pushWithNpmVariants(['cedarloom'], call.slice(k + 1), npmEnd - (k + 1));
      }
      const command = scriptCommand(w);
      if (command) charge(rest.length);
      // Behind another program (npx oxlint .../backlog.mts, node --test .../flows.mts) the script is a file that one reads.
      if (command && (command === 'ext' || rest.slice(1, k).every((p, i) => RUNS.test(p) || RUNNERS.has(program(p.replace(/(?<=.)@[^/@]*$/, ''))) || (!p.startsWith('-') && rest[i]!.startsWith('-') && !alone(rest[i]!))))) {
        let next = k + 1;
        // scorer's judge reads the options itself, as the value of one may stand before the subcommand.
        while (command !== 'scorer' && rest[next]?.startsWith('-')) next += 1;
        const from = (at: number) => pushWithNpmVariants(['cedarloom', command], marked(['cedarloom', command, ...rest.slice(at)], 1).slice(2), npmEnd - at);
        from(next);
        if (npmLike && k < npmEnd && next > k + 1) from(k + 1);
      }
    }
    // The runner call itself too: node -e or npx may write a file the owner's-file check looks for.
    return [...runFolders(rest, true).map(inFolder), rest, ...(/^(?:pnpm|yarn|bun)$/.test(name) ? started(rest, depth) : []), ...out];
  }
  // Every call returns, judged or not: the owner's-file check asks whether each one only reads.
  if (name !== 'git') return [rest];
  return [...gitFolders(rest.slice(0, sub < 0 ? rest.length : sub)).map(inFolder), rest, ...aliased(rest, depth)];
}

// The words of a git alias value as git splits it (split_cmdline): at blanks outside quotes, ' and " grouping, a backslash outside
// single quotes taking the next character as is. An unclosed quote, which git refuses, gives the words read so far.
function aliasWords(value: string): string[] {
  const out: string[] = [];
  let word: string | null = null;
  let quote = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (!quote && /\s/.test(c)) { if (word !== null) out.push(word); word = null; continue; }
    if (!quote && (c === "'" || c === '"')) quote = c;
    else if (c === quote) quote = '';
    else word = (word ?? '') + (c === '\\' && quote !== "'" ? (value[++i] ?? '') : c);
    word ??= '';
  }
  return word === null ? out : [...out, word];
}

// The calls of the git aliases a git call runs or stores: the -c alias.<name>=<value> set for its subcommand, or each word after
// git config that names an alias key with the word after it (an option's value may name one too), judged as if run. A value's words
// with the call's arguments, or its text after ! read as a shell line; [] for none. Past the depth limit an alias is DEEP_ALIAS.
function aliased(words: string[], depth: number): string[][] {
  const set = new Map<string, string>();
  let i = 1;
  for (; (words[i] ?? '').startsWith('-'); i += GIT_VALUES.has(words[i] ?? '') ? 2 : 1) {
    const [key = '', ...value] = words[i] === '-c' ? (words[i + 1] ?? '').split('=') : [];
    if (/^alias\./i.test(key)) set.set(key.slice(6).toLowerCase(), value.join('='));
  }
  const sub = (words[i] ?? '').toLowerCase();
  // A chain of -c aliases that comes back to one of its names makes git stop with an alias loop: nothing runs.
  for (let name = sub, seen = new Set<string>(); set.has(name); ) {
    if (seen.has(name)) return [];
    seen.add(name);
    const value = set.get(name)!;
    if (value.startsWith('!')) break;
    name = (aliasWords(value)[0] ?? '').toLowerCase();
  }
  const runs: [string, string[], string[]][] = sub === 'config'
    ? words.flatMap((w, k) => (k > i && /^alias\./i.test(w) && words[k + 1] !== undefined ? [[words[k + 1]!, [], []] as [string, string[], string[]]] : []))
    : set.has(sub) ? [[set.get(sub)!, words.slice(1, i), words.slice(i + 1)]] : [];
  if (runs.length && depth > 3) return [['git', DEEP_ALIAS]];
  return runs.flatMap(([value, options, args]) => value.startsWith('!') ? inside(gitFolders(options), () => guardLine([value.slice(1), ...args].join(' '), depth + 1, false)) : guarded(['git', ...options, ...aliasWords(value), ...args], depth + 1));
}

// The substitutions $((...)) runs, in place of its text, which is a sum and no command: numbers, names and brackets with an operator
// between any two, so a subshell's command there stays one.
function arithmetic(sub: Sub): Sub[] {
  if (!/^\([\s\S]*\)$/.test(sub.text)) return [sub];
  const inner: Sub[] = [];
  const sum = sub.text.slice(1, -1).replace(/\$\(([^()]*)\)|\$\{?\w+\}?/g, (_, text?: string) => { if (text !== undefined) inner.push({ text, skip: false }); return '0'; });
  return /^[\w\s()+*/%<>=!&|^~?:,-]*$/.test(sum) && !/[\w)]\s+[\w(]|\w\(/.test(sum) ? inner : [sub];
}

// skip: a here-document body may read as data; scripts: it reads as commands too.
function guardLine(line: string, depth: number, skip: boolean, scripts = false): string[][] {
  // Past the depth limit the line cannot be read: refuse it, since its calls may be any judge's.
  if (depth > 6) throw OVER;
  // A call refused in any shell's reading is refused, and a substitution reads its bodies as data only where every reading lets it.
  const found: Sub[] = [];
  // bash and zsh drop a backslash-newline outside single quotes before they expand, so $\<newline>( is $(: a second reading drops them all.
  const lines = line.includes('\\\n') ? [line, line.replaceAll('\\\n', '')] : [line];
  const calls = lines.flatMap((text) => READINGS.flatMap((shell) => withArguments(commands(text, found, shell, skip, scripts)))).flatMap((words) => guarded(words, depth));
  const subs = new Map<string, boolean>();
  for (const sub of found.flatMap(arithmetic)) subs.set(sub.text, (subs.get(sub.text) ?? true) && sub.skip);
  return [...calls, ...[...subs].flatMap(([text, free]) => guardLine(text, depth + 1, free, scripts))];
}

// Whether the command read may run a file it writes where the line around a here-document does not show it: a substitution gives the file to a
// shell, whose input may be the file too, or runs it by its path, or it stands in a bin folder and runs by its name alone, or open may run it.
const BIN = /(?:^|[/=]|^-\w*C)\.?bin\/*$/, IN_BIN = /(?:^|[/=])\.?bin\/[^/]+$/;
// A program put, or made one, in a folder the shell fills in, which may be a bin folder.
const PUTS = new Set(['chmod', 'cp', 'install', 'ln', 'mv']), IN_FILLED = /[$`].*\/[\w.-]+$/;
// What every shell runs itself: a file of that name runs where another word stands before the name alone.
const BUILTINS = new Set(['cd', 'echo', 'false', 'kill', 'printf', 'pwd', 'test', 'true']);
// A path open shows in the browser: no option, URL, pattern or substitution, and no unquoted word the shell may split.
const PAGE = /^(?!-)(?:[^:#?*[\]{}`$()\0\u0001]|\$\w|\$\{\w+\})+\.html$/i;
function runsWritten(): boolean {
  const names = (words: string[]) => words.map(program).filter((file) => !/^(?:\d*|-.*|null)$/.test(file));
  // stdin: a shell in a substitution may read the here-document as its input.
  const files = new Set(['stdin', ...names([...written, ...raw.flatMap((words) => words.slice(words.findIndex((w) => program(w) === 'tee') + 1 || words.length))])]);
  const calls = raw.map((words) => unwrap(words)).filter((run) => typeof run !== 'string').map((run) => run.map(shown));
  // The names the command runs, its wrappers among them; a file whose name the shell fills in or matches may be any of them.
  const leads = raw.flatMap((words) => { const run = unwrap(words); return typeof run === 'string' ? words : [...words.slice(0, Math.max(0, words.length - run.length)), run[0] ?? '']; });
  const programs = new Set(leads.filter((w) => !w.includes('/')).map(program));
  const builtin = (file: string) => BUILTINS.has(file) && raw.every((words) => !words.slice(words.findIndex((w) => !KEYWORDS.has(w)) + 1).includes(file));
  const runs = (words: string[]) => names(words).some((file) => programs.has(file) || /[$`{*?[]/.test(file));
  // In a bin folder a file without a folder is one of its programs, and so is any other word of a call that names the folder itself.
  const moved = calls.some(([head = '', ...args]) => /^(?:cd|pushd)$/.test(head) && args.some((w) => BIN.test(w)));
  if (runs(written.filter((to) => IN_BIN.test(to) || (moved && !to.includes('/'))))) return true;
  // open follows a link, so a page may be another file where the command makes one.
  const links = calls.some(([head = '', ...args]) => program(head) === 'ln' || (program(head) === 'cp' && args.some((w) => /^-\w*s|^--s/.test(w))));
  const opened = raw.flatMap((words) => { const run = unwrap(words); return typeof run !== 'string' && program(run[0] ?? '') === 'open' ? [run.slice(1)] : []; });
  if (opened.some((args) => links || !args.length || args.some((w) => !PAGE.test(w) || !files.has(program(w))))) return true;
  return calls.some((words) => {
    const [head = '', ...args] = words, name = program(head), into = moved || args.some((w) => BIN.test(w));
    if (name === 'tar' && into && args.some((w, k) => (k ? /^-\w*x|^--(?:extract|get)$/ : /^-?\w*x|^--(?:extract|get)$/).test(w))) return true;
    if (!reads(words) && runs(into ? args : args.filter((w) => IN_BIN.test(w)))) return true;
    if (PUTS.has(name) && runs(args.slice(-1).filter((w) => IN_FILLED.test(w) && !builtin(program(w))))) return true;
    if (SHELLS.has(name) && args.every((w) => /^[-+](?!-(?:version|help)$)/.test(w))) return true;
    return SHELLS.has(name) || head === '.' || head === 'source' ? args.some((w) => files.has(program(w))) : head.includes('/') && files.has(name);
  });
}

/** The folders the options before each git push of a tool command start it in, in turn: [] for one they leave where the shell stands. */
export function pushedIn(command: string): string[][] {
  pushed = [];
  readCalls(command);
  return [...new Map(pushed.map((folders) => [folders.join('\n'), folders])).values()];
}
/** The calls of a tool command, each word with the SPLIT marks, its simple commands as written (raw), and the targets of its redirections (written: those it may write); throws OVER where it is too long or nested too deep to read. */
export function readCalls(command: string): { calls: string[][]; raw: string[][]; redirects: string[]; written: string[] } {
  const read = (scripts: boolean) => {
    forgetRedirects();
    raw = [];
    return guardLine(command, 0, true, scripts);
  };
  const calls = read(false);
  return { calls: data && runsWritten() ? read(true) : calls, raw, redirects, written };
}
/** The calls of a command whose text every shell splits alike, at its blanks (its words), as readCalls gives them, but each once. */
export function plainCalls(words: string[]): ReturnType<typeof readCalls> {
  forgetRedirects();
  raw = [];
  return { calls: guarded(words, 0), raw, redirects, written };
}
