# Roadmap and current state

An honest inventory. "Works" means it is exercised by a test or was verified by hand in the running
app; anything else is listed as not started.

## Phase 1 — Foundation ✅ complete

| Item                                 | State | Evidence                                            |
| ------------------------------------ | ----- | --------------------------------------------------- |
| Monorepo, TypeScript, ESLint, Vitest | Works | `pnpm verify`                                       |
| Document schema + validation         | Works | `document-schema/src/document.test.ts`              |
| Schema migration machinery           | Works | Rejects newer formats; no migrations registered yet |
| Command system + registry            | Works | `command-system/src/session.test.ts`                |
| Undo / redo, gesture merging         | Works | Includes redo-identity and merge-accumulation tests |
| Transactions (atomic, one undo step) | Works | Rollback verified on partial failure                |
| Project save / load                  | Works | `project-io/src/project-io.test.ts`                 |
| Incremental save, file renaming      | Works | Reorder renames files, leaves no strays             |
| Atomic writes                        | Works | Temp file + move; no `.tmp` left behind             |
| Crash recovery snapshots             | Works | Offer/restore/prune/discard all tested              |
| Electron shell, secure IPC           | Works | `pnpm test:smoke`, 12/12 checks                     |
| Windows `.exe` run                   | Works | Smoke test launches the real binary                 |

## Phase 2 — Basic editor 🟡 mostly complete

Working: slide list (create/duplicate/reorder/delete), layer tree with visibility and lock, canvas
with zoom/pan/fit, marquee and shift selection, click-through into groups, move, resize with aspect
and centre modifiers, rotate with 15° snapping, grid snapping, smart alignment guides, group and
ungroup, align (6 ways), distribute, duplicate, inline text editing, inspector for transform, fill,
stroke, radius and text, arrow-key nudging, and a status bar showing save state and undo depth.

Not done yet:

- **Multi-node resize.** Resize handles appear only for a single selection. Resizing a group of
  nodes needs proportional redistribution that is not written.
- **Drag-and-drop reordering** in the slide and layer panels (buttons work; dragging does not).
- **Slide thumbnails.** The panel shows a placeholder rectangle, not a render.
- **Image assets.** `image` nodes render a labelled placeholder; there is no asset import pipeline.
- **Rich text.** Text is plain. The `richText` field exists in the schema and is unused.

## Phase 3 — Styling and components 🟡 mostly complete

| Item                                           | State | Evidence                                       |
| ---------------------------------------------- | ----- | ---------------------------------------------- |
| Layout engine (absolute / flex / grid)         | Works | `layout-engine/src/compute.test.ts` (26 tests) |
| Hug / fill / min / max / aspect ratio          | Works | Same; DOM text measurement wired in the editor |
| Auto layout UI                                 | Works | Inspector → Layout of children, Sizing         |
| Component master / instance                    | Works | `component-engine/src/component.test.ts`       |
| Variant axes and variant overrides             | Works | Same                                           |
| Component properties with bindings             | Works | Same                                           |
| Instance overrides survive a master edit       | Works | Same — the Phase 3 acceptance criterion        |
| Detach instance                                | Works | Same, with undo back to the instance           |
| Components saved as one file each              | Works | `project-io` test + smoke test                 |
| Theme token editor (colour / spacing / radius) | Works | Inspector, when nothing is selected            |

How the pieces fit: instances are a **single node** on disk, expanded into children at render time
by `component-engine`, then measured by `layout-engine`. Both are derivations, like layout results —
neither can ever be written back to the file. That is what makes a master edit propagate while a
local override sticks.

Not done yet:

- **Selecting inside an instance.** Instance children exist only in the derived slide, so clicking
  one selects the instance. Overrides are edited through the instance's inspector, which lists them
  with a Reset button. Per-child selection needs a stable derived-selection model.
- **Adding variant axes and properties from the UI.** The engine supports both and they are
  exercised by tests through `component.update`; there is no editor for them yet.
- **Token references from the inspector.** Node fills take a literal colour today. The document
  model and `renderer-core` already resolve `{ $token }`, so this is a picker, not a redesign.
- **Rich text.** Text is plain.

### Asset browser ✅

| Item                                        | State | Evidence                                    |
| ------------------------------------------- | ----- | ------------------------------------------- |
| Import copies files into the project folder | Works | Smoke test                                  |
| Content-hash deduplication                  | Works | Smoke test — re-importing reuses the copy   |
| Dimensions from PNG/JPEG/GIF/WebP/SVG       | Works | Smoke test parses a real 1×1 PNG            |
| `nexdeck-asset://` protocol, path-guarded   | Works | Smoke test: serves, and refuses `..` escape |
| Import / delete / replace / retag, undoable | Works | `command-system/src/handlers/asset.test.ts` |
| Missing-file and unused-asset detection     | Works | Smoke test + panel badges                   |
| Images render on the canvas                 | Works | Placed at their natural aspect ratio        |

