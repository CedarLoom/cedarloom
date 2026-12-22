// Reads the plain part of shell: the commands of a tool command in their order, the variables it sets, and whether they surely hold that
// where it uses them (known-values.mts, body-edit.mts). It knows simple commands, lists, pipes, if, while, for, { }, ( ),
// substitutions and here-documents; any other form, and any builtin that may set a variable in a way it does not follow, ends the
// reading, and every variable stays unread.

// What a word is made of: text as the shell gives it, a variable with whether it surely holds a value the command set (sure), or null
// for what only the shell can tell.
export type Ref = { name: string; fallback?: string; sure: boolean };
export type Piece = string | Ref | null;
// bare: the word's text up to its first quote or expansion. splits: the shell may split it into several words.
type Word = { pieces: Piece[]; bare: string; quoted: boolean; splits: boolean };
type Redirect = { op: string; to: string | null; doc?: Doc };
// ran: what surely ran before its command.
type Doc = { delimiter: string; strip: boolean; quoted: boolean; body: string; ran: Set<string> };
// The commands in order; what each variable is set to, null where unread; where a variable is used; and the programs a variable names.
// A simple command: its words without their quotes, null where the shell fills one in; before: the statements that surely ran before it.
type Statement = { words: (string | null)[]; redirects: Redirect[]; before: Set<number> };
type Use = Ref & { from: number; to: number };
type Reading = { statements: Statement[]; sets: Map<string, Word[] | null>; uses: Use[]; programs: Word[] };

const UNREAD = new Error('a shell form this does not read');
const unread = (): never => { throw UNREAD; };
// The deepest nesting and the most commands it reads, so a long command costs little time and no stack.
const DEEPEST = 50;
const MOST_COMMANDS = 1000;
// Words that end the reading as a command's name: they set variables, define commands, change how the shell reads, or start a form of their own.
const ENDS = new Set(['eval', '.', 'source', 'setopt', 'unsetopt', 'emulate', 'shopt', 'trap', 'alias', 'unalias', 'getopts', 'let', 'integer', 'float', 'mapfile', 'readarray', 'vared', 'zparseopts', 'zstyle', 'zmodload', 'zformat',
  'autoload', 'enable', 'disable', 'function', 'coproc', 'select', 'case', 'esac', 'repeat', 'foreach', 'end', 'fc', 'bind', 'complete', 'zle', 'sysread', 'zstat', 'strftime', 'ztie', 'private', 'nameref', 'declare', 'typeset', 'local', 'in']);
// Builtins that set the variables their words name, and those that run the command after them.
const DECLARES = new Set(['export', 'readonly']);
const PREFIXES = new Set(['command', 'builtin', 'exec', 'noglob', 'nocorrect']);
export const NAMED = new Set([...ENDS, ...DECLARES, ...PREFIXES, 'read', 'unset', 'printf', 'print', 'wait', 'cd', 'pushd', 'popd', 'set', 'time', '[[']);
// The words that end the block each word opens.
const CLOSERS = new Map([['if', ['then']], ['then', ['elif', 'else', 'fi']], ['elif', ['then']], ['else', ['fi']], ['while', ['do']], ['until', ['do']], ['for', ['do']], ['do', ['done']], ['{', ['}']]]);
const OPENS_NEXT = new Set(['then', 'elif', 'else', 'do']);
const ENDS_BLOCK = new Set(['fi', 'done', '}']);
const textOf = (word: Word | undefined) => (word && word.pieces.every((p) => typeof p === 'string') ? word.pieces.join('') : null);

// block: the word that opened it. ran: what surely ran before this point in it. list: what ran in the current && and || list, true
// where nothing before it in the list can skip it. skipped: an || stands before, so nothing after it surely runs.
type Frame = { block: string; ran: Set<string>; list: Map<string, boolean>; after: boolean; skipped: boolean };

