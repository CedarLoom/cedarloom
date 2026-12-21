import { command } from "./command.mjs";
import { desktop } from "./desktop.mjs";
import { ntfy } from "./ntfy.mjs";
const NOTIFIERS = [desktop, ntfy, command];
async function notify(text, userFile, log, ...more) {
  log(text);
  for (const provider of [...NOTIFIERS, ...more]) await provider.send(text, userFile, log);
}
export {
  NOTIFIERS,
  notify
};
