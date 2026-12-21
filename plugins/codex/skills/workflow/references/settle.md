# Settle

An interview that settles a task before work on it starts: for critical work without a ready issue, whose Done when is its acceptance table, or for a request that reads two ways. It settles four points: the goal (the result, and for whom), the scope (in and out), the acceptance criteria (the checks that prove it done) and the risks (what can break, what is hard to undo).

1. **Read first.** Settle what the code, the docs and the conversation settle; ask the rest as Decide or ask in the working rules says.
2. **List the open questions** under the four points. Each question decides one thing; drop one whose answer changes nothing that gets built or checked.
3. **Ask a round** as one bulk text in render-only mode of the `shape` skill from `@cedarloom/skills` (`shape render <input.json>`, `decisions` omitted): every question open at that moment, each with topic, context, options, recommended answer, reason and confidence, answered in one reply. Use the question tool only when the user asks for it: then each question is the text of `node <this skill's folder>/scripts/text.mjs question`, in as many calls as the tool needs.
4. **Take the answers.** Note each decision, strike the questions it settles and add the ones it opens. An answer that contradicts an earlier answer, or the code or the docs without asking to change them: show the conflict and ask that question again in the next round.
5. **Repeat** steps 3 and 4 until the four points are settled or the user ends the interview.
6. **Report the settled points**: goal, scope, acceptance criteria and risks, then each default taken and each question still open with your recommendation.

Without terminal questions: ask nothing; Decide or ask says what holds while an answer is open.
