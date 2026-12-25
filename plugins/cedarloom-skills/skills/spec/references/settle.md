# Settle

An interview that settles a task before work on it starts: for critical work without a ready issue, or for a request that reads two ways. It settles four points:

- **Goal**: the desired outcome and who benefits.
- **Scope**: what is in scope and what stays out.
- **Acceptance criteria**: the observable checks that prove the task done.
- **Risks**: what can break and what is hard to undo.

## Rounds

1. **Read first.** Settle what the code, docs and conversation already answer. Ask only what remains open and changes what gets built or checked.
2. **List open questions** grouped under the four points. Each question decides one thing; drop any question whose answer changes nothing.
3. **Ask a round.** Read `<the spec skill's folder>/../shape/SKILL.md` now and follow it in render-only mode. Ask every question open at that moment as the one bulk text it renders (without that file, in one message: a short summary, then each question numbered with its context in a line or two, the options and a recommended answer with its reason). A question format given in the command goes to `shape` as its `--format` template. Use the host's question tool only when the user asks for it.
4. **Take the answers.** Record each decision, remove the questions it settles, and add any new questions it opens. When an answer contradicts an earlier answer, the code or the docs without asking to change them, show the conflict and ask again in the next round.
5. **Repeat** steps 3 and 4 until all four points are settled or the user ends the interview.
6. **Report the settled points**: goal, scope, acceptance criteria and risks, followed by each default taken and each question still open with a recommendation.

## Non-interactive sessions

When nobody can answer (headless run, unattended session, or non-interactive environment), ask nothing. Pick the safer, reversible default for each open question, flag every assumption in the spec, and list the open questions with recommendations for later review.
