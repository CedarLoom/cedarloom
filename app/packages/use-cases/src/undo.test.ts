import {
  chmodSync,
  linkSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { apply, type Boundary } from './apply.ts';
import {
  begin,
  crash,
  create,
  failAt,
  foldsCase,
  fresh,
  hash,
  listing,
  project,
  recovered,
  refusedAt,
  release,
  remove,
  replace,
  request,
  change,
  changes,
  store,
  storeWith,
  text,
  thrownBy,
  undone,
} from './test-fixtures.ts';
import type { ChangeStore } from './store.ts';
import { undo } from './undo.ts';

describe('undo stops a change', () => {
  it('names an undo it stops with what the recovery before its plan settled', () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const held = store(state, 'r1', 'r0', 'u1');
    apply(held, request(root, [replace('.claude/b.md', 'old\n', 'new\n')]));
    begin(held, root, '.claude/a.md');
    writeFileSync(join(root, '.claude/.a.md.cedarloom-r0-0'), 'a\n');
    expect(thrownBy(() => undo(held, { root, change: 'r1' }, failAt('linked', 0)))).toMatchObject({
      change: 'u1',
      findings: [recovered('.claude/a.md', 'r0'), recovered('.claude/b.md', 'u1')],
    });
  });
});

describe('recovery of a step that changed its path, then edited', () => {
  it('settles a create killed after linked, so undo refuses the edited file', async () => {
    const { root, state } = project();
    await crash(state, request(root, [create('.claude/a.md', 'a\n')]), 'linked', 0);
    writeFileSync(join(root, '.claude/a.md'), 'mine\n');
    expect(undo(store(state, 'u1'), { root, change: 'r1' })).toMatchObject({
      refusal: { code: 'undo.file-changed', params: { path: '.claude/a.md' } },
      findings: [recovered('.claude/a.md')],
    });
    expect([change(state, 'r1'), text(join(root, '.claude/a.md'))]).toEqual([
      { status: 'interrupted', steps: ['settled'] },
      'mine\n',
    ]);
  }, 20_000);
});

describe('undo', () => {
  it('restores each file to its text from before the change, newest step first, as a change of its own', () => {
    const { root, state } = project({ '.claude/b.md': 'old\n', '.claude/c.md': 'gone\n' });
    const held = store(state, 'r1', 'u1');
    const plan = [
      create('.claude/a.md', 'a\n'),
      replace('.claude/b.md', 'old\n', 'v2\n'),
      replace('.claude/b.md', 'v2\n', 'new\n'),
      remove('.claude/c.md', 'gone\n'),
    ];
    expect(apply(held, request(root, plan)).refusal).toBeNull();
    const result = undo(held, { root, change: 'r1' });
    expect([result.change, result.refusal, result.findings]).toEqual(['u1', null, []]);
    expect(result.plan?.operations.map(({ kind, path }) => `${kind} ${path}`)).toEqual([
      'create .claude/c.md',
      'replace .claude/b.md',
      'replace .claude/b.md',
      'delete .claude/a.md',
    ]);
    expect(listing(root)).toEqual(['b.md', 'c.md']);
    expect([text(join(root, '.claude/b.md')), text(join(root, '.claude/c.md'))]).toEqual(['old\n', 'gone\n']);
    expect(change(state, 'u1')).toEqual({ status: 'done', steps: ['done', 'done', 'done', 'done'] });
    expect(undone(state, 'r1')).toBe('u1');
  });

  it('undo refuses a file changed after the change, and restores nothing', () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [replace('.claude/b.md', 'old\n', 'new\n'), create('.claude/a.md', 'a\n')]));
    writeFileSync(join(root, '.claude/b.md'), 'theirs\n');
    expect(undo(held, { root, change: 'r1' })).toEqual({
      ...refusedAt('undo.file-changed', '.claude/b.md'),
      plan: null,
    });
    expect([listing(root), text(join(root, '.claude/b.md'))]).toEqual([['a.md', 'b.md'], 'theirs\n']);
    expect(changes(state)).toEqual(['done']);
  });

  it.each([
    ['undo.backup-missing', 'is missing', (backup: string) => rmSync(backup)],
    ['undo.backup-changed', 'changed', (backup: string) => writeFileSync(backup, 'other\n')],
    ['undo.backup-changed', 'grew past 16 MiB', (backup: string) => truncateSync(backup, 16 * 1024 * 1024 + 1)],
  ] as const)('undo refuses with %s when the backup %s', (code, _, spoil) => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [replace('.claude/b.md', 'old\n', 'new\n')]));
    spoil(join(state, 'backups/r1/0'));
    expect(undo(held, { root, change: 'r1' }).refusal).toEqual({ code, params: { path: '.claude/b.md' } });
    expect(text(join(root, '.claude/b.md'))).toBe('new\n');
  });
});

