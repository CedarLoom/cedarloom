// Parity checks between plugins/cedarloom/core/skills-version.json and every manifest or CLI pin that mirrors it.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { skillsVersionIssues } from './agent-files.mjs';

function fixture(overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'agent-files-'));
  const files = {
    'plugins/cedarloom/core/skills-version.json': JSON.stringify({
      package: '@cedarloom/skills',
      version: '0.1.0',
      constraint: '~0.1.0',
      repo: 'CedarLoom/skills',
      marketplace: 'cedarloom-skills',
      bundle: 'cedarloom-skills',
      skills: ['audit', 'backlog', 'kaizen', 'maintain', 'refine', 'research', 'scout', 'spec'],
    }),
    'plugins/cedarloom/.claude-plugin/plugin.json': JSON.stringify({
      dependencies: [{ name: 'cedarloom-skills', marketplace: 'cedarloom-skills', version: '~0.1.0' }],
    }),
    '.claude-plugin/marketplace.json': JSON.stringify({
      allowCrossMarketplaceDependenciesOn: ['cedarloom-skills'],
    }),
    'plugins/cedarloom/package.json': JSON.stringify({
      dependencies: { '@cedarloom/skills': '0.1.0' },
    }),
    'package.json': JSON.stringify({
      devDependencies: { '@cedarloom/skills': '0.1.0' },
    }),
    'cli/src/cedarloom.mts': [
      "const SKILLS_REPO = 'CedarLoom/skills';",
      "const SKILLS_MARKETPLACE = 'cedarloom-skills';",
      "const SKILLS_BUNDLE = 'cedarloom-skills';",
      "const SKILLS_VERSION_DEFAULT = '0.1.0';",
      "const SKILLS_NAMES = ['audit', 'backlog', 'kaizen', 'maintain', 'refine', 'research', 'scout', 'spec'] as const;",
      '',
    ].join('\n'),
    ...overrides,
  };
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
}

test('skillsVersionIssues passes when every manifest and CLI pin agrees with skills-version.json', () => {
  const dir = fixture();
  try {
    assert.deepEqual(skillsVersionIssues(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('skillsVersionIssues reports drift in plugin.json, marketplace.json, package.json, and CLI pin', () => {
  const dir = fixture({
    'plugins/cedarloom/.claude-plugin/plugin.json': JSON.stringify({
      dependencies: [{ name: 'cedarloom-skills', marketplace: 'cedarloom-skills', version: '~0.2.0' }],
    }),
    '.claude-plugin/marketplace.json': JSON.stringify({}),
    'plugins/cedarloom/package.json': JSON.stringify({
      dependencies: { '@cedarloom/skills': '0.2.0' },
    }),
    'package.json': JSON.stringify({
      devDependencies: { '@cedarloom/skills': '0.2.0' },
    }),
    'cli/src/cedarloom.mts': [
      "const SKILLS_REPO = 'CedarLoom/other';",
      "const SKILLS_MARKETPLACE = 'cedarloom-skills';",
      "const SKILLS_BUNDLE = 'cedarloom-skills';",
      "const SKILLS_VERSION_DEFAULT = '0.2.0';",
      "const SKILLS_NAMES = ['audit'] as const;",
      '',
    ].join('\n'),
  });
  try {
    const issues = skillsVersionIssues(dir);
    assert.equal(issues.length, 7);
    assert.ok(issues.some((i) => i.includes('plugin.json')));
    assert.ok(issues.some((i) => i.includes('marketplace.json')));
    assert.ok(issues.some((i) => i.includes('plugins/cedarloom/package.json')));
    assert.ok(issues.some((i) => i.startsWith('package.json:')));
    assert.ok(issues.some((i) => i.includes('SKILLS_REPO')));
    assert.ok(issues.some((i) => i.includes('SKILLS_VERSION_DEFAULT')));
    assert.ok(issues.some((i) => i.includes('SKILLS_NAMES')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
