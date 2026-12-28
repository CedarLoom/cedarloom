// Reads the plain part of shell: the commands of a tool command in their order, the variables it sets, and whether they surely hold that
// where it uses them (known-values.mts, body-edit.mts). It knows simple commands, lists, pipes, if, while, for, { }, ( ),
// substitutions and here-documents; any other form, and any builtin that may set a variable in a way it does not follow, ends the
// reading, and every variable stays unread.
import { accessSync, constants, statSync } from 'node:fs';
import { resolve } from 'node:path';

// What a word is made of: text as the shell gives it, a variable with whether it surely holds a value the command set (sure) and the loop
// it stands in that sets it, or null for what only the shell can tell.
export type Ref = { name: string; fallback?: string; sure: boolean; loop?: number };
export type Piece = string | Ref | null;
// from, to: its place in the command. bare: its text up to its first quote or expansion. splits: the shell may split it into several
// words. braced: it holds a { the shell may expand.
export type Word = { from: number; to: number; pieces: Piece[]; bare: string; quoted: boolean; splits: boolean; braced: boolean };
type Doc = { delimiter: string; strip: boolean; quoted: boolean; body: string; from: number };
type Redirect = { fd: string; op: string; to: string | null; word: Word; doc?: Doc };
// A simple command: args, its words; words, their texts without quotes, null where the shell fills one in; before: the statements that
// surely ran before it; passed: those of them that surely succeeded, as && alone joins them to it.
type Statement = { args: Word[]; words: (string | null)[]; redirects: Redirect[]; before: Set<number>; passed: Set<number> };
// Where a variable is used; quoted: in double quotes, where the shell splits nothing.
type Use = Ref & { from: number; to: number; quoted: boolean };
// The commands in order; what each variable is set to, null where unread; where a variable is used; the programs a variable names; at how
// many places a variable is set but for loops; and what each loop sets.
type Reading = { statements: Statement[]; sets: Map<string, Word[] | null>; uses: Use[]; programs: Word[]; assigned: Map<string, number>; loops: { name: string; words: Word[] }[] };

const UNREAD = new Error('a shell form this does not read');
const unread = (): never => { throw UNREAD; };
// The deepest nesting and the most commands it reads, so a long command costs little time and no stack.
const DEEPEST = 50;
const MOST_COMMANDS = 1000;
// The builtins and reserved words of bash, zsh, ksh and dash. Each but those below ends the reading as a command's name, as it may set a
// variable, define a command, change how the shell reads or start a form of its own.
export const NAMED = new Set(('- . : [ [[ ]] { } ! alarm alias always autoload bg bind bindkey break builtin bye caller case cd chdir command compadd comparguments compcall compctl compdescribe compfiles compgen compgroups complete compopt compound '
  + 'compquote compset comptags comptry compvalues continue coproc declare dirs disable disown do done echo echotc echoti elif else emulate enable end enum esac eval exec exit export false fc fg fi float for foreach function functions '
  + 'getln getopts global hash help hist history if in integer jobs kill let limit local log login logout mapfile nameref namespace newgrp nocorrect noglob popd print printf private pushd pushln pwd r read readarray readonly rehash repeat '
  + 'return sched select set setopt shift shopt source stop strftime suspend syserror sysopen sysread sysseek syswrite test then time times trap true ttyctl type typeset ulimit umask unalias unfunction unhash unlimit unset unsetopt until '
  + 'vared vmap vpath wait whence where which while zcompile zformat zle zmodload zparseopts zregexparse zselect zstat zstyle zsystem ztie zuntie').split(' '));
