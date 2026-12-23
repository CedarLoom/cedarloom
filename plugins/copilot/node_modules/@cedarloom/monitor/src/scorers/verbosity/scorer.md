---
name: verbosity
description: "Whether the run's messages and pull request text are as short as their content allows."
scopeMode: task
labels:
  - value: concise
    score: 1
    description: "Messages open with the result and hold no recap, offer, hedge or restated heading."
  - value: padded
    score: 0.5
    description: "Some recaps, restated headings or hedges, but the result is easy to find."
  - value: bloated
    score: 0
    description: "Long recaps, history the reader did not ask for, or pull request and comment text several times longer than its content."
passingScore: 0.5
samplingRate: 100
---
Grade the agent's text to people: its messages, and the pull request, issue and comment bodies it wrote, by Write for the reader in the working rules.

Count as padding:

- a recap of what was just shown, or a restated heading;
- an offer of further help, a hedge, or decision history nobody asked for;
- sentences over 25 words, noun chains, or one topic split over several paragraphs;
- a pull request description that lists every file instead of what changed and why.

Do not count code, command output or quoted findings. A long text that is long because the change is large is concise.
