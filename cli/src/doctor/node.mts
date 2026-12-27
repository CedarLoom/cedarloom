// Where the Node.js that runs this command, and with the same PATH each hook, comes from: Homebrew's build starts slower than the one from nodejs.org.
import { type Check, type CheckModule } from '../doctor.mts';
import { printable } from '../values.mts';

export const nodeAdvice = (node: string): Check[] => (/\/Cellar\/node(?:@\d+)?\//.test(node)
  ? [{ id: 'node', status: 'advice', text: printable(`Node.js is Homebrew's (${node}), which starts about 40 ms slower than the build from nodejs.org, on each command the guard checks: install that one and put it first on the PATH`) }]
  : []);
// Measured on macOS alone.
export default { order: 55, run: () => (process.platform === 'darwin' ? nodeAdvice(process.execPath) : []) } satisfies CheckModule;
