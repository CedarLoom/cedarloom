# 0019: The flow editor canvas

Builds on [0013](0013-flow-templates-and-run-journal.md) and [0017](0017-app-in-this-repository.md): the app's `/flows` view draws and edits a flow template, and the template as `cedarloom flow save` writes it stays the one source of truth.

## Context

The view drew each template with its own SVG layout code. A template of twenty steps, such as `builtin/deliver`, overflowed its box sideways, and every step's fail edge ran as a long curve into the same terminal steps, so the lower half of the diagram was crossing lines and overlapping labels. Zoom, pan, an overview and connecting steps by dragging would each have grown that code further.

## Decision

- The canvas is [React Flow](https://reactflow.dev) (`@xyflow/react`, MIT), and [dagre](https://github.com/dagrejs/dagre) (`@dagrejs/dagre`, MIT) lays it out in ranks from left to right. Both are pinned in the workspace catalog. React Flow brings zoom (wheel, pinch, buttons), pan (dragging the background, Space and drag), a minimap, keyboard focus and selection of steps and edges, moving steps, and connecting handles by dragging.
- A side outcome is `fail`, `rejected` or `escalated` into a terminal step. It takes no part in the ranking: it shows as a row on its step (`fail → failed`), and its edge is drawn only while its step or its target is hovered or selected. A terminal step only side outcomes reach sits in one lane below the flow, each under its first source.
- Each outcome of a step is a row with a source handle. Dragging a used outcome's handle to a step moves that transition; dragging the new-outcome row asks which unused outcome the schema allows to add. The canvas changes the draft through the same functions as the step panel and the Definition tab, so all three show one template.
- The panel beside the canvas belongs to the selected step, or to the flow settings when none is selected. A built-in template shows them to read, with Duplicate to edit; a draft shows only the fields of the step's kind. A palette adds a step of a kind where it is dropped, or below the selected step with Enter.
- Every change of a draft, from the canvas, the panel or the Definition tab, goes on one undo history kept in the page. A changed draft goes to `cedarloom flow validate` (the template on stdin) once editing pauses; the refusal names the step the CLI's message names, and the canvas marks that step.
- A flow opens fitted when the whole fits at a readable zoom, else at that zoom from its entry side with the selected step in view. Fit to view shows the whole flow.
- Moved steps keep their place while the template stays open in the page, and each unsaved draft keeps its own. The flow file holds no layout: the template schema refuses keys it does not know, and positions in the file would change its `planHash`, which runs and saves compare, whenever a step moves. Reset layout returns to dagre's layout.

## Consequences

- The UI bundle grows by React Flow, its store (`zustand`) and d3's zoom and drag parts, and by dagre and its graph library.
- Auto layout stays the source of every position; a hand-tuned layout cannot be shared through the file.
- A mouse wheel zooms the canvas, and so does a two-finger scroll on a trackpad; panning is by dragging.

## Rejected options

- **elkjs** for the layout. Its layered layout routes edges well, but its license, EPL-2.0 or GPL-3.0, is outside the dependency allow-list.
- **Extending the own SVG layout.** Zoom, pan, a minimap, hit testing and drag to connect are what React Flow is, and maintaining them would grow the code past what the view needs.
- **Positions in the flow file**, under a `layout` key or on each step. The schema, `planHash` and every reader of the file would change for something that does not change how a run goes.
