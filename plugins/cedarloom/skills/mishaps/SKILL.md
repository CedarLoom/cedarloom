---
name: mishaps
description: "Ranks the causes in the mishap log by how often they were seen and proposes one change for each of the top five, for you to decide."
disable-model-invocation: true
metadata:
  when: "On request, for example once a week, when the mishap log holds causes nobody has decided on."
  writes: "After you decide: the Status line of each cause file you decided on, in the mishap folder. No change to rules, skills, settings, memory or code."
---

# Review the mishap log

1. Run `node <skill folder>/../../mishap.mts list` (Claude Code: `<skill folder>` is `${CLAUDE_SKILL_DIR}`). It prints the folder, then each cause with its Seen count, slug and status, most seen first.
2. Take the five most seen causes with status `new` or `proposed`. None: say so and stop.
3. Read each of the five files. For each, write for the user: the title, the Seen count, the kind, the cost, and one proposal: the smallest change that removes the cause (which rule, skill, script, setting or habit, and where), with your confidence.
   - For a repeated miss of a rule that text already states, propose a check: a hook, lint rule, test or CI gate. Name the check and where it runs. Propose more text only when no check can catch the miss.
4. Ask the user to decide each proposal: accept, decline, or later.
5. Set the `- Status:` line of each file the user decided on to the status and today's date in UTC (`date -u +%F`), for example `- Status: accepted 2026-12-06`, and change nothing else in it:
   - `accepted` or `declined` for the user's decision;
   - `proposed` for a proposal the user left for later;
   - `done` for an `accepted` cause whose change the user says has shipped, keeping its accepted date: `- Status: done 2026-12-06`.
6. Make no other change. The user's yes is the gate: each accepted proposal becomes its own task, which the user starts.