describe('undo restores a name Windows does not allow', () => {
  // Windows refuses to create the file the test starts from.
  it.skipIf(process.platform === 'win32')('undoes the delete of a file whose name Windows does not allow', () => {
    const { root, state } = project({ '.claude/a?b.md': 'a\n' });
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [remove('.claude/a?b.md', 'a\n')]));
    expect(undo(held, { root, change: 'r1' })).toMatchObject({ change: 'u1', refusal: null });
    expect(listing(root)).toEqual(['a?b.md']);
  });
});

describe('undo refuses', () => {
  it('undo refuses a file a failed step of the change left changed', () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const held = store(state, 'r1', 'u1');
    const race = (boundary: Boundary, position: number): void => {
      if (boundary === 'set-aside' && position === 1) writeFileSync(join(root, '.claude/b.md'), 'theirs\n');
    };
    apply(held, request(root, [create('.claude/a.md', 'a\n'), replace('.claude/b.md', 'old\n', 'new\n')]), race);
    expect(change(state, 'r1')).toEqual({ status: 'failed', steps: ['done', 'failed'] });
    expect(undo(held, { root, change: 'r1' }).refusal).toEqual({
      code: 'undo.file-changed',
      params: { path: '.claude/b.md' },
    });
    expect(listing(root)).toEqual(['a.md', 'b.md']);
  }, 20_000);

  it('refuses a change id the store does not have as no change', () => {
    const { root, state } = project();
    const held = store(state);
    apply(held, request(root, [create('.claude/a.md', 'a\n')]));
    expect(undo(held, { root, change: 'r9' }).refusal).toEqual({ code: 'change.not-found', params: { change: 'r9' } });
  });

  it('refuses a link on the way of a file the change wrote, also when nothing is left to restore', () => {
    const { root, state } = project();
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [create('.claude/skills/a.md', 'a\n')]));
    renameSync(join(root, '.claude/skills'), join(root, '.claude/moved'));
    symlinkSync(fresh(), join(root, '.claude/skills'), 'junction');
    expect(undo(held, { root, change: 'r1' }).refusal).toEqual({
      code: 'plan.symlink',
      params: { path: '.claude/skills' },
    });
  });
});

describe('undo below a folder the app may not enter', () => {
  // A folder mode keeps neither root nor any process on Windows out.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'refuses a file of the chain below a folder the app may not enter with plan.folder-denied',
    () => {
      const { root, state } = project({ '.claude/b.md': 'old\n' });
      const held = store(state, 'r1', 'u1', 'u2', 'u3');
      apply(held, request(root, [create('.claude/s/a.md', 'a\n'), replace('.claude/b.md', 'old\n', 'new\n')]));
      rmSync(join(root, '.claude/s/a.md'));
      writeFileSync(join(root, '.claude/s/mine.md'), 'mine\n');
      expect(undo(held, { root, change: 'r1' }).refusal).toBeNull();
      expect(undo(held, { root, change: 'u1' }).refusal).toBeNull();
      const folder = join(root, '.claude/s');
      chmodSync(folder, 0o600);
      try {
        expect(undo(held, { root, change: 'u2' }).refusal).toEqual({
          code: 'plan.folder-denied',
          params: { path: '.claude/s/a.md', denied: '.claude/s' },
        });
      } finally {
        chmodSync(folder, 0o700);
      }
    },
  );
});

