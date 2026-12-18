import { describe, expect, it } from 'vitest';
import {
  APP_RELEASES_URL,
  APP_REPO_URL,
  bugReportInfo,
  bugReportUrl,
  detectOs,
  groupByOwner,
  ownerOf,
  ownerPage,
  pageOf,
  referencePage,
  releaseNotesUrl,
  shortRepoOf,
} from './github-page.ts';

describe('github-page URLs and grouping', () => {
  it('builds GitHub repository, owner and issue pages', () => {
    expect(ownerOf('acme/site')).toBe('acme');
    expect(shortRepoOf('acme/site')).toBe('site');
    expect(ownerPage('acme')).toBe('https://github.com/acme');
    expect(pageOf('acme/site', null)).toBe('https://github.com/acme/site');
    expect(pageOf('acme/site', 12)).toBe('https://github.com/acme/site/issues/12');
    expect(referencePage('acme/site#12')).toBe('https://github.com/acme/site/issues/12');
    expect(referencePage('not-a-repo')).toBeNull();
  });

  it('groups repository items by owner in alphabetical order with summed counts', () => {
    const grouped = groupByOwner(
      [
        { repo: 'zeta/api', count: 2 },
        { repo: 'acme/app', count: 3 },
        { repo: 'acme/site', count: 4 },
      ],
      (item) => item.repo,
      (item) => item.count,
    );
    expect(grouped).toEqual([
      {
        owner: 'acme',
        count: 7,
        items: [
          { repo: 'acme/app', count: 3 },
          { repo: 'acme/site', count: 4 },
        ],
      },
      { owner: 'zeta', count: 2, items: [{ repo: 'zeta/api', count: 2 }] },
    ]);
  });
});

describe('release notes and bug reports', () => {
  it('links What is new to the installed version tag or falls back to releases', () => {
    expect(releaseNotesUrl('0.15.0')).toBe(`${APP_RELEASES_URL}/tag/v0.15.0`);
    expect(releaseNotesUrl('v0.16.1-rc.1')).toBe(`${APP_RELEASES_URL}/tag/v0.16.1-rc.1`);
    expect(releaseNotesUrl(null)).toBe(APP_RELEASES_URL);
    expect(releaseNotesUrl('')).toBe(APP_RELEASES_URL);
    expect(releaseNotesUrl('dev')).toBe(APP_RELEASES_URL);
  });

  it('maps navigator details to a coarse OS name only', () => {
    expect(detectOs({ userAgentData: { platform: 'macOS' } })).toBe('macOS');
    expect(detectOs({ platform: 'Win32' })).toBe('Windows');
    expect(detectOs({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' })).toBe('Linux');
    expect(detectOs(null)).toBe('unknown');
  });

  it('prefills the bug report form with safe version and environment fields only', () => {
    const url = new URL(
      bugReportUrl(bugReportInfo({ status: 'ok', app: '0.15.0', version: '0.41.0' }, 'running', 'macOS')),
    );
    expect(`${url.origin}${url.pathname}`).toBe(`${APP_REPO_URL}/issues/new`);
    expect(url.searchParams.get('template')).toBe('bug.yml');
    expect(url.searchParams.get('labels')).toBe('app');
    expect(url.searchParams.get('version')).toBe('0.15.0');
    const body = url.searchParams.get('environment') ?? '';
    expect(body).toContain('- App: 0.15.0');
    expect(body).toContain('- CedarLoom: 0.41.0');
    expect(body).toContain('- OS: macOS');
    expect(body).toContain('- Watcher: running');
    expect(body).not.toContain('View:');
    expect(body).not.toContain('/');
  });

  it('marks uninstalled CLI and unknown loading state cleanly', () => {
    const missing = new URL(
      bugReportUrl(bugReportInfo({ status: 'missing', app: '0.15.0', version: null }, 'stopped', 'Linux')),
    );
    expect(missing.searchParams.get('environment')).toContain('- CedarLoom: not installed');
    const unread = new URL(
      bugReportUrl(bugReportInfo({ status: 'unknown', app: '0.15.0', version: null }, 'stopped', 'Linux')),
    );
    expect(unread.searchParams.get('environment')).toContain('- CedarLoom: unknown');
    const loading = new URL(bugReportUrl(bugReportInfo(null, 'unknown', 'unknown')));
    expect(loading.searchParams.get('environment')).toContain('- App: unknown');
    expect(loading.searchParams.get('environment')).toContain('- CedarLoom: unknown');
    expect(loading.searchParams.get('environment')).toContain('- Watcher: unknown');
  });
});
