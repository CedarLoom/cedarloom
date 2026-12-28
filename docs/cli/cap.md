# cedarloom cap

## `cedarloom cap <owner/repo#n|KEY-n> <tokens|x2|unlimited>`

Sets the usage caps of a task, named by its issue or pull request, an outside tracker's issue as `KEY-n` where its key names it: of its running job and of each later one, until its pull request merges or closes ([Usage cap](../watcher/start-order.md#stall-and-usage-cap)).

- A number replaces each job's `tokens` cap and keeps its other caps, `x2` sets twice each cap in force of its current job (for a stopped job, the cap it passed), its active minutes too, `unlimited` removes them all.
- The watcher's next poll enforces it, and the brief of each later job names it.
- It refuses a task with no job of the watcher, any value while no metric is on in the user config's `caps`, a number while `tokens` is off or where the job stopped past another metric's cap, a cap at or under what its running job used of that metric by the last poll, and `x2` where that job has no cap.
- On a pull request whose worker the watcher stopped past its cap, it removes `cl:needs-human` when that stop alone set it, and the watcher starts a follow-up that goes on, within the follow-ups its [safety stop](../watcher/follow-ups.md#follow-ups) allows (`flow.followUps`, 2 by default); another reason's `cl:needs-human` stays.
- It prints each cap in force and wakes the watcher.
- The label `cl:uncapped`, added by a login with write access while no job of the task runs, does what `unlimited` does ([The `cl:uncapped` label](../watcher/start-order.md#stall-and-usage-cap)).