describe('undo of an undo', () => {
  it('restores the change result, and refuses a change that is not in effect', () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const held = store(state, 'r1', 'u1', 'u2', 'u3');
    apply(held, request(root, [create('.claude/a.md', 'a\n'), replace('.claude/b.md', 'old\n', 'new\n')]));
    expect(undo(held, { root, change: 'r1' }).change).toBe('u1');
    expect(undo(held, { root, change: 'r1' }).refusal).toEqual({
      code: 'change.already-undone',
      params: { change: 'r1', by: 'u1' },
    });
    expect(undo(held, { root, change: 'u1' }).change).toBe('u2');
    expect([text(join(root, '.claude/a.md')), text(join(root, '.claude/b.md'))]).toEqual(['a\n', 'new\n']);
    expect(undo(held, { root, change: 'u1' }).refusal).toEqual({
      code: 'change.already-undone',
      params: { change: 'u1', by: 'u2' },
    });
    expect(undo(held, { root, change: 'r1' }).change).toBe('u3');
    expect([listing(root), text(join(root, '.claude/b.md'))]).toEqual([['b.md'], 'old\n']);
  });

  it('an undo that fails midway can be undone, and a file it never reached is left alone', () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const held = store(state, 'r1', 'u1', 'u2');
    apply(held, request(root, [create('.claude/a.md', 'a\n'), replace('.claude/b.md', 'old\n', 'new\n')]));
    const edit = (boundary: Boundary, position: number): void => {
      if (boundary === 'written' && position === 0) writeFileSync(join(root, '.claude/a.md'), 'theirs\n');
    };
    expect(undo(held, { root, change: 'r1' }, edit).refusal).toEqual({
      code: 'plan.file-changed',
      params: { path: '.claude/a.md' },
    });
    expect([change(state, 'u1'), undone(state, 'r1')]).toEqual([
      { status: 'failed', steps: ['done', 'untouched'] },
      null,
    ]);
    expect(undo(held, { root, change: 'u1' }).change).toBe('u2');
    expect([text(join(root, '.claude/a.md')), text(join(root, '.claude/b.md'))]).toEqual(['theirs\n', 'new\n']);
  });

  it('waits for a step recovery left unsettled while a link is on its way', () => {
    const { root, state } = project();
    const held = store(state);
    begin(held, root, '.claude/skills/a.md');
    symlinkSync(fresh(), join(root, '.claude/skills'), 'junction');
    expect(undo(held, { root, change: 'r1' }).refusal).toEqual({
      code: 'apply.unsettled',
      params: { change: 'r1', path: '.claude/skills/a.md' },
    });
  });
});

// r1 replaces old with new, then each id is undone in turn; `!` marks an undo stopped after its write.
const undos = (ids: readonly string[]) => {
  const { root, state } = project({ '.claude/b.md': 'old\n' });
  const held = store(state, 'r1', 'u1', 'u2', 'u3', 'u4', 'u5', 'u6');
  apply(held, request(root, [replace('.claude/b.md', 'old\n', 'new\n')]));
  for (const id of ids) {
    if (!id.endsWith('!')) expect(undo(held, { root, change: id }).refusal).toBeNull();
    else expect(() => undo(held, { root, change: id.slice(0, -1) }, failAt('linked', 0))).toThrow('disk gone');
  }
  return { root, held, file: () => text(join(root, '.claude/b.md')) };
};

