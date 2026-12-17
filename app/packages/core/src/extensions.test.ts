import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ExtensionApprove,
  ExtensionCatalog,
  ExtensionInstallApproved,
  ExtensionInstallUrl,
  ExtensionList,
  isExtensionGitUrl,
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
  it('validates catalog, install and approval request schemas', () => {
    expect(
      ExtensionCatalog.safeParse([
        {
          id: 'changelog',
          repository: 'https://github.com/CedarLoom/cedarloom-changelog.git',
          commit: '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b',
          description: 'Release notes.',
        },
      ]).success,
    ).toBe(true);
    expect(ExtensionInstallApproved.safeParse({ id: 'changelog', confirm: true }).success).toBe(true);
    expect(ExtensionInstallApproved.safeParse({ id: 'changelog', confirm: false }).success).toBe(false);
    expect(ExtensionInstallUrl.safeParse({ url: 'https://github.com/acme/ext.git', id: 'acme-ext' }).success).toBe(
      true,
    );
    expect(ExtensionInstallUrl.safeParse({ url: 'http://acme.test/ext.git', id: 'acme-ext' }).success).toBe(false);
    expect(ExtensionApprove.safeParse({ confirm: true }).success).toBe(true);
    expect(ExtensionApprove.safeParse({ confirm: 'standup' }).success).toBe(true);
    expect(ExtensionApprove.safeParse({ confirm: '--yes' }).success).toBe(false);
  });
});

describe('the extension list', () => {
  it("reads the CLI's ext list, where an action for a built-in page slot names no view", () => {
    const listed = JSON.parse(
      readFileSync(new URL('../../use-cases/src/fixtures/ext-list.json', import.meta.url), 'utf8'),
    );
    const parsed = ExtensionList.parse(listed);
    expect(parsed.find((one) => one.id === 'standup')?.actions).toEqual([
      { name: 'post', description: 'Post the notes of the selected task.' },
    ]);
  });
});
