// The command of the model providers (registry.mts): finds the route each open model runs on now.
// Usage: node run.mts routes [--references] <Hugging Face repo id>...   prints a JSON object of each model's OpenCode model, null where
//        no route is configured, takes the key and lists it. --references: also on the routes the user config's workers.models names,
//        whose keys an OpenCode worker gets, and no session of the user's own.
//        node run.mts states <Hugging Face repo id>...   prints { "routes", "unread", "environment" }, for cedarloom doctor: what each
//        configured route does with the models (RouteState), why a key workers.models names was not read, by route, and the routes the
//        environment alone configures. No output holds a key.
import type { ModelRoute } from '@cedarloom/contracts/model';
import { modelKeys } from '../session/credentials.mts';
import { routes, routeStates } from './registry.mts';

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  const references = command === 'states' || rest[0] === '--references';
  const models = rest.filter((m) => m !== '--references');
  if ((command !== 'routes' && command !== 'states') || !models.length) {
    console.error('usage: node run.mts routes [--references] <Hugging Face repo id>... | states <Hugging Face repo id>...');
    process.exit(1);
  }
  const { vars, unread, named } = references ? modelKeys() : { vars: {}, unread: {}, named: [] };
  const env = { ...process.env, ...vars };
  if (command === 'routes') console.log(JSON.stringify(await routes(models, env)));
  else {
    const found = await routeStates(models, env);
    console.log(JSON.stringify({ routes: found, unread, environment: found.flatMap(({ name }) => (named.includes(name as ModelRoute) ? [] : [name])) }));
  }
}