describe('undo of a replaced undo', () => {
  // Each undo before the last one runs; the last one would leave r1 counted as in effect, or not, against its file.
  it.each([
    [['r1', 'u1', 'r1'], 'old\n', 'change.already-undone'],
    [['r1', 'u1', 'r1', 'u3'], 'new\n', 'undo.replaced'],
  ] as const)('refuses to undo u2 after the undos of %j: u3 replaced u1 as the undo of r1', (before, left, code) => {
    const { root, held, file } = undos(before);
    expect(undo(held, { root, change: 'u2' }).refusal).toEqual({ code, params: { change: 'r1', by: 'u3' } });
    expect(file()).toBe(left);
  });

  it('refuses to undo an interrupted undo once a newer undo of the change is recorded', () => {
    const { root, held, file } = undos(['r1!', 'r1']);
    expect(undo(held, { root, change: 'u1' }).refusal).toEqual({
      code: 'change.already-undone',
      params: { change: 'r1', by: 'u2' },
    });
    expect(file()).toBe('old\n');
  });

  it('refuses to bring back an undo that restored nothing once the file holds the change result again', () => {
    const { root, held, file } = undos(['r1!', 'r1', 'u2', 'u1']);
    expect(file()).toBe('new\n');
    expect(undo(held, { root, change: 'u3' }).refusal).toEqual({
      code: 'undo.result-kept',
      params: { path: '.claude/b.md', change: 'r1' },
    });
    expect(undo(held, { root, change: 'r1' })).toMatchObject({ change: 'u5', refusal: null });
    expect(file()).toBe('old\n');
  });

  it('undoes a stopped undo of an undo once the undo that restored nothing after it is undone', () => {
    const { root, held, file } = undos(['r1', 'u1', 'u2!', 'r1', 'u4']);
    expect(file()).toBe('old\n');
    expect(undo(held, { root, change: 'u3' })).toMatchObject({ change: 'u6', refusal: null });
    expect(file()).toBe('new\n');
  });
});

describe('undo of a replaced undo on two files', () => {
  it('undoes the undo of an undo while a stopped undo of r1 holds the file', () => {
    const { root, held, file } = undos(['r1', 'u1!', 'u1', 'r1!', 'u3']);
    expect(file()).toBe('old\n');
    expect(undo(held, { root, change: 'u5' })).toMatchObject({ change: 'u6', refusal: null });
    expect(file()).toBe('old\n');
  });

  // r1 replaces a.md and b.md. b.md is put back first, so the next undo of r1 and the undo of that one write a.md only.
  it.each([
    ['an undo of r1 stopped after its first write', true, ['r1', 'u2', 'u3'], 'u4'],
    ['the user', false, ['r1', 'u1', 'u2'], 'u3'],
  ] as const)('restores a.md and keeps a later edit of b.md, which %s put back', (_, stopped, ids, last) => {
    const { root, state } = project({ '.claude/a.md': 'a0\n', '.claude/b.md': 'b0\n' });
    const held = store(state, 'r1', 'u1', 'u2', 'u3', 'u4');
    apply(held, request(root, [replace('.claude/a.md', 'a0\n', 'a1\n'), replace('.claude/b.md', 'b0\n', 'b1\n')]));
    if (stopped) expect(() => undo(held, { root, change: 'r1' }, failAt('linked', 0))).toThrow('disk gone');
    else writeFileSync(join(root, '.claude/b.md'), 'b0\n');
    for (const id of ids.slice(0, 2)) expect(undo(held, { root, change: id }).refusal).toBeNull();
    expect(text(join(root, '.claude/a.md'))).toBe('a1\n');
    writeFileSync(join(root, '.claude/b.md'), 'mine\n');
    expect(undo(held, { root, change: ids[2] })).toMatchObject({ change: last, refusal: null });
    expect([text(join(root, '.claude/a.md')), text(join(root, '.claude/b.md'))]).toEqual(['a0\n', 'mine\n']);
  });
});

// A create step as the store records it.
const created = (path: string, after: string) =>
  ({ kind: 'create', path, beforeHash: null, afterHash: hash(after), entries: null }) as const;

// A done change of create steps, as the store records it, whatever the files hold.
const recorded = (held: ChangeStore, root: string, steps: [string, string][]): void => {
  const operations = steps.map(([path, after]) => created(path, after));
  const begun = held.begin({ ...request(root, []).change, planHash: 'a'.repeat(64), operations });
  if (!begun.ok) throw new Error(begun.refusal.code);
  for (const position of operations.keys()) held.settle(begun.value, position, 'done');
  held.finish(begun.value, 'done');
};

