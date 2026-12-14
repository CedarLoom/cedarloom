// A config that drops a check, or whose extends chain stops setting it, would loosen typecheck silently.
import { execFileSync } from 'node:child_process';
import { z } from 'zod';

const REQUIRED = ['strict', 'noUncheckedIndexedAccess', 'noImplicitOverride', 'noFallthroughCasesInSwitch'] as const;
// The flags strict turns on, which a config may still set to false.
const STRICT_FLAGS = [
  'noImplicitAny',
  'strictNullChecks',
  'strictFunctionTypes',
  'strictBindCallApply',
  'strictPropertyInitialization',
  'strictBuiltinIteratorReturn',
  'noImplicitThis',
  'useUnknownInCatchVariables',
  'alwaysStrict',
] as const;

const shown = z.object({
  compilerOptions: z.record(z.string(), z.unknown()).default({}),
  files: z.array(z.string()).optional(),
  references: z.array(z.unknown()).optional(),
});

/** The flags of the standard a config, as tsc --showConfig resolves it, lacks or turns off; none for a solution file. */
export const loosened = (config: unknown): string[] => {
  const { compilerOptions, files, references } = shown.parse(config);
  // tsc --showConfig prints a solution file's empty files list not at all.
  if (references !== undefined && (files ?? []).length === 0) return [];
  return [
    ...REQUIRED.filter((flag) => compilerOptions[flag] !== true),
    ...STRICT_FLAGS.filter((flag) => compilerOptions[flag] === false),
  ];
};

if (import.meta.main) {
  const configs = execFileSync('git', ['ls-files', '*tsconfig*.json'], { encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
  const found = configs.flatMap((file) => {
    const resolved: unknown = JSON.parse(execFileSync('tsc', ['--showConfig', '-p', file], { encoding: 'utf8' }));
    return loosened(resolved).map((flag) => `${file}: ${flag}`);
  });
  if (found.length > 0) {
    console.error(`TypeScript configs below the strict standard:\n${found.join('\n')}`);
    process.exit(1);
  }
  console.log(`All ${String(configs.length)} TypeScript configs are strict.`);
}