Not done in the asset area:

- **Drag and drop** from the OS into the canvas. The IPC channel already accepts explicit
  `sourcePaths`, so the wiring is a renderer-side drop handler.
- **Video, audio and font assets** import and are listed, but only images can be placed on a slide.
  The Place button says so rather than being hidden.
- **Thumbnail cache and image compression.** Thumbnails are the original file scaled by CSS, which is
  fine at these sizes and wasteful at 4K.

## HTML export ✅ (brought forward from Phase 8)

Built before the animation phase on purpose: `renderer-core` was already complete, so exporting now
proves "what you see is what exports" while the rendering path is still simple — and it means the
animation runtime gets written once, for both preview and export, instead of twice.

| Item                                            | State | Evidence                                   |
| ----------------------------------------------- | ----- | ------------------------------------------ |
| Single self-contained `.html`                   | Works | `exporter-core` tests + smoke test         |
| Folder output with `assets/` for static hosting | Works | `exporter-core` tests                      |
| Asset embedding: embed / link / auto by size    | Works | `exporter-core` tests                      |
| Base URL for sub-path hosting (GitHub Pages)    | Works | `exporter-core` tests                      |
| Components and auto layout render identically   | Works | Same two derivations as the canvas         |
| Keyboard, click and hash navigation             | Works | Smoke test loads the file in a real window |
| Speaker notes, progress bar, fullscreen         | Works | N toggles notes, F toggles fullscreen      |
| HTML escaping of all user content               | Works | `exporter-core` test with a script payload |
| Minify, slide subset, notes on/off              | Works | `exporter-core` tests                      |

The exported page shares one thing with the canvas that matters: both call `describeNodeContent`
from `renderer-core` for a node's inner structure. Before that existed the two had separate copies
of "an ellipse is an SVG with an ellipse in it", and any divergence would only have surfaced in an
exported file — the worst place to find it.

Not done in export:

- **PDF, PNG, video.** These need Playwright and FFmpeg driving the exported HTML. The HTML export is
  the input they all consume, which is why it came first.
- **Slide transitions** are a CSS fade for every slide; the authored `transition` data is not read
  yet. It arrives with the animation runtime.
- **Fonts** are listed as used assets and exported, but no `@font-face` rules are emitted, so a
  custom font falls back to the system stack.

## Phase 4 — Animation ✅ complete

| Item                                             | State | Evidence                                        |
| ------------------------------------------------ | ----- | ----------------------------------------------- |
| Keyframe evaluator (sampling, not scheduling)    | Works | `animation-core/src/runtime.test.ts`            |
| Easing: bezier presets, custom, spring, steps    | Works | Same                                            |
| Interpolation: numbers, colours, arrays, objects | Works | Same                                            |
| Loop / ping-pong / time scale                    | Works | Same                                            |
| Animation as a derivation (never saved)          | Works | Same — authored transform untouched             |
| Keyframe commands, all undoable                  | Works | `command-system/src/handlers/animation.test.ts` |
| Animation presets (6), with stagger              | Works | Same                                            |
| Timeline panel: rows, keyframes, drag, scrub     | Works | Manual                                          |
| Playback in the editor                           | Works | rAF advancing the playhead                      |
| Animation survives export and runs               | Works | Smoke test loads the deck and reads the DOM     |
| Editor and export sample identically             | Works | Smoke test asserts the exact same value         |
| Curve editor with draggable bezier handles       | Works | Graph is drawn by sampling the real evaluator   |
| Spring parameters (stiffness/damping/mass)       | Works | Live sliders, curve redraws                     |
| Presentation step authoring UI                   | Works | Markers on the timeline; click to preview       |
| Step auto-advance                                | Works | Exported and scheduled by the player            |
| Slide transitions authored and played            | Works | Smoke test reads the computed transition        |
| Every animatable property applied in the player  | Works | `animation-core/src/css-properties.test.ts`     |
| `@font-face` for exported fonts                  | Works | `exporter-core` test                            |

**The decision that shapes this phase:** the evaluator is a _sampler_, not a scheduler. Given a
timeline and a time it returns the values at that instant — so scrubbing, playing, stepping and (in
future) frame-accurate video export are all the same operation.

It is also literally one file: `animation-core/src/runtime.js` is plain JavaScript, imported by the
editor and inlined _as source_ into the exported player. Using WAAPI for playback and a separate
sampler for scrubbing would have been the obvious route and would have guaranteed drift between the
two — visible only in an exported file.

The CSS mapping is shared the same way the evaluator is: `animation-core/src/css-properties.js` is
plain JavaScript that the editor imports and the exporter inlines, so "what does an animated
`style.blur` become" has exactly one answer. Composite properties (one corner of a radius, one fill
of several) need the node's other values to render, so the mapping _reports_ them rather than writing
a half-correct declaration, and the player warns once instead of silently doing the wrong thing.