describe('undo matches files and changes as apply and the store do', () => {
  // A volume that tells the two names apart never has apply chain them as one file.
  it.skipIf(!foldsCase())('undoes two steps on one file named in two letter cases', () => {
    const { root, state } = project();
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [create('.claude/a.md', 'a\n'), replace('.claude/A.md', 'a\n', 'b\n')]));
    expect(undo(held, { root, change: 'r1' }).change).toBe('u1');
    expect(listing(root)).toEqual([]);
  });

  it('names the newest undo by the order it was recorded in, also when the clock went back', () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const starts = new Map([
      ['r1', '2026-11-18T22:00:10.000Z'],
      ['u1', '2026-11-18T22:00:20.000Z'],
      ['u2', '2026-11-18T22:00:30.000Z'],
      ['u3', '2026-11-18T22:00:15.000Z'],
    ]);
    const ids = [...starts.keys()];
    let last = '';
    const clock = { now: () => new Date(starts.get(last) ?? 0), newChangeId: () => (last = ids.shift() ?? '') };
    const held = storeWith(state, clock);
    apply(held, request(root, [replace('.claude/b.md', 'old\n', 'new\n')]));
    expect(['r1', 'u1', 'r1'].map((id) => undo(held, { root, change: id }).change)).toEqual(['u1', 'u2', 'u3']);
    expect(undo(held, { root, change: 'r1' }).refusal).toEqual({
      code: 'change.already-undone',
      params: { change: 'r1', by: 'u3' },
    });
  });
});

describe('undo of names that share one spelling key', () => {
  it.for([
    ['two files', 'dotless\n', false],
    ['two hard-linked names of one file', 'i\n', true],
  ] as const)(
    'refuses to undo %s that share one spelling key with plan.spelling-clash',
    ([, dotless, linked], context) => {
      const { root, state } = project({ '.claude/i.md': 'i\n', '.claude/ı.md': dotless });
      // A volume that reads i.md and the dotless ı.md as one file never holds both.
      if (listing(root).length !== 2) context.skip();
      if (linked) {
        rmSync(join(root, '.claude/ı.md'));
        linkSync(join(root, '.claude/i.md'), join(root, '.claude/ı.md'));
      }
      const held = store(state, 'r1', 'u1');
      recorded(held, root, [
        ['.claude/i.md', 'i\n'],
        ['.claude/ı.md', dotless],
      ]);
      expect(undo(held, { root, change: 'r1' }).refusal).toEqual({
        code: 'plan.spelling-clash',
        params: { path: '.claude/i.md', other: '.claude/ı.md' },
      });
      expect([listing(root), undone(state, 'r1')]).toEqual([['i.md', 'ı.md'], null]);
    },
  );
});

describe('undo of a chain on one file', () => {
  it('undoes a change again after its undo stopped between two steps on one file', () => {
    const { root, state } = project({ '.claude/b.md': 'A\n' });
    const held = store(state, 'r1', 'u1', 'u2');
    const plan = [
      replace('.claude/b.md', 'A\n', 'B\n'),
      replace('.claude/b.md', 'B\n', 'C\n'),
      replace('.claude/b.md', 'C\n', 'D\n'),
    ];
    apply(held, request(root, plan));
    expect(() => undo(held, { root, change: 'r1' }, failAt('written', 1))).toThrow('disk gone');
    expect(text(join(root, '.claude/b.md'))).toBe('B\n');
    expect(undo(held, { root, change: 'r1' })).toMatchObject({ change: 'u2', refusal: null });
    expect(text(join(root, '.claude/b.md'))).toBe('A\n');
  });

  it('restores nothing for a file the change created and deleted, also without its backup', () => {
    const { root, state } = project();
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [create('.claude/a.md', 'a\n'), remove('.claude/a.md', 'a\n')]));
    rmSync(join(state, 'backups/r1/1'));
    expect(undo(held, { root, change: 'r1' })).toMatchObject({ change: 'u1', refusal: null });
    expect(listing(root)).toEqual([]);
  });

  it('deletes a file the change created, deleted and created again, also without the backup of the delete', () => {
    const { root, state } = project();
    const held = store(state, 'r1', 'u1');
    apply(
      held,
      request(root, [create('.claude/a.md', 'a\n'), remove('.claude/a.md', 'a\n'), create('.claude/a.md', 'a\n')]),
    );
    rmSync(join(state, 'backups/r1/1'));
    const done = undo(held, { root, change: 'r1' });
    expect(done).toMatchObject({ change: 'u1', refusal: null });
    expect(done.plan?.operations.map((op) => op.kind)).toEqual(['delete']);
    expect(listing(root)).toEqual([]);
  });
});

