import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ExtensionApprove,
  ExtensionInstallUrl,
  ExtensionList,
  ExtensionViewData,
  isExtensionGitUrl,
  slotted,
  extensionThemes,
  themeShown,
} from './extensions.ts';

describe('extension git URL validation', () => {
  it('accepts https, ssh, file and scp git URLs', () => {
    for (const url of [
      'https://github.com/CedarLoom/cedarloom-cswap.git',
      'https://[::1]:8443/org/repo.git',
      'ssh://git@github.com/CedarLoom/cedarloom-cswap.git',
      'file:///tmp/cedarloom-cswap',
      'file://localhost/tmp/cedarloom-cswap',
      'git@github.com:CedarLoom/cedarloom-cswap.git',
    ]) {
      expect(isExtensionGitUrl(url), url).toBe(true);
    }
  });

  it('rejects unsafe schemes, flags, credentials, whitespace, control characters and ssh query/hash bypasses', () => {
    for (const url of [
      '',
      '--upload-pack=sh',
      'http://github.com/CedarLoom/cedarloom-cswap.git',
      'https://github.com',
      'https://github.com/',
      'https://github.com?x=1',
      'https://github.com:99999/org/repo.git',
      'https://github.com:0/org/repo.git',
      'https://[:::]/org/repo.git',
      'https://user:pass@github.com/org/repo.git',
      'https://-host.example/org/repo.git',
      'ssh://@github.com/org/repo.git',
      'ssh://a@b@github.com/org/repo.git',
      'ssh://a;id@github.com/org/repo.git',
      'ssh://git@github.com/org/repo.git?x=1',
      'ssh://git@github.com/org/repo.git#frag',
      'ssh://-git@github.com/org/repo.git',
      'file://remote.example/tmp/repo',
      'file:///',
      'file:///?a=1',
      'file:///#frag',
      'git@github.com::org/repo.git',
      'git@github.com:-repo',
      'git@github.com:org/repo?x=1',
      'git@github.com.:org/repo.git',
      'https://github.com/org/repo.git\n',
      'https://github.com/org/repo with spaces.git',
      'C:\\repo\\ext',
    ]) {
      expect(isExtensionGitUrl(url), url).toBe(false);
    }
  });
});

describe('extension request schemas', () => {
  it('validates install and approval request schemas', () => {
    expect(ExtensionInstallUrl.safeParse({ url: 'https://github.com/acme/ext.git', id: 'acme-ext' }).success).toBe(
      true,
    );
    expect(ExtensionInstallUrl.safeParse({ url: 'http://acme.test/ext.git', id: 'acme-ext' }).success).toBe(false);
    const commit = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
    expect(ExtensionApprove.safeParse({ confirm: true, commit }).success).toBe(false);
    expect(ExtensionApprove.safeParse({ confirm: 'standup', commit }).success).toBe(true);
    expect(ExtensionApprove.safeParse({ confirm: '--yes', commit }).success).toBe(false);
    expect(ExtensionApprove.safeParse({ confirm: 'standup' }).success).toBe(false);
  });
});

describe('the extension list', () => {
  it("reads the CLI's ext list, where an action for a built-in page slot names the slot and its when instead of a view", () => {
    const listed = JSON.parse(
      readFileSync(new URL('../../use-cases/src/fixtures/ext-list.json', import.meta.url), 'utf8'),
    );
    const parsed = ExtensionList.parse(listed);
    expect(parsed.find((one) => one.id === 'standup')?.actions).toEqual([
      {
        name: 'post',
        description: 'Post the notes of the selected task.',
        slot: 'task.detail',
        when: { status: 'running' },
      },
    ]);
  });
});

// An extension with a toolbar view, toolbar actions with and without a when, and parts elsewhere.
const extension = (id: string, approved: boolean) => ({
  id,
  version: '1.0.0',
  approved,
  views: [
    { name: 'board', kind: 'stat', command: 'board', slot: 'projects.toolbar' as const },
    { name: 'own', kind: 'table', command: 'own' },
  ],
  actions: [
    {
      name: 'sync',
      description: 'Sync.',
      slot: 'projects.toolbar' as const,
      when: { repo: ['acme/app', 'acme/site'] },
    },
    { name: 'any', description: 'Any.', slot: 'projects.toolbar' as const },
    { name: 'other', description: 'Other.', slot: 'home.widgets' as const },
    { name: 'row', description: 'Row.', view: 'own', row: 'id' },
  ],
  settings: [],
  themes: [{ name: 'night', title: 'Night', scheme: 'dark' as const, colors: { page: '#000000' } }],
});

// The names of the approved extension's toolbar views and actions where contexts are shown.
const names = (contexts: Parameters<typeof slotted>[2]) =>
  slotted([extension('kept', true), extension('held', false)], 'projects.toolbar', contexts).map(
    ({ id, views, actions }) => [id, views.map(({ name }) => name), actions.map(({ name }) => name)],
  );

describe('the contributions of a slot', () => {
  it('mounts only approved extensions, and an action with a when only where one context matches it, repo ignoring case', () => {
    expect(names([{ repo: 'Acme/Site' }])).toEqual([['kept', ['board'], ['sync', 'any']]]);
    expect(names([{ repo: 'acme/other' }, { repo: 'ACME/APP' }])).toEqual([['kept', ['board'], ['sync', 'any']]]);
  });

  it('hides an action whose when names a field the context lacks or a value it does not hold', () => {
    expect(names([{}])).toEqual([['kept', ['board'], ['any']]]);
    expect(names([{ repo: 'acme/other' }])).toEqual([['kept', ['board'], ['any']]]);
    expect(slotted([extension('kept', true)], 'settings.section', [{}])).toEqual([]);
  });
});

describe('the themes of extensions', () => {
  it('offers a picked theme while its extension is on, and falls back to Light or Dark once it is off', () => {
    const on = extensionThemes([extension('kept', true)]);
    expect(on.map(({ id, colors }) => [id, colors])).toEqual([['kept/night', { page: '#000000' }]]);
    expect(themeShown('kept/night', on, 'dark')).toBe('kept/night');
    expect(themeShown('kept/night', extensionThemes([extension('kept', false)]), 'dark')).toBe('dark');
  });
});

// A cards view whose one item and one button link to link.
const cards = (link: string) => ({
  kind: 'cards',
  data: {
    cards: [
      {
        title: 'acme/app',
        items: [{ label: 'src/a.ts:3', url: link }],
        buttons: [
          { label: 'Open', url: link },
          { label: 'Copy', copy: '/a' },
          { label: 'Run', action: 'open-board' },
        ],
      },
    ],
  },
});

describe('cards data', () => {
  it('takes https links and refuses any other scheme in an item or a button', () => {
    expect(ExtensionViewData.safeParse(cards('https://github.com/acme/app/blob/HEAD/src/a.ts#L3')).success).toBe(true);
    for (const link of ['http://example.com/', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x'])
      expect(ExtensionViewData.safeParse(cards(link)).success, link).toBe(false);
  });
});
