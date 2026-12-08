import { statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

// A program from an absolute folder of path, never by its bare name: Windows looks in the working folder, a project, first.
export const program = (name: string, path = process.env['PATH']) =>
  (path ?? '')
    .split(delimiter)
    .filter((folder) => isAbsolute(folder))
    .map((folder) => join(folder, process.platform === 'win32' ? `${name}.exe` : name))
    .find((file) => {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    });

export const gitProgram = () => program('git');