describe('recovery of an undo', () => {
  it.each([
    ['temp-written', 'untouched'],
    ['set-aside', 'untouched'],
    ['linked', 'settled'],
    ['written', 'settled'],
  ] as const)(
    'settles an undo killed after %s like any change, and its undo leaves the change result',
    async (boundary, ended) => {
      const { root, state } = project({ '.claude/b.md': 'old\n' });
      const first = store(state);
      apply(first, request(root, [replace('.claude/b.md', 'old\n', 'new\n')]));
      release(first);
      await crash(state, { root, change: 'r1' }, boundary, 0);
      const result = undo(store(state, 'u2'), { root, change: 'u1' });
      expect([result.change, result.refusal, result.findings]).toEqual(['u2', null, [recovered('.claude/b.md', 'u1')]]);
      expect([change(state, 'u1'), undone(state, 'u1')]).toEqual([{ status: 'interrupted', steps: [ended] }, 'u2']);
      expect([listing(root), text(join(root, '.claude/b.md'))]).toEqual([['b.md'], 'new\n']);
    },
    20_000,
  );

  it('undoes an interrupted change once recovery settled it', async () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const plan = request(root, [create('.claude/a.md', 'a\n'), replace('.claude/b.md', 'old\n', 'new\n')]);
    await crash(state, plan, 'linked', 1);
    const result = undo(store(state, 'u1'), { root, change: 'r1' });
    expect([result.change, result.refusal, result.findings]).toEqual(['u1', null, [recovered('.claude/b.md')]]);
    expect([listing(root), text(join(root, '.claude/b.md'))]).toEqual([['b.md'], 'old\n']);
  }, 20_000);
});

describe('undo of a step that wrote nothing', () => {
  it('skips a step killed between its journal entry and its write, so a later edit of its file stays', async () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const plan = request(root, [create('.claude/a.md', 'a\n'), replace('.claude/b.md', 'old\n', 'new\n')]);
    await crash(state, plan, 'temp-written', 1);
    const held = store(state, 'u1');
    expect(apply(held, request(root, [])).findings).toEqual([recovered('.claude/b.md')]);
    writeFileSync(join(root, '.claude/b.md'), 'theirs\n');
    expect(undo(held, { root, change: 'r1' })).toMatchObject({ change: 'u1', refusal: null });
    expect([listing(root), text(join(root, '.claude/b.md'))]).toEqual([['b.md'], 'theirs\n']);
  }, 20_000);

  it('skips a step that stopped at a file another process wrote before the old one was set aside', () => {
    const { root, state } = project({ '.claude/b.md': 'old\n' });
    const held = store(state, 'r1', 'u1');
    const race = (boundary: Boundary, position: number): void => {
      if (boundary === 'temp-written' && position === 1) writeFileSync(join(root, '.claude/b.md'), 'theirs\n');
    };
    apply(held, request(root, [create('.claude/a.md', 'a\n'), replace('.claude/b.md', 'old\n', 'new\n')]), race);
    expect(undo(held, { root, change: 'r1' })).toMatchObject({ change: 'u1', refusal: null });
    expect([listing(root), text(join(root, '.claude/b.md'))]).toEqual([['b.md'], 'theirs\n']);
  });
});

