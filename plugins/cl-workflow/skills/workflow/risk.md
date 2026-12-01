# Risk class

The depth says how hard you work; the risk class says who approves. The classes are those of Classify the risk in the working rules. Write the class under the depth line, before the first edit: `Risk: <critical|elevated|routine> (<reason in a few words>)`.

1. Read the facts: lines and files changed, files under the project's `riskyPaths` (in `cedarloom.json` as the default branch has it), dependency manifests and lock files, migrations, and changed code files with no test. Where the `coordinate` skill is installed, its `risk-facts.mjs` prints them: `node <that skill folder>/risk-facts.mjs <repository path> <base> <head>`. Before the first edit, judge them from the task and the files it will touch.
2. Place the change by those facts as Classify the risk says. A file under `riskyPaths` makes it at least elevated.

- **Floors.** Critical sets the depth to deep and counts as risky, which adds the security review before pushing; elevated sets it to at least standard.
- **Raise, never lower.** You may raise a class someone gave (the user, a spec's `Risk:` line); you never lower one, nor go below the class the `riskyPaths` facts give.
- **Grows.** When the work turns out riskier than the class you wrote, write a new `Risk:` line, and the depth it floors, before the next edit. Under a bot's spec whose `Risk:` line is lower: stop and report as the spec's Needs replan says.
- **Pull request.** The Risk section opens with the `Risk:` line, its facts and the depth line.
