---
name: efficiency
description: "Whether the run reached its result without wasted tool calls."
scopeMode: task
labels:
  - value: efficient
    score: 1
    description: "Each tool call moved the task forward; a failed call was followed by a changed approach."
  - value: some-waste
    score: 0.5
    description: "A few repeated reads, retried commands or dead ends, each recovered within a few calls."
  - value: wasteful
    score: 0
    description: "Loops of the same failing call, rereading unchanged files, or about 10 or more calls that changed nothing."
passingScore: 0.5
samplingRate: 100
---
Grade how efficiently the agent used its tools, by the working rules' mishap log line: waste is about 10 extra tool calls, 15 minutes or 50k tokens over what the task needed.

Look at the tool calls and their errors in the transcript. Count as waste:

- the same call repeated with the same input and the same result;
- a failing call retried without a change in approach;
- a file read again while nothing changed it;
- a search or exploration whose result the agent never used.

A failed call that taught the agent something and led to a different next step is not waste. Judge waste against the size of the task, read from its messages and diff stat: a large change earns more reads than a one-line fix.