describe('undo of a delete', () => {
  // 0o640 differs from a new file's mode under the umasks 022 and 077.
  it.skipIf(process.platform === 'win32')('gives the file back its mode', () => {
    const { root, state } = project({ '.claude/p.md': 'private\n' });
    chmodSync(join(root, '.claude/p.md'), 0o640);
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [remove('.claude/p.md', 'private\n')]));
    expect(undo(held, { root, change: 'r1' }).refusal).toBeNull();
    expect(statSync(join(root, '.claude/p.md')).mode & 0o777).toBe(0o640);
  });
});

describe('undo of a create', () => {
  it.each([
    ['no file added', null, []],
    ['a file added in the inner folder', '.claude/skills/a/notes.md', ['skills']],
    ['a file added in the outer folder', '.claude/skills/notes.md', ['skills']],
  ] as const)('removes the folders it made while they hold nothing (%s)', (_case, added, left) => {
    const { root, state } = project();
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [create('.claude/skills/a/SKILL.md', 'a\n')]));
    if (added !== null) writeFileSync(join(root, added), 'mine\n');
    expect(undo(held, { root, change: 'r1' }).refusal).toBeNull();
    expect(listing(root)).toEqual(left);
    if (added !== null) expect(text(join(root, added))).toBe('mine\n');
  });

  it('removes a folder a later step made inside one an earlier step made', () => {
    const { root, state } = project();
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [create('.claude/skills/x.md', 'x\n'), create('.claude/skills/a/y.md', 'y\n')]));
    expect(undo(held, { root, change: 'r1' }).refusal).toBeNull();
    expect(listing(root)).toEqual([]);
  });

  it('removes no more folders than its path has, whatever the journal counts', () => {
    const { root, state } = project();
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [create('.claude/x.md', 'x\n')]));
    const db = new DatabaseSync(join(state, 'runs.sqlite'));
    db.exec('UPDATE operations SET madeFolders = 1000000');
    db.close();
    expect(undo(held, { root, change: 'r1' }).refusal).toBeNull();
    expect(readdirSync(root)).toEqual([]);
  });

  it('leaves a folder behind a link that took the place of a folder it made', () => {
    const { root, state } = project();
    const outside = fresh();
    mkdirSync(join(outside, 'a'));
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [create('.claude/skills/a/SKILL.md', 'a\n')]));
    const swap = (boundary: Boundary): void => {
      if (boundary !== 'written') return;
      renameSync(join(root, '.claude/skills'), join(root, '.claude/moved'));
      symlinkSync(outside, join(root, '.claude/skills'), 'junction');
    };
    expect(undo(held, { root, change: 'r1' }, swap).refusal).toBeNull();
    expect(readdirSync(outside)).toEqual(['a']);
  });
});

describe('undo of an edited journal', () => {
  it('leaves a folder outside the project in place for a journal path that climbs out of it', () => {
    const { root, state } = project();
    const outside = fresh();
    mkdirSync(join(outside, 'out'));
    const held = store(state, 'r1', 'u1');
    apply(held, request(root, [create('.claude/a.md', 'a\n')]));
    const db = new DatabaseSync(join(state, 'runs.sqlite'));
    db.prepare('UPDATE operations SET path = ?, madeFolders = 1').run(`.claude/../../${basename(outside)}/out/a.md`);
    db.close();
    undo(held, { root, change: 'r1' });
    expect(readdirSync(outside)).toEqual(['out']);
  });

  it('refuses two spellings of a journal path that climbs out of the project before it compares them', () => {
    const { root, state } = project();
    const outside = fresh();
    const held = store(state, 'r1', 'u1');
    const climbed = `.claude/../../${basename(outside)}`;
    recorded(held, root, [
      [`${climbed}/X.md`, 'x\n'],
      [`${climbed}/x.md`, 'x\n'],
    ]);
    expect(undo(held, { root, change: 'r1' }).refusal).toEqual({
      code: 'plan.path-outside-roots',
      params: { path: `${climbed}/X.md` },
    });
  });
});
