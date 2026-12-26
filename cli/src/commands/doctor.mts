// cedarloom doctor: checks the installed plugin and this machine.
import { scan } from '../arguments.mts';
import { command } from '../command.mts';
import { doctor } from '../doctor.mts';
import { allowMismatch, useListedInstall } from '../plugin.mts';

export default command({
  help: { order: 290, text: `  doctor [--json]                  check the plugin in the plugin agent (pluginAgent), the repository host login, Claude Code, the accounts of an extension's accounts provider, free disk, the user config, the heartbeat, usage lines, the host's branch and tag rules, the watcher, each agent's hooks and skills plugin, and the extensions the project requests` },
  parse: (args) => ({ name: 'doctor', json: scan(args, { json: {} }, 'doctor [--json]').has('json') }),
  async run(c) { allowMismatch(); useListedInstall(); if (await doctor(c.json)) process.exitCode = 1; },
});
