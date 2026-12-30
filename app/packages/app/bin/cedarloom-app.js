#!/usr/bin/env node
// Plain syntax only, so an old Node.js reaches the version check before the import loads code it cannot run.
import { createRequire } from 'node:module';

// Without a listener Node opens a debugger on this signal, through which any program of the user could drive the app.
process.on('SIGUSR1', function () {});

const require = createRequire(import.meta.url);
const manifest = require('../package.json');
const required = manifest.engines.node;
const found = process.versions.node;
const json = process.argv.includes('--json');

// The catalog language from language.js of core, English until it loads.
let language = 'en';

// The catalog of core: from the workspace package, or from the copy the build ships beside the bundle that inlines core.
function coreCatalog() {
  try {
    return require('@cedarloom/core/messages/' + language + '.json');
  } catch {
    return require('@cedarloom/app/core-messages.' + language + '.json');
  }
}

// The text of a code from the catalog of core in the locale's language, or the code alone when the catalog does not load.
function messageOf(code, params) {
  let parts;
  try {
    parts = coreCatalog().messages[code];
  } catch {
    return code;
  }
  if (parts === undefined) return code;
  return typeof parts === 'string'
    ? parts
    : parts.map((part) => (typeof part === 'string' ? part : params[part[0]])).join('');
}

// As printable of core: control, format and separator characters and lone surrogates as \uXXXX, and a backslash that
// starts text like such an escape as \, so the text and the character it names print apart.
const hidden = /^[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]$/u;
function escaped(text) {
  return text
    .replace(/\\(?=u([0-9a-fA-F]{4}))/g, (backslash, hex) => {
      const named = String.fromCharCode(Number.parseInt(hex, 16));
      return named === '\\' || hidden.test(named) ? '\\u005c' : backslash;
    })
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, (c) =>
      c
        .split('')
        .map((unit) => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'))
        .join(''),
    );
}

function report(document, problem) {
  if (json) process.stdout.write(JSON.stringify(document) + '\n');
  else process.stderr.write(messageOf(problem.code, problem.params) + '\n');
}

// A plain module of core, from the workspace package or from the copy the build ships beside the bundle.
function coreModule(file) {
  return import('@cedarloom/core/' + file).catch(function () {
    return import('@cedarloom/app/' + file);
  });
}

// The range check of shared and the language of core; a failure to load them ends as cli.internal, as a failure to load the
// bundle does.
Promise.all([
  // Named in full, so knip sees the dependency.
  import('@cedarloom/shared/node-range').catch(function () {
    return import('@cedarloom/app/node-range.js');
  }),
  coreModule('language.js'),
])
  .then(function (modules) {
    language = modules[1].localeLanguage(process.env);
    if (modules[0].nodeSupported(found, required)) {
      return import('@cedarloom/app').then(function (app) {
        app.run(manifest);
      });
    }
    const finding = {
      code: 'node.version-unsupported',
      severity: 'error',
      params: { found: found, required: required },
    };
    process.exitCode = 1;
    return report({ result: null, findings: [finding], refusals: [] }, finding);
  })
  .catch(function (error) {
    // Escaped by core, which never throws on what a thrown value holds; without core, as one line of code points.
    return import('@cedarloom/core')
      .then(
        function (core) {
          process.stderr.write(core.printableStack(error) + '\n');
        },
        function () {
          process.stderr.write(escaped(String(error instanceof Error ? error.stack : error)) + '\n');
        },
      )
      .then(function () {
        // Only the version: core, which fills in the form, may be what failed to load.
        const url = 'https://github.com/CedarLoom/cedarloom/issues/new?template=bug.yml&version=' + manifest.version;
        const refusal = { code: 'cli.internal', params: { url: url } };
        report({ result: null, findings: [], refusals: [refusal] }, refusal);
        process.exitCode = 5;
      });
  });
