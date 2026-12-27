# 0019: The flow editor canvas

Builds on [0013](0013-flow-templates-and-run-journal.md) and [0017](0017-app-in-this-repository.md): the app's `/flows` view draws and edits a flow template, and the template as `cedarloom flow save` writes it stays the one source of truth.

## Context

A flow such as `builtin/implement-review` has fourteen steps and more than twenty lines between them: the way a good run takes, ways back to an earlier step and ways past steps. Placed in ranks by a graph layout, the steps stand apart from the part of the work they belong to, and lines run behind cards, so nobody can follow where one goes. Zoom, pan, keyboard focus and connecting steps by dragging are what a canvas library brings.

## Decision

- The canvas is [React Flow](https://reactflow.dev) (`@xyflow/react`, MIT). [dagre](https://github.com/dagrejs/dagre) (`@dagrejs/dagre`, MIT) puts the steps in order; the app places them and draws the lines itself. Both are pinned in the workspace catalog.
- A step takes an optional `stage`, the name of the part of the flow it belongs to. It changes no run: the hash an open run holds leaves it out, so a run goes on when a stage is renamed. A step without one joins the stage of the step before it, and a flow that names none gets its stages from the kinds of its steps.
- A flow has two views. Overview opens first and answers where the tasks are: the stages side by side without lines, each way back or past steps a label that names its target, and below 700 pixels one stage under the other. The tasks of a step have a place of one size on its card, so a task that starts or ends moves nothing; what has no room there is a count that opens the list over the page. A click on a step opens it in Steps, the view to follow and to edit.
- The view Steps shows the stages in one column, each a box around its cards. The way that meets the most steps runs straight down the column. A way back runs in a lane on the left, a way past steps in a lane on the right, and each names its outcome and its target. Lanes lie outside the boxes, so no line crosses a card; a browser test compares the drawn lines with the cards of every shipped flow.
- All cards have one size, whatever they hold: an icon, the name, one line on what the step does, and up to eight squares for the tasks running there, stuck ones first. An end is a word on the step that leads to it, and only a draft shows the ends as cards too, to select, connect and remove them. `fail` into an end shows in the panel alone, since almost every step has it.
- A parallel step is a box around its branches: side by side in Steps, one under the other in Overview. From five branches on it is folded and opens on a click. A step of a branch has an address of its own, `<parallel step>/<branch>/<step>`, and is edited in the panel by the same functions as a step of the flow, on the branch as a flow of its own.
- A chain's page shows each flow as a box with its stages and the tasks the chain runs there, in the same place of one size as in Overview, and what starts the next flow.
- Hovering or selecting a step fades the lines of the others. The lines the running tasks took, as the run journal lists their steps, are marked.
- On a draft, a drag from one step to another asks which outcome leads there. The canvas changes the draft through the same functions as the step panel and the Definition tab, so all three show one template.
- The panel beside the canvas belongs to the selected step, or to the flow settings when none is selected. A built-in template shows them to read, with Duplicate to edit; a draft shows only the fields of the step's kind. The palette adds a step after the selected one, connected and in its stage.
- Every change of a draft, from the canvas, the panel or the Definition tab, goes on one undo history kept in the page. A changed draft goes to `cedarloom flow validate` (the template on stdin) once editing pauses; the refusal names the step the CLI's message names, and the canvas marks that step.
- The page view is as tall as the flow and scrolls with the page. Full screen zooms and pans, with a minimap.

## Consequences

- The UI bundle holds React Flow, its store (`zustand`) and d3's zoom and drag parts, and dagre and its graph library.
- Steps cannot be moved by hand: a place that is free to choose cannot keep the lines off the cards. The order follows from the outcomes, the grouping from the stage names, so everyone sees the same picture of a flow.
- The tasks inside a parallel step count on its box, not on the steps of its branches: the run list does not say which branch a step ran in.
- A flow with many ways back is wider, one lane for each that overlaps another. On a phone the canvas scrolls sideways in its own box.

## Rejected options

- **elkjs** for the layout. Its layered layout routes edges around nodes, but its license, EPL-2.0 or GPL-3.0, is outside the dependency allow-list.
- **dagre's own places and edge routes.** Its edges bend at the ranks they pass and know nothing of the cards' and stages' boxes there.
- **An own canvas.** Zoom, pan, a minimap, hit testing and drag to connect are what React Flow is.
- **Positions in the flow file**, under a `layout` key or on each step. The schema and every reader of the file would change for something the order and the stages already say.