export function readShell(command: string): Reading | null {
  // A line that goes on inside an operator or a name joins them.
  if (/[$&|<>;(){`]\\\n|\$\{?\w+\\\n|\0/.test(command)) return null;
  const reading: Reading = { statements: [], sets: new Map(), uses: [], programs: [] };
  const frames: Frame[] = [];
  let i = 0;
  // Whether a backtick ends the commands being read, and what had run where the here-document being read stands.
  let tick = false;
  let docRan: Set<string> | null = null;
  let commands = 0;

  const open = (block: string) => {
    if (frames.length >= DEEPEST) unread();
    frames.push({ block, ran: new Set(), list: new Map(), after: false, skipped: false });
  };
  const allRan = () => new Set(frames.flatMap((f) => [...f.ran, ...f.list.keys()]));
  const set = (name: string, value: Word | null) => {
    if (name === 'IFS') unread();
    const was = reading.sets.get(name);
    reading.sets.set(name, value === null || was === null ? null : [...(was ?? []), value]);
  };
  // The list of the frame ends: what it surely ran counts from here on, unless it runs in the background.
  const endList = (frame: Frame, background = false) => {
    if (!background) for (const [what, always] of frame.list) if (always) frame.ran.add(what);
    Object.assign(frame, { list: new Map(), after: false, skipped: false });
  };

  // A $ or a backtick outside single quotes, at i.
  function expansion(): Piece {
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
      const sum = /^\$\(\(([\w\s$+*/%(),:?<>!&|~^-]*?)\)\)/.exec(rest);
      if (!sum || /\+\+|--/.test(sum[1]!)) return unread();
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
      const ref: Ref = { name, sure: (docRan ?? allRan()).has(`$${name}`), ...(plain[2] === undefined ? {} : { fallback: plain[2] }) };
      if (plain[2] === undefined && !/[<>]/.test(command[i] ?? '')) reading.uses.push({ ...ref, from, to: i });
      return ref;
    }
    if (rest.startsWith('${')) {
      const other = /^\$\{#?[A-Za-z_]\w*(?:\[[@*\d]+\])?(?:[%#/^,@:][^{}$`'"\\=]*)?\}/.exec(rest);
      if (!other) return unread();
      i += other[0].length;
      return null;
    }
    if (rest.startsWith('$"')) unread();
    i += /^\$[@*#?$!\d-]/.test(rest) ? 2 : 1;
    return /^\$[@*#?$!\d-]/.test(rest) ? null : '$';
  }

  // The word at i, or null where none starts there.
  function word(): Word | null {
    const start = i;
    const pieces: Piece[] = [];
    let bare = '';
    let plain = true;
    let quoted = false;
    let splits = false;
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
          } else if (d === '$' || d === '`') add(command.startsWith("$'", i) || command.startsWith('$"', i) ? (i++, '$') : expansion());
          else { add(d); i++; }
        }
        i++;
        quoted = true;
      } else if (c === '\\') {
        add(command[i + 1] ?? unread());
        i += 2;
        quoted = true;
      } else if (c === '$' || c === '`') {
        add(expansion());
        splits = true;
      } else {
        add(c);
        if (plain) bare += c;
        i++;
      }
    }
    return i === start || (!pieces.length && !quoted) ? null : { pieces, bare, quoted, splits };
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
        if ((doc.strip ? row.replace(/^\t+/, '') : row) === doc.delimiter) { doc.body = command.slice(start, at); i = end; break; }
        if (!doc.quoted && row.endsWith('\\')) unread();
      }
      if (doc.quoted) { if (command[i] === '\n') i++; continue; }
      // An unquoted body: the shell fills in its variables, whatever quotes stand around them.
      const next = i;
      docRan = doc.ran;
      for (i = start; i < start + doc.body.length; ) {
        if (command[i] === '\\') i += 2;
        else if (command[i] === '`' || command.startsWith('$(', i)) unread();
        else if (command[i] === '$') expansion();
        else i++;
      }
      docRan = null;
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
    // before: the operator before the command being read.
    let before = '';
    for (;;) {
      const frame = frames.at(-1)!;
      const { op, pipe, names, compound, moves } = one(docs, before);
      // What the command did counts from here on, unless a pipe ran it in a shell of its own, or an || before it may have skipped it.
      if (!pipe && !frame.skipped && !compound && frames.at(-1) === frame) for (const what of names) if (!frame.list.get(what)) frame.list.set(what, !frame.after);
      const now = frames.at(-1)!;
      // An empty row after an operator that goes on ends nothing.
      if (op === '\n' && ['&&', '||', '|'].includes(before) && !names.length && !compound) continue;
      // A cd that fails leaves a variable set after it empty, as each tool command starts a shell of its own: what follows still counts.
      if (op === '&&') now.after ||= !moves;
      else if (op === '||') { now.skipped = true; for (const [what, always] of now.list) if (!always) now.list.delete(what); }
      else if (op !== '|' && op !== 'open') endList(now, op === '&');
      if (op === until) {
        if (frames.length !== depth || docs.length) unread();
        frames.pop();
        tick = outer;
        return;
      }
      if (['', ')', '`'].includes(op)) unread();
      before = op;
    }
  }

  // One simple command, or one opening or closing word of a block, and the operator after it. names: what it surely did, as $name for a
  // variable and its number for the statement.
  function one(docs: Doc[], before: string): { op: string; pipe: boolean; names: string[]; compound: boolean; moves?: boolean } {
    if (++commands > MOST_COMMANDS) unread();
    const words: Word[] = [];
    const redirects: Redirect[] = [];
    const given: { name: string; value: Word | null }[] = [];
    // block: a closing word or a subshell, after which only redirections stand.
    let block = false;
    let test = false;
    let timed = false;
    const statement: Statement = { words: [], redirects, before: new Set([...allRan()].filter((k) => !k.startsWith('$')).map(Number)) };
    const finish = (op: string) => {
      const names: string[] = [];
      const pipe = op === '|' || before === '|';
      if (test) unread();
      if (block && (words.length || given.length)) unread();
      if (words.length) names.push(...run(words, given.map((g) => g.name)));
      else for (const { name, value } of given) { set(name, value); names.push(`$${name}`); }
      if (words.length || redirects.length) {
        statement.words = words.map(textOf);
        reading.statements.push(statement);
        names.push(String(reading.statements.length - 1));
      }
      return { op, pipe, names, compound: block, moves: textOf(words[0]) === 'cd' };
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
          const doc: Doc = { delimiter: text, strip: op === '<<-', quoted: to.quoted, body: '', ran: allRan() };
          docs.push(doc);
          redirects.push({ op: '<<', to: null, doc });
        } else redirects.push({ op, to: text });
        continue;
      }
      const op = /^(?:&&|\|\||\|&|[;&|\n)])/.exec(command.slice(i))?.[0] ?? (tick && c === '`' ? c : undefined);
      if (op) {
        i += op.length;
        if ((op === ';' || op === '&') && /^[;&|!]/.test(command.slice(i))) unread();
        if (op === '\n') bodies(docs);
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
      if (/^\{\w+\}$/.test(w.bare) && /[<>]/.test(command[i] ?? '')) unread();
      const text = textOf(w);
      if (test) { if (text === ']]') { test = false; words.push(w); } else if (text === null ? w.pieces.some((p) => typeof p === 'string' && p.includes('=')) : /[\w\]]=/.test(text)) unread(); continue; }
      if (block) unread();
      if (!words.length) {
        if (!w.quoted && !given.length && text !== null) {
          if (text === '!') continue;
          // time is a program of its own in some shells.
          if (text === 'time') { timed = true; continue; }
          const last = frames.at(-1)!;
          if (CLOSERS.get(last.block)?.includes(text)) {
            frames.pop();
            if (!OPENS_NEXT.has(text)) { block = true; continue; }
            open(text);
            if (last.block === 'for') frames.at(-1)!.ran = last.ran;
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
    if (name === null || !/^[A-Za-z_]\w*$/.test(name) || textOf(word() ?? unread()) !== 'in') return unread();
    let some = false;
    for (blank(); !/[;\n]/.test(command[i] ?? unread()); blank()) {
      set(name, word() ?? unread());
      some = true;
    }
    if (command[i + 1] === ';' || !some) unread();
    i++;
    open('for');
    frames.at(-1)!.list.set(`$${name}`, true);
    while (/[ \t\n]/.test(command[i] ?? '')) i++;
  }

  // Follows what a command's words do to variables; what it surely set.
  function run(all: Word[], prefixed: string[]): string[] {
    let words = all;
    while (PREFIXES.has(textOf(words[0]) ?? '')) {
      words = words.slice(1);
      if (/^-[vV]$/.test(textOf(words[0]) ?? '')) return [];
      if (words[0] && (textOf(words[0]) ?? '-').startsWith('-')) unread();
    }
    if (!words.length) return [];
    const name = textOf(words[0]);
    const args = words.slice(1);
    const texts = args.map(textOf);
    // An assignment before a command holds for that command alone, or longer before some builtins.
    for (const n of prefixed) if (n !== 'IFS' || name !== 'read') set(n, null);
    if (name === null) {
      reading.programs.push(words[0]!);
      return [];
    }
    if (ENDS.has(name)) unread();
    if (name === 'read' || name === 'unset') {
      for (const t of texts) { const n = /^[A-Za-z_]\w*/.exec(t ?? unread())?.[0]; if (n) set(n, null); }
      set('REPLY', null);
    } else if (DECLARES.has(name)) {
      const done: string[] = [];
      for (const w of args) {
        const [first, ...tail] = w.pieces;
        const m = /^([A-Za-z_]\w*)(?:(\+?=)([\s\S]*))?$/.exec(typeof first === 'string' ? first : unread());
        if (!m || (!m[2] && tail.length)) return unread();
        if (m[2] === '=') { set(m[1]!, { ...w, pieces: [m[3]!, ...tail] }); done.push(`$${m[1]!}`); }
        else if (m[2]) set(m[1]!, null);
      }
      // Behind command or builtin, some shells run another program.
      return words === all ? done : [];
    } else if (name === 'printf' || name === 'print' || name === 'wait') {
      if (args.length && (typeof args[0]!.pieces[0] !== 'string' || texts.some((t) => /^-[A-Za-z]*[vp]/.test(t ?? '')))) unread();
    } else if (name === 'cd' || name === 'pushd' || name === 'popd') for (const n of ['PWD', 'OLDPWD']) set(n, null);
    else if (name === 'set' && !texts.every((t) => /^(?:[-+][euxvfC]*o?|pipefail|errexit|nounset|xtrace)$/.test(t ?? ''))) unread();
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
