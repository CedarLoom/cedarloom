import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { help } from '../lib/help.mts';

test('help prints leading comment block stripped of shebang and appends extra text when --help is first arg', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-help-test-'));
  try {
    const file = join(dir, 'sample.mts');
    writeFileSync(
      file,
      '#!/usr/bin/env node\n// Sample tool description.\n// Usage: node sample.mts [options]\nimport { readFileSync } from "node:fs";\n// Not part of header\n',
    );
    const url = pathToFileURL(file).href;

    let out = '';
    const printed = help(url, ['--help'], 'Extra usage line.', (chunk) => { out += chunk; });
    assert.equal(printed, true);
    assert.equal(out, 'Sample tool description.\nUsage: node sample.mts [options]\nExtra usage line.\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('help returns false when --help is absent or not the first argument', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-help-no-'));
  try {
    const file = join(dir, 'sample.mts');
    writeFileSync(file, '// Usage: node sample.mts\nconsole.log("ok");\n');
    const url = pathToFileURL(file).href;

    let out = '';
    const write = (chunk) => { out += chunk; };
    assert.equal(help(url, [], '', write), false);
    assert.equal(help(url, ['run', '--help'], '', write), false);
    assert.equal(help(url, ['--', '--help'], '', write), false);
    assert.equal(out, '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('help handles CRLF line endings and scripts without shebang', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-help-crlf-'));
  try {
    const file = join(dir, 'crlf.mts');
    writeFileSync(file, '// Line one\r\n// Line two\r\n\r\nexport const x = 1;\r\n');
    const url = pathToFileURL(file).href;

    let out = '';
    assert.equal(help(url, ['--help'], '', (chunk) => { out += chunk; }), true);
    assert.equal(out, 'Line one\nLine two\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('help names the .mjs in its examples when the script is the compiled .mjs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'skills-help-mjs-'));
  try {
    const file = join(dir, 'sample.mjs');
    writeFileSync(file, '// Usage: node sample.mts [options]\nexport {};\n');
    let out = '';
    assert.equal(help(pathToFileURL(file).href, ['--help'], 'Also: node other.mts', (chunk) => { out += chunk; }), true);
    assert.equal(out, 'Usage: node sample.mjs [options]\nAlso: node other.mjs\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