Deliberately out of scope for this phase — scope decisions, not unfinished edges:

- **Text animation** per character or word, and procedural animation (noise, follow-path,
  audio-reactive). These need a per-character render path that does not exist yet; they belong with
  the rich-text work rather than bolted onto the current text node.
- **Nested timelines and time remapping.** One timeline per slide covers presentation work; nesting
  would complicate the evaluator for a case no deck has needed.

## Phase 5 — Interactions and data ✅ complete

### Interactions

| Item                                            | State | Evidence                                     |
| ----------------------------------------------- | ----- | -------------------------------------------- |
| Event -> Condition -> Action model              | Works | `interaction-core/src/runtime.test.ts`       |
| 8 triggers, 13 actions, from a registry         | Works | Same; the UI builds its pickers from it      |
| Full condition tree editor (compare/and/or/not) | Works | `ConditionEditor.tsx`                        |
| `{{ vars.x }}` parameter references             | Works | `interaction-core` tests                     |
| Project variables, typed, with an editor        | Works | `command-system/.../interaction.test.ts`     |
| Interactions run in the exported deck           | Works | Smoke test clicks the real deck              |
| Interaction preview in the editor               | Works | Toolbar toggle; same evaluator, editor state |

### Data binding

| Item                                      | State | Evidence                                  |
| ----------------------------------------- | ----- | ----------------------------------------- |
| Sources: inline JSON, CSV text, REST      | Works | `data-core/src/data.test.ts`              |
| RFC 4180 CSV parsing (quotes, CRLF)       | Works | Same                                      |
| Field binding with fallbacks              | Works | Same                                      |
| Repeaters — one copy per row              | Works | Smoke test reads the exported DOM         |
| Offline snapshots, undoable refresh       | Works | `data-core` tests                         |
| Data panel with live payload preview      | Works | Shows what each source resolves to        |
| Binding UI with per-binding value preview | Works | Inspector                                 |
| Data renders in the exported deck         | Works | Smoke test: 3 rows, 3 nodes, right fields |

The derivation chain is now four deep and the order is fixed: **data, components, layout,
animation**. Data runs first because a repeater decides how many nodes exist at all, and
everything downstream needs the final set. Animation runs last because a keyframe overrides what
layout produced.

Three decisions worth recording:

- **The evaluator decides; the host acts.** `resolveIntents` returns "go to slide X" and touches
  nothing. That is why the editor preview is genuine evidence the export works — only the small,
  obviously different tail is written twice.
- **Comparisons are loose.** The condition UI stores values as text, so a strict `===` would make
  every numeric condition silently false: invisible in the editor, wrong on stage.
- **Snapshots live in the project, not a cache.** A REST source that cannot be reached falls back
  to the data it had, so a deck works on a plane and the export has something to bake in.

`openUrl` is deliberately not performed in preview — previewing a deck must not open a browser or
reach the network. The preview says which actions it skipped rather than pretending it ran them.

## Phases 6–8 ⛔ not started

Interactions, data binding, the AI command pipeline, MCP server, CLI, advanced rendering, plugins,
and Windows packaging. The `Present` toolbar button is still disabled with a tooltip saying so.

## Deliberate deviations from the original brief

- **SQLite is not used.** The recent-projects list is a JSON file. SQLite is the right home for the
  search index and thumbnail cache when those exist; a list of 20 paths does not justify a native
  module and a rebuild step on every install. Swapping the store touches one file.
- **Panels are not dockable yet.** The layout is a fixed three-column grid. The panels themselves
  hold no layout logic, so making them dockable later will not require rewriting them.
- **CSS is one token-driven stylesheet**, not CSS Modules per component. Revisit when the panel count
  makes a single file unwieldy.

## Known issues

- The renderer bundle is ~916 kB and not yet code-split. Fine for a desktop app today; worth
  splitting before the Three.js and Monaco dependencies land.
- Full document validation runs after every command. Correct and cheap at current deck sizes; it is
  O(nodes) per pointer event and will need to become sampled or incremental at 100 slides × 200
  nodes. The switch already exists (`validateAfterEachCommand`).
- Flex sizing clamps min/max in a single pass rather than redistributing iteratively the way CSS
  does. A clamped child keeps its bounds and the freed space is left unused — visible and
  predictable, but not pixel-identical to a browser for that edge case.
- The canvas recomputes component expansion and layout for the whole slide on every document change.
  Fine at current sizes; the `ChangeSet` already carries what would be needed to make it incremental.
- Dragging a node inside an auto-layout parent is refused with an explanation rather than reordering
  it. Drag-to-reorder within a flex container is the natural follow-up.
