/**
 * A task's state after a run: its lines of the command's output show a grade or a refusal. Each starts with the task, but
 * those of a task graded alone (`only`) name none.
 */
export const stateAfter = (task: string, output: string, only: boolean): 'scored' | 'failed' => {
  const lines = output.split('\n').filter((line) => line !== '' && (only || line.startsWith(`${task}: `)));
  return lines.length > 0 && lines.every((line) => !/^(?:\S+: )?(?:refused|nothing graded)/.test(line))
    ? 'scored'
    : 'failed';
};
