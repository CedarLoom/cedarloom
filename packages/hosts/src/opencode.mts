import { join } from 'node:path';
import { configHome } from '@cedarloom/shared/state';
import { type Host, LOW, REPOSITORY, UNATTENDED, VENDOR_MODEL } from './host.mts';

// An OpenCode model is provider/model; its variant goes in effort.
export const OPENCODE_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export const opencode = {
  name: 'OpenCode',
  program: 'opencode',
  otherProcess: null,
  bundle: 'opencode',
  files: ['opencode/', 'package.json', 'hooks/opencode.mts'],
  hookFile: 'hooks/opencode.mts',
  modes: UNATTENDED,
  modelProblem: (model) => (OPENCODE_MODEL.test(model) ? null : '--model must be provider/model of letters, digits, ., _, :, - and / for opencode'),
  effortProblem: (effort) => (VENDOR_MODEL.test(effort) && !LOW.test(effort) ? null : '--effort must be a variant name of letters, digits, ., _, : and -, not below medium, for opencode'),
  candidate: {
    model: (model) => (typeof model === 'string' && OPENCODE_MODEL.test(model) ? [] : ['must be provider/model of letters, digits, ., _, :, - and /']),
    effort: (effort) => (effort === undefined || (typeof effort === 'string' && VENDOR_MODEL.test(effort) && !LOW.test(effort)) ? [] : ['must be a variant name of letters, digits, ., _, : and -, not below medium']),
  },
  grade: 'openModels',
  efforts: null,
  rank: null,
  vendor: () => 'opencode',
  quota: 'account',
  envFile: null,
  defaultEffort: null,
  token: null,
  // https://opencode.ai/docs/build/plugins/server and OpenCode's tool sources (write, edit, patch)
  hooks: {
    events: {
      SessionStart: true,
      SubagentStart: { lacks: 'OpenCode has no subagent start event; its context hook adds the start context to each request of every session, a subagent\'s too' },
      UserPromptExpansion: { lacks: 'OpenCode has no prompt-expansion hook; the away skill runs the away script' },
      UserPromptSubmit: { lacks: 'OpenCode\'s prompt hook cannot add system text; its context hook runs the question switch again once the away state changed' },
    },
    tools: {
      'hooks/guard/guard.mts Bash|Monitor|PowerShell': 'shell',
      // OpenCode offers a model either write and edit or patch.
      'hooks/guard/guard.mts Write|Edit|MultiEdit|NotebookEdit': ['write', 'edit', 'patch'],
      // https://opencode.ai/docs/mcp-servers; the shim tells these from OpenCode's own tools by the servers it lists.
      'hooks/guard/guard.mts mcp__.*': '<server>_<tool>',
      'hooks/ask/ask.mts AskUserQuestion|EnterPlanMode': 'question',
    },
    folder: true,
    asks: false,
  },
  // The tools are OpenCode's permission actions.
  agents: {
    file: (agent) => `opencode/agents/cedarloom-${agent}.md`,
    tools: { Read: 'read', Grep: 'grep', Glob: 'glob', Edit: 'edit', Write: 'edit', Bash: 'shell', WebFetch: 'webfetch', WebSearch: 'websearch', Agent: 'subagent', Skill: 'skill' },
  },
  // The user then adds the clone's plugins/opencode folder to plugins in opencode.json.
  install: (ref) => [`git clone --branch ${ref} https://github.com/${REPOSITORY}.git <folder>/cedarloom`, 'node <folder>/cedarloom/plugins/opencode/opencode/install.mjs'],
  repair: 'run git restore . and git pull in the clone of its plugin',
  // auth is another name of providers.
  signIn: { args: ['auth', 'login'], also: [['providers', 'login']], state: null, app: null },
  projectFolders: false,
  marksSubagents: true,
  envVersion: () => null,
  // OPENCODE_CONFIG_DIR, else opencode under the XDG config home.
  stateFolder: (env) => env['OPENCODE_CONFIG_DIR'] || join(configHome(env), 'opencode'),
  noMainInterface: "OpenCode's main interface takes no model",
  scratch: null,
  stateVar: 'OPENCODE_CONFIG_DIR',
  workerSettings: false,
  ownSandbox: false,
  // opencode-ai, the npm package of version 1, has no version 2.
  minimum: { key: 'openCode', update: 'run opencode upgrade, or from version 1 install @opencode/cli in place of opencode-ai' },
  container: null,
  process: null,
  switches: {
    settings: (env) => ['opencode.json', 'opencode.jsonc'].map((name) => join(configHome(env), 'opencode', name)),
    unmade: false,
    project: ['opencode\\.jsonc?'],
    folders: [],
    // It loads the user's own clone.
    plugins: () => [],
    lists: () => [],
    vars: ['OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR'],
    bare: [],
    packages: ['opencode-ai', '@opencode/cli'],
  },
  lock: null,
  // OpenCode itself asks the GPT models it knows to take textVerbosity for low where the user's config sets none, and no start option
  // sets it (packages/opencode/src/provider/transform.ts of its source).
  shortAnswers: null,
  // https://opencode.ai/docs/commands/ names none.
  reviewCommands: { review: null, securityReview: null, replacedIn: [] },
} satisfies Host;
