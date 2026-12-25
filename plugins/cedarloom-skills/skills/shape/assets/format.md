<!--
The shape format template: how one bulk message of settled decisions and open questions looks.
HTML comments like this one are stripped from the output.

Placeholders, each written {{name}}:
- Whole text:
  - {{summary}}: overall summary of where things stand
  - {{decisionCount}}: number of settled decisions
  - {{questionCount}}: number of open questions
  - {{answer}}: sample reply taking every recommendation (e.g. `1 yes, 2 B`, or `ok` when no questions)
  - {{#hasDecisions}} ... {{/hasDecisions}}: shown only when decisions is non-empty
  - {{#hasQuestions}} ... {{/hasQuestions}}: shown only when questions is non-empty
  - {{#noQuestions}} ... {{/noQuestions}}: shown only when questions is empty
  - {{#decisions}} ... {{/decisions}}: repeated per settled decision
  - {{#questions}} ... {{/questions}}: repeated per open question
- In {{#decisions}}:
  - {{id}}: decision identifier (D1, D2, ...)
  - {{topic}}: topic name (optional; guard with {{#hasTopic}} ... {{/hasTopic}})
  - {{title}}: short decision title
  - {{decision}}: what was decided
  - {{reason}}: why it was decided
  - {{confidence}}: high, medium, or low
  - {{#hasPros}} ... {{/hasPros}} and {{#pros}} ... {{/pros}} with {{text}}: pros list
  - {{#hasCons}} ... {{/hasCons}} and {{#cons}} ... {{/cons}} with {{text}}: cons list
- In {{#questions}}:
  - {{n}}: 1-based question number
  - {{topic}}: topic name (optional; guard with {{#hasTopic}} ... {{/hasTopic}})
  - {{question}}: the open question
  - {{context}}: why it is open
  - {{recommended}}: recommended option key or short answer
  - {{reason}}: why it is recommended
  - {{confidence}}: high, medium, or low
  - {{#hasOptions}} ... {{/hasOptions}} and {{#options}} ... {{/options}}: repeated per option
- In {{#options}}:
  - {{key}}: reply key (A, B, yes, no)
  - {{text}}: option description
  - {{#hasPros}} ... {{/hasPros}} and {{#pros}} ... {{/pros}} with {{text}}: option pros
  - {{#hasCons}} ... {{/hasCons}} and {{#cons}} ... {{/cons}} with {{text}}: option cons

Each question must show {{n}}, {{question}}, {{#options}} with {{key}} and {{text}},
{{recommended}}, and {{confidence}}, so replies such as `1 B` or `ok` match what the reader saw.

A line holding only a section tag prints nothing, and runs of blank lines collapse to one.
A shorthand fragment template without {{#questions}} or {{#decisions}} replaces only the
question block inside this default template.
-->
{{summary}}

{{#hasDecisions}}
## Decisions made ({{decisionCount}})

{{#decisions}}
- **{{id}}{{#hasTopic}} [{{topic}}]{{/hasTopic}} {{title}}:** {{decision}} (confidence: {{confidence}})
  - Why: {{reason}}
{{#hasPros}}
  - Pros:
{{#pros}}
    - {{text}}
{{/pros}}
{{/hasPros}}
{{#hasCons}}
  - Cons:
{{#cons}}
    - {{text}}
{{/cons}}
{{/hasCons}}

{{/decisions}}
{{/hasDecisions}}

{{#hasQuestions}}
## Needs your decision ({{questionCount}})

{{#questions}}
{{n}}. {{#hasTopic}}[{{topic}}] {{/hasTopic}}**{{question}}** {{context}}
{{#options}}
   - {{key}}: {{text}}
{{#hasPros}}
     - Pros:
{{#pros}}
       - {{text}}
{{/pros}}
{{/hasPros}}
{{#hasCons}}
     - Cons:
{{#cons}}
       - {{text}}
{{/cons}}
{{/hasCons}}
{{/options}}
   - Recommended: {{recommended}} (confidence: {{confidence}}). {{reason}}

{{/questions}}

Answer in one reply, for example `{{answer}}`{{#hasDecisions}} or `override D1: ...`{{/hasDecisions}}, or `ok` to accept all{{#hasDecisions}} decisions and{{/hasDecisions}} recommendations.
{{/hasQuestions}}
{{#hasDecisions}}
{{#noQuestions}}
Reply `ok` to accept all decisions, or `override D1: ...` to change any decision.
{{/noQuestions}}
{{/hasDecisions}}