// Those that set nothing, whatever their words are.
const SETS_NOTHING = new Set([':', '[', 'break', 'continue', 'echo', 'exit', 'false', 'kill', 'pwd', 'return', 'test', 'true', 'type', 'umask', 'which']);
// A test's operators between two values.
const BINARY = /^(?:==?|!=|[<>]|-(?:eq|ne|lt|le|gt|ge|nt|ot|ef|a|o))$/;
// Variables a shell sets by itself or reads in a form of its own: what the command gives one says nothing about what it holds later.
const SHELLS_OWN = new Set(('_ aliases argv builtins cdpath commands dirstack fignore fpath funcstack functions histchars history historywords jobdirs jobstates jobtexts keymaps mailpath manpath match mbegin mend module_path modules nameddirs options '
  + 'parameters patchars path pipestatus prompt psvar reply reswords saliases galiases signals status termcap terminfo userdirs usergroups watch widgets zsh_eval_context zsh_scheduled_events '
  + 'ARGC ARGV0 CDPATH COLUMNS COMPREPLY CPUTYPE DIRSTACK EGID EPOCHREALTIME EPOCHSECONDS ERRNO EUID FIGNORE FPATH FUNCNAME FUNCNEST GID GROUPS HISTCHARS HISTCMD HISTSIZE HOME IFS KEYTIMEOUT LINENO LINES LISTMAX LOGCHECK MAILCHECK MAILPATH MANPATH '
  + 'MAPFILE MATCH MBEGIN MEND MODULE_PATH OLDPWD OPTARG OPTERR OPTIND PATH PIPESTATUS PPID PROMPT PROMPT2 PROMPT3 PROMPT4 PS1 PS2 PS3 PS4 PSVAR PWD RANDOM READLINE_LINE READLINE_POINT REPLY RPROMPT RPROMPT2 RPS1 RPS2 SAVEHIST SECONDS SHELLOPTS SHLVL '
  + 'SPROMPT SRANDOM TMOUT TRY_BLOCK_ERROR TRY_BLOCK_INTERRUPT TTYIDLE UID USERNAME WATCH').split(' '));
const shellsOwn = (name: string) => SHELLS_OWN.has(name) || /^(?:BASH|COMP|ZSH|KSH)_/.test(name);
const NAME = /^[A-Za-z_]\w*$/;
// The words that end the block each word opens.
const CLOSERS = new Map([['if', ['then']], ['then', ['elif', 'else', 'fi']], ['elif', ['then']], ['else', ['fi']], ['while', ['do']], ['until', ['do']], ['for', ['do']], ['do', ['done']], ['{', ['}']]]);
const OPENS_NEXT = new Set(['then', 'elif', 'else', 'do']);
const ENDS_BLOCK = new Set(['fi', 'done', '}']);
const textOf = (word: Word | undefined) => (word && word.pieces.every((p) => typeof p === 'string') ? word.pieces.join('') : null);
// Whether a cd to a folder, from cwd, surely succeeds.
export const enters = (cwd: string, home: string | undefined) => (to: string) => {
  const path = resolve(cwd, home !== undefined && /^~(?=\/|$)/.test(to) ? `${home}${to.slice(1)}` : to);
  try { accessSync(path, constants.X_OK); return !to.startsWith('-') && statSync(path).isDirectory(); } catch { return false; }
};

// block: the word that opened it. ran: what surely ran before this point in it. list: what ran in the current && and || list, true
// where nothing before it in the list can skip it. passed: the statements of that list an && follows. skipped: an || stands before, so
// nothing after it surely runs.
type Frame = { loop?: number; block: string; ran: Set<string>; list: Map<string, boolean>; passed: Set<number>; after: boolean; skipped: boolean };

