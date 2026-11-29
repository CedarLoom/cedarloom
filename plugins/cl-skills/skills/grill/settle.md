<!-- copy of plugins/cl-workflow/skills/workflow/settle.md: edit the source, then run node .github/scripts/skills-doc.mjs -->
# Settle

An interview that settles a task, a plan or an idea before work on it starts. It settles four points: the goal (the result, and for whom), the scope (in and out), the acceptance criteria (the checks that prove it done) and the risks (what can break, what is hard to undo).

1. **Read first.** Take from the code, the docs and the conversation every answer they hold. A question goes to the user when the choice is theirs (taste, priority, scope, money, risk) or the sources leave it open.
2. **List the open questions** under the four points. Each question decides one thing; drop one whose answer changes nothing that gets built or checked.
3. **Ask a round** through the question tool: every question open at that moment, in as many calls as the tool needs. Each question states what it decides, the options with the trade-off of each, and your recommendation first, marked as recommended, with its reason.
4. **Take the answers.** Note each decision, strike the questions it settles and add the ones it opens. An answer that contradicts an earlier answer, or the code or the docs without asking to change them: show the conflict and ask that question again in the next round. A confirmation that the new answer replaces the earlier one settles the point and supersedes the earlier decision.
5. **Repeat** steps 3 and 4 until the four points are settled or the user ends the interview.
6. **Report the settled points**: goal, scope, acceptance criteria and risks, then each default taken and each question still open with your recommendation.

Without terminal questions: ask nothing. Take each safe, reversible recommendation, go on, and list it as a default in the report; a question without one stays open and waits.
