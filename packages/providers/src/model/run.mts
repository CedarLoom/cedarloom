// The command of the model providers (registry.mts): finds the route each open model runs on now.
// Usage: node run.mts routes <Hugging Face repo id>...   prints a JSON object of each model's OpenCode model, null where no route
//        is configured, serves it and answers.
import { routes } from './registry.mts';

if (import.meta.main) {
  const [command, ...models] = process.argv.slice(2);
  if (command !== 'routes' || !models.length) {
    console.error('usage: node run.mts routes <Hugging Face repo id>...');
    process.exit(1);
  }
  console.log(JSON.stringify(await routes(models, process.env)));
}