// folder: whether a cd to a folder, as the command's first program, surely succeeds.
export function readShell(command: string, folder: (to: string) => boolean = () => false): Reading | null {
  // A line that goes on inside an operator or a name joins them.
  if (/[$&|<>;(){`]\\\n|\$\{?\w+\\\n|\0/.test(command)) return null;
  const reading: Reading = { statements: [], sets: new Map(), uses: [], programs: [], assigned: new Map(), loops: [] };
  const frames: Frame[] = [];
  let i = 0;
  // Whether a backtick ends the commands being read.
  let tick = false;
  let commands = 0;
  // The here-documents each list being read has opened and not read yet. Their bodies start at the next line, also where that line stands in an inner list.
  const waiting: Doc[][] = [];

  const open = (block: string) => {
    if (frames.length >= DEEPEST) unread();
    frames.push({ block, ran: new Set(), list: new Map(), passed: new Set(), after: false, skipped: false });
  };
  const loopOf = (name: string) => { const loop = frames.findLast((f) => f.loop !== undefined && reading.loops[f.loop]!.name === name)?.loop; return loop === undefined ? {} : { loop }; };
  const allRan = () => new Set(frames.flatMap((f) => [...f.ran, ...f.list.keys()]));
  const set = (name: string, value: Word | null, loop = false) => {
    // It decides how every later word splits.
    if (name === 'IFS') unread();
    if (!loop) reading.assigned.set(name, (reading.assigned.get(name) ?? 0) + 1);
    const was = reading.sets.get(name);
    reading.sets.set(name, value === null || was === null || shellsOwn(name) ? null : [...(was ?? []), value]);
  };
  // The list of the frame ends: what it surely ran counts from here on, unless it runs in the background.
  const endList = (frame: Frame, background = false) => {
    if (!background) for (const [what, always] of frame.list) if (always) frame.ran.add(what);
    Object.assign(frame, { list: new Map(), passed: new Set(), after: false, skipped: false });
  };

  // A $ or a backtick outside single quotes, at i; within: in double quotes or a here-document.
  function expansion(within: boolean): Piece {
    const rest = command.slice(i);
    if (rest.startsWith('`')) {
      const end = command.indexOf('`', i + 1);
      if (tick || end < 0 || command.slice(i, end).includes('\\')) unread();
      i++;
      list('`');
      // A shell ends it at the first backtick, whatever quotes stand around that one.
      return i === end + 1 ? null : unread();
    }
    if (rest.startsWith('$((')) {
      // A name in it is read as a sum of its own, which may set others.
      const sum = /^\$\(\([\d\s+*/%()<>-]*\)\)/.exec(rest);
      if (!sum) return unread();
      i += sum[0].length;
      return null;
    }
    if (rest.startsWith('$(')) {
      i += 2;
      list(')');
      return null;
    }
    const plain = /^\$(?:\{([A-Za-z_]\w*)(?::-([\w@%+=:,./-]*))?\}|([A-Za-z_]\w*))/.exec(rest);
    if (plain) {
      const name = (plain[1] ?? plain[3])!;
      const from = i;
      i += plain[0].length;
      // zsh reads $name[1] and $name:h as one expansion, and digits before < or > are a descriptor.
      if (plain[3] !== undefined && /^(?:\[|:[A-Za-z&])/.test(command.slice(i))) return null;
      if (plain[2] !== undefined && shellsOwn(name)) return null;
      const ref: Ref = { name, sure: allRan().has(`$${name}`), ...loopOf(name), ...(plain[2] === undefined ? {} : { fallback: plain[2] }) };
      if (plain[2] === undefined && !/[<>]/.test(command[i] ?? '')) reading.uses.push({ ...ref, from, to: i, quoted: within });
      return ref;
    }
    if (rest.startsWith('${')) {
      const other = /^\$\{#?[A-Za-z_]\w*(?:\[[@*\d]+\])?(?:[%#/^,][^{}$`'"\\]*|:\+[\w./-]*|:\d+(?::\d+)?)?\}/.exec(rest);
      if (!other) return unread();
      i += other[0].length;
      return null;
    }
    // $"text", and what zsh and old shells expand: $[1+2], $=name, $~name, $^name, $+name.
    if (/^\$["[=~^+]/.test(rest)) unread();
    i += /^\$[@*#?$!\d-]/.test(rest) ? 2 : 1;
    return /^\$[@*#?$!\d-]/.test(rest) ? null : '$';
  }

  // The word at i, or null where none starts there.
  function word(): Word | null {
    const start = i;
    // Where a word starts with it, a comment starts in its place.
    if (command[i] === '#') unread();
    const pieces: Piece[] = [];
    let bare = '';
    let plain = true;
    let quoted = false;
    let splits = false;
    let braced = false;
    const add = (piece: Piece) => { if (typeof piece === 'string' && typeof pieces.at(-1) === 'string') pieces.push(pieces.pop() + piece); else pieces.push(piece); };
    while (i < command.length) {
      const c = command[i]!;
      if (/[ \t\n;&|()]/.test(c) || (c === '`' && tick)) break;
      if (c === '\\' && command[i + 1] === '\n') { i += 2; continue; }
      if (/[<>'"\\$`]/.test(c)) plain = false;
      if (c === '<' || c === '>') {
        // <( and >( run commands and give a file's name.
        if (command[i + 1] !== '(') break;
        i += 2;
        list(')');
        add(null);
      } else if (c === "'" || (c === '$' && command[i + 1] === "'")) {
        const body = (c === '$' ? /^\$'(?:\\[\s\S]|[^'\\])*'/ : /^'[^']*'/).exec(command.slice(i))?.[0] ?? unread();
        i += body.length;
        add(c === '$' ? null : body.slice(1, -1));
        quoted = true;
      } else if (c === '"') {
        i++;
        add('');
        for (; command[i] !== '"'; ) {
          const d = command[i] ?? unread();
          if (d === '\\') {
            const next = command[i + 1] ?? unread();
            add('"\\$`'.includes(next) ? next : next === '\n' ? '' : `\\${next}`);
            i += 2;
          } else if (d === '$' || d === '`') add(command.startsWith("$'", i) || command.startsWith('$"', i) ? (i++, '$') : expansion(true));
          else { add(d); i++; }
        }
        i++;
        quoted = true;
      } else if (c === '\\') {
        add(command[i + 1] ?? unread());
        i += 2;
        quoted = true;
      } else if (c === '$' || c === '`') {
        add(expansion(false));
        splits = true;
      } else {
        add(c);
        braced ||= c === '{';
        if (plain) bare += c;
        i++;
      }
    }
    // The shell expands braces before variables: a value written between them would read as more words.
    if (braced) reading.uses = reading.uses.filter((use) => use.from < start);
    return i === start || (!pieces.length && !quoted) ? null : { from: start, to: i, pieces, bare, quoted, splits, braced };
  }

  // The bodies of the here-documents a row opened, from the row after it on.
  function bodies(docs: Doc[]) {
    for (const doc of docs.splice(0)) {
      const start = i;
      for (;;) {
        if (i >= command.length) unread();
        const at = i;
        const end = command.indexOf('\n', at) < 0 ? command.length : command.indexOf('\n', at);
        const row = command.slice(at, end);
        i = Math.min(end + 1, command.length);
        if ((doc.strip ? row.replace(/^\t+/, '') : row) === doc.delimiter) { Object.assign(doc, { body: command.slice(start, at), from: start }); i = end; break; }
        if (!doc.quoted && row.endsWith('\\')) unread();
      }
      if (doc.quoted) { if (command[i] === '\n') i++; continue; }
      // An unquoted body: the shell fills in its variables, whatever quotes stand around them.
      const next = i;
      const { length } = reading.uses;
      for (i = start; i < start + doc.body.length; ) {
        if (command[i] === '\\') i += 2;
        else if (command[i] === '`' || command.startsWith('$(', i)) unread();
        else if (command[i] === '$') expansion(true);
        else i++;
      }
      // A value written into the body could end it early.
      reading.uses.length = length;
      i = next;
      if (command[i] === '\n') i++;
    }
  }

  // The commands from i on, up to the character that ends them: ) or ` for a substitution or a subshell, nothing for the whole command.
  function list(until: '' | ')' | '`') {
    open(until);
    const depth = frames.length;
    const outer = tick;
    tick = until === '`';
    const docs: Doc[] = [];
    waiting.push(docs);
    // before: the operator before the command being read.
    let before = '';
    for (;;) {
      const frame = frames.at(-1)!;
      const { op, pipe, names, compound, sure, negated } = one(docs, before);
      // What the command did counts from here on, unless a pipe ran it in a shell of its own, or an || before it may have skipped it.
      if (!pipe && !frame.skipped && !compound && frames.at(-1) === frame) for (const what of names) if (!frame.list.get(what)) frame.list.set(what, !frame.after);
      const now = frames.at(-1)!;
      // An empty row after an operator that goes on ends nothing.
      if (op === '\n' && ['&&', '||', '|'].includes(before) && !names.length && !compound) continue;
      if (op === '&&') {
        now.after ||= !sure;
        if (!pipe && !now.skipped && !compound && !negated) for (const what of names) if (!what.startsWith('$')) now.passed.add(Number(what));
      } else if (op === '||') { now.skipped = true; now.passed.clear(); for (const [what, always] of now.list) if (!always) now.list.delete(what); }
      else if (op !== '|' && op !== 'open') endList(now, op === '&');
      if (op === until) {
        if (frames.length !== depth || docs.length) unread();
        frames.pop();
        waiting.pop();
        tick = outer;
        return;
      }
      if (['', ')', '`'].includes(op)) unread();
      before = op;
    }
  }

  // One simple command, or one opening or closing word of a block, and the operator after it. names: what it surely did, as $name for a
  // variable and its number for the statement; sure: whether it surely succeeds; negated: a ! turns its result around.
  function one(docs: Doc[], before: string): { op: string; pipe: boolean; names: string[]; compound: boolean; sure?: boolean; negated?: boolean } {
    if (++commands > MOST_COMMANDS) unread();
    const words: Word[] = [];
    const redirects: Redirect[] = [];
    const given: { name: string; value: Word | null }[] = [];
    // block: a closing word or a subshell, after which only redirections stand.
    let block = false;
    let test = false;
    let timed = false;
    let negated = false;
    const statement: Statement = { args: words, words: [], redirects, before: new Set([...allRan()].filter((k) => !k.startsWith('$')).map(Number)), passed: new Set(frames.flatMap((f) => [...f.passed])) };
    const finish = (op: string) => {
      const names: string[] = [];
      const pipe = op === '|' || before === '|';
      if (test) unread();
      if (block && (words.length || given.length)) unread();
      // A redirection that fails skips the assignment beside it.
      const steady = redirects.every((r) => r.to === '/dev/null');
      const assigned = words.length ? run(words, given.map((g) => g.name)) : given.map(({ name, value }) => { set(name, value); return `$${name}`; });
      if (steady) names.push(...assigned);
      if (words.length || redirects.length) {
        statement.words = words.map(textOf);
        reading.statements.push(statement);
        names.push(String(reading.statements.length - 1));
      }
      const [name, to] = statement.words;
      const sure = !negated && name === 'cd' && words.length === 2 && reading.statements[0] === statement && !redirects.length && !reading.sets.has('HOME') && typeof to === 'string' && (words[1]!.bare === to || !to.startsWith('~')) && folder(to);
      return { op, pipe, names, compound: block, sure, negated };
    };
    for (;;) {
      const c = command[i];
      if (c === undefined) return finish('');
      if (c === ' ' || c === '\t') { i++; continue; }
      if (c === '\\' && command[i + 1] === '\n') { i += 2; continue; }
      if (c === '#') { const end = command.indexOf('\n', i); i = end < 0 ? command.length : end; continue; }
      if (test && /^(?:&&|\|\||[<>])/.test(command.slice(i))) { i += /[<>]/.test(c) ? 1 : 2; continue; }
      const arrow = /^(?:&>>?|(\d*)(<<<|<<-?|<>|<&|>>|>&|>\||<(?!\()|>(?!\()))/.exec(command.slice(i));
      if (arrow) {
        i += arrow[0].length;
        const op = arrow[2] ?? '>';
        if (/^[!&|]/.test(command.slice(i))) unread();
        while (/[ \t]/.test(command[i] ?? '')) i++;
        const to = word() ?? unread();
        const text = textOf(to);
        if (/^<<-?$/.test(op)) {
          if (text === null || !/^[\w.-]+$/.test(text) || to.pieces.length !== 1) return unread();
          const doc: Doc = { delimiter: text, strip: op === '<<-', quoted: to.quoted, body: '', from: 0 };
          docs.push(doc);
          redirects.push({ fd: arrow[1] ?? '', op: '<<', to: null, word: to, doc });
        } else redirects.push({ fd: arrow[1] ?? '', op, to: text, word: to });
        continue;
      }
      const op = /^(?:&&|\|\||\|&|[;&|\n)])/.exec(command.slice(i))?.[0] ?? (tick && c === '`' ? c : undefined);
      if (op) {
        i += op.length;
        if ((op === ';' || op === '&') && /^[;&|!]/.test(command.slice(i))) unread();
        if (op === '\n') {
          if (waiting.some((outer) => outer !== docs && outer.length)) unread();
          bodies(docs);
        }
        return finish(op === '|&' ? '|' : op);
      }
      if (c === '(') {
        if (words.length || block || command[i + 1] === '(') unread();
        const array = given.at(-1);
        if (array && command[i - 1] !== '=') unread();
        if (array) array.value = null;
        i++;
        list(')');
        if (!array) block = true;
        continue;
      }
      const w = word() ?? unread();
      if (w.braced && /[<>]/.test(command[i] ?? '')) unread();
      const text = textOf(w);
      if (test) { if (text === ']]' && !w.quoted) { test = false; words.push(w); } else if (text === null ? w.pieces.some((p) => typeof p === 'string' && p.includes('=')) : /[\w\]]=|^-(?:eq|ne|lt|le|gt|ge|v|t)$/.test(text)) unread(); continue; }
      if (block) unread();
      if (!words.length) {
        if (!w.quoted && !given.length && text !== null) {
          if (text === '!') { negated = true; continue; }
          // time is a program of its own in some shells.
          if (text === 'time') { timed = true; continue; }
          const last = frames.at(-1)!;
          if (CLOSERS.get(last.block)?.includes(text)) {
            frames.pop();
            if (!OPENS_NEXT.has(text)) { block = true; continue; }
            open(text);
            if (last.block === 'for') Object.assign(frames.at(-1)!, { ran: last.ran, loop: last.loop });
            return { op: 'open', pipe: false, names: [], compound: true };
          }
          if (text === 'for') { loop(); return { op: ';', pipe: false, names: [], compound: true }; }
          if (OPENS_NEXT.has(text) || ENDS_BLOCK.has(text)) unread();
          if (CLOSERS.has(text)) {
            open(text);
            return { op: 'open', pipe: false, names: [], compound: true };
          }
          if (text === '[[') { test = true; words.push(w); continue; }
        }
        const assigned = /^([A-Za-z_]\w*)(\+?=|\[)/.exec(w.bare);
        if (assigned) {
          if (assigned[2] === '[' || timed) unread();
          given.push({ name: assigned[1]!, value: assigned[2] === '=' ? { ...w, splits: false, pieces: [(w.pieces[0] as string).slice(assigned[0].length), ...w.pieces.slice(1)] } : null });
          continue;
        }
      }
      words.push(w);
    }
  }

  // for name in words, up to the end of its row: the name holds each word in turn within the loop.
  function loop() {
    const blank = () => { while (/[ \t]/.test(command[i] ?? '')) i++; };
    blank();
    const name = textOf(word() ?? unread());
    blank();
    if (name === null || !NAME.test(name) || textOf(word() ?? unread()) !== 'in') return unread();
    const words: Word[] = [];
    // The inner of two loops leaves its last value to the outer one.
    if (loopOf(name).loop !== undefined) set(name, null);
    for (blank(); !/[;\n]/.test(command[i] ?? unread()); blank()) {
      words.push(word() ?? unread());
      set(name, words.at(-1)!, true);
    }
    if (command[i + 1] === ';' || !words.length || waiting.some((docs) => docs.length)) unread();
    i++;
    open('for');
    frames.at(-1)!.loop = reading.loops.push({ name, words }) - 1;
    frames.at(-1)!.list.set(`$${name}`, true);
    while (/[ \t\n]/.test(command[i] ?? '')) i++;
  }

  // Follows what a command's words do to variables; what it surely set.
  function run([program, ...args]: Word[], prefixed: string[]): string[] {
    const name = textOf(program);
    const texts = args.map(textOf);
    // An assignment before a command holds for that command alone, or longer before some builtins.
    for (const n of prefixed) if (n !== 'IFS' || name !== 'read') set(n, null);
    if (program!.braced) unread();
    if (name === null) {
      reading.programs.push(program!);
      return [];
    }
    // A name the shell may expand to another, a folder zsh may enter, or an option of the word before it.
    if (!/^(?:[:[]|\[\[|(?!-)[\w@%+,.~-]*\w)$/.test(name) && !/\/[^/]*[^/.]$/.test(name)) unread();
    if (!NAMED.has(name) || name === '[[') return [];
    // zsh reads a sum in the number these take, and a test one behind -t and -v, which a variable may hold.
    if (SETS_NOTHING.has(name)) return (/^(?:break|continue|exit|return)$/.test(name) ? texts.every((t) => /^\d+$/.test(t ?? '')) : !/^(?:\[|test)$/.test(name) || texts.every((t, k) => (t === null ? BINARY.test(texts[k + 1] ?? '') || texts[k + 1] === ')' || (k + (name === '[' ? 2 : 1) >= texts.length && (k > 0 || !args[k]!.splits)) : t !== '-t' && t !== '-v'))) ? [] : unread();
    if (args.some((w) => w.braced)) unread();
    const own = (n: string) => (NAME.test(n) ? n : unread());
    if (name === 'command' || name === 'exec') {
      // Another program, or command -v; not a builtin, which some shells run in another way behind these.
      if (args.length && !/^-[vV]$/.test(texts[0] ?? '') && (NAMED.has(texts[0] ?? '-') || !/^[\w./~]/.test(texts[0]!))) unread();
    } else if (name === 'read' || name === 'unset') {
      for (const t of texts) if (t !== (name === 'read' ? '-r' : '-v')) set(own(t ?? unread()), null);
    } else if ((name === 'export' || name === 'readonly') && program!.bare === name) {
      const done: string[] = [];
      for (const w of args) {
        const [first, ...tail] = w.pieces;
        const [, n = '', op, value = ''] = /^(\w+)(?:(\+?=)([\s\S]*))?$/.exec(typeof first === 'string' ? first : unread()) ?? [];
        if (!op) { if (tail.length) unread(); own(n); } else {
          // Some shells split what a variable gives here, unless it is a path of the session.
          set(own(n), op === '=' && !w.splits ? { ...w, pieces: [value, ...tail] } : null);
          if (w.splits && w.pieces.some((p) => p === null || (typeof p === 'object' && (p.fallback !== undefined || !['HOME', 'PATH'].includes(p.name) || reading.sets.has(p.name))))) unread();
          done.push(`$${n}`);
        }
      }
      return done;
    } else if (name === 'printf') {
      if (!/^(?:[^%-]|%(?:-?\d*[sbq]|%))(?:[^%]|%(?:-?\d*[sbq]|%))*$/.test(texts[0] ?? '-')) unread();
    } else if (name === 'wait') {
      if (args.some((w) => !/^"?\$!"?$/.test(command.slice(w.from, w.to)))) unread();
    } else if (name === 'cd' || name === 'pushd' || name === 'popd') for (const n of ['PWD', 'OLDPWD']) set(n, null);
    else if (name !== 'set' || !texts.every((t) => /^(?:[-+][euxvfC]*o?|pipefail|errexit|nounset|xtrace)$/.test(t ?? ''))) unread();
    return [];
  }

  try {
    list('');
  } catch (error) {
    if (error !== UNREAD) throw error;
    return null;
  }
  return reading;
}
