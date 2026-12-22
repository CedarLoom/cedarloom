// What a command of cedarloom is. Each file commands/<name>.mts exports one by default and is the command <name>: commands.mts reads the
// folder, so a new command changes no other file.

// What the history records of a write command: the command as typed and what it acted on.
export type Action = { command: string; target: string };
export type CommandModule<C> = {
  // Its lines of the usage text, in the order of their numbers; none where another command's lines name it too.
  help?: { order: number; text: string };
  // <command> --help prints the usage text.
  helps?: true;
  // The arguments after the command's name, checked; throws Usage.
  parse(args: string[]): C;
  run(c: C): unknown;
  // The action of a write command, none for one that only reads.
  action?(c: C): Action | undefined;
};
export const command = <C,>(module: CommandModule<C>) => module;
