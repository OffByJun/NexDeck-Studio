# Architecture

## The one rule

**Nothing changes a document except a command.**

Every mutation path — toolbar button, menu item, keyboard shortcut, inspector field, canvas drag,
CLI invocation, MCP tool call, plugin, AI agent — resolves a handler from the same
`CommandRegistry` and applies it through the same `DocumentSession`. There is no second way in.

That is not architectural taste. It is what makes the rest of the product's promises mechanical
rather than aspirational:

- **Everything is undoable.** Undo is not a feature each editor affordance has to remember to
  support; a handler returns its own inverse commands, so a new command is undoable the day it is
  written.
- **AI edits are safe.** An agent proposes commands. They are schema-validated, applied to a scratch
  document, checked by the document validator, and only then committed — or rejected whole. The
  agent never writes a file and never sees a mutable document.
- **What you see is what exports.** The canvas and the exporters both render through
  `renderer-core`. There is no separate export renderer that could drift.

## Layering

Dependencies point in one direction only. A package may import from anything below it and nothing
above it.

```
apps/desktop  (Electron main, preload, React renderer)
      │
      ├─ project-io        save / load / migrate / recover      ← Node-shaped, injected FS
      ├─ renderer-core     document -> CSS
      ├─ layout-engine     computed boxes: flex, grid, hug, fill
      ├─ component-engine  master/instance expansion, variants, overrides
      │
      ├─ command-system    registry, session, transactions, diff
      │        └─ history  generic bounded undo stack
      │
      ├─ document-core     tree ops, matrices, bounds, hit testing
      │
      ├─ document-schema   the model, Zod schemas, validation, migration
      │
      └─ shared            ids, Result, geometry, property paths
```

Two consequences worth stating explicitly:

- `document-schema` and `document-core` know nothing about React, Electron, or any renderer. The
  same code runs in the editor, in a headless CLI export, and inside the AI preview sandbox.
- `project-io` takes a `FileSystemAdapter` rather than calling `node:fs`. That is why the whole
  save/reload/recover cycle is tested in memory, and why the renderer can never reach the disk.

## The document model

```ts
NexDeckDocument {
  project     // slide order, viewport, settings — small, so autosave stays incremental
  theme       // design tokens
  slides      // Record<slideId, SlideData>
  components  // master components
  assets      // asset manifest
}
```

### Flat nodes, not a nested tree

A slide stores `nodes: Record<nodeId, SceneNode>` plus a `rootId`. Children are referenced by id in
`childIds`, and each node carries `parentId`.

Nesting would have been the obvious shape. Flat storage wins because:

- Reparenting is a local edit to three records, not a subtree move.
- A command payload names ids; it never carries a subtree.
- A slide file diff reads as "these three nodes changed" rather than a re-indented blob.

The cost is that the parent/child links can disagree. That is why `mutations.ts` is the only module
allowed to reshape the hierarchy, and why `validateSlideTree` checks link symmetry, cycles and
reachability.

### Identity is a UUID, forever

Not a name, not an array index. Renaming a layer or reordering slides must not invalidate an
animation binding, an interaction target, or an entry sitting in the undo stack. Slide _files_ are
named `003-demo.json` for browsability, but that name is cosmetic — identity is the `id` inside.

### Node types are data

`NodeTypeRegistry` maps a type string to a Zod schema for its `props` plus its capabilities. The
built-in types register themselves exactly the way a plugin will. Nothing switches on a type string;
the inspector, validator and exporters read the registry.

## Commands, inverses and history

A handler receives an immutable context and returns:

```ts
{
  document,     // the new document
  editor?,      // new selection / active slide
  inverse,      // commands that undo this one
  forward?,     // the replayable form, when this command generates identity
  changes,      // what was touched, for incremental save and selective re-render
  mergeKey?,    // collapses a drag into one undo entry
}
```

Three decisions in there are load-bearing.

**Undo is inverse commands, not snapshots.** Holding 500 snapshots of a 100-slide deck is
expensive; inverse commands are small and serializable, which is also what lets an AI preview show
what undo would do.

**`forward` exists because identity generation is not replayable.** `node.create` without an
explicit id mints a UUID. Redoing the raw command would produce a _different_ node and orphan every
binding pointing at the first one. Handlers that generate ids return a normalized command with the
ids pinned, and history stores that. `node.duplicate` and `slide.duplicate` go further and store
`node.restore` / `slide.restore` commands carrying the exact records.

**Merging concatenates, it does not replace.** A run of ten +5px moves must undo by 50px and redo by
50px. Keeping only the newest forward payload (or only the oldest inverse) is wrong in one direction
or the other, so the merged entry carries the whole run: forwards in order, inverses reversed.

### Transactions

`session.transaction([...])` applies a list atomically and records one history entry. Either
everything applies or the document is untouched. This is what makes "accept the AI's change" or
"group these five nodes" a single decision rather than a partially applied mess.

### Transient commands

`selection.set`, `editor.setActiveSlide` and friends are marked `transient`. They flow through the
same pipeline — so an agent can steer the editor — but never enter history and never mark the
project dirty. Clicking a layer must not trigger an autosave.

## Derivations, not stored state

Two things the canvas draws are computed on the way to the screen and never written to the document:

| Derivation          | Produced by                         | Why it is not stored                                                                                                     |
| ------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Component expansion | `component-engine/expandComponents` | An instance is one node on disk. If its children were stored, a master edit would need a sync pass that can fall behind. |
| Layout results      | `layout-engine/deriveLayout`        | The authored `transform` must survive. Writing computed boxes back would bake one viewport's layout into the file.       |

| Data binding | `data-core/applyData` | A repeater turns one authored card into twelve. Storing the twelve would make the file a render target instead of a source. |
| Animation | `animation-core/applyAnimation` | The playhead must not dirty the project, and stopping playback must return to the authored state exactly. |

They compose in a fixed order — **data, expand, lay out, animate**. Data is first because a repeater decides how many nodes exist at all, and every later stage needs the final set. A container that hugs an instance
needs the instance's children before it can be measured; animation runs last because a keyframe
overrides the value layout produced.

Both return a _derived slide_ with the same node ids as the authored one. That is the trick that
keeps the rest of the system simple: `document-core`'s geometry functions stay ignorant of layout
and components, the canvas hit-tests the derived slide, and commands keep targeting the authored
one. Ids created by expansion are marked (`instanceId::masterNodeId`), so the canvas can map a click
on an instance child back to the instance the document actually contains.

## Deciding and acting are different jobs

The interaction evaluator (`interaction-core/src/runtime.js`) resolves an interaction into a list
of **intents** — "go to slide X", "set variable Y" — and performs none of them. The host does
that, and the host differs: the editor previews, the exported deck really navigates.

Splitting there rather than at the top means the interesting part — which interactions match,
whether the condition passes, what the parameters interpolate to — has exactly one
implementation, and it is the one the tests exercise. Only the small, obviously different tail
is written twice.

Variable mutation is the exception that proves the rule: `setVariable` and friends _are_ applied
inside the evaluator, because they are pure and both hosts need identical semantics —
particularly the numeric coercion, without which "add 1 to a variable that arrived as text"
quietly concatenates.

## One evaluator, three consumers

Animation is the place where "what you see is what exports" is easiest to break, so it is the place
where the sharing is most literal: `animation-core/src/runtime.js` is _plain JavaScript_, and

- the editor imports it to sample the slide at the playhead,
- the exported player receives its **source text**, inlined into a `<script>` tag,
- the tests call it directly.

The alternative — hand the animation to the Web Animations API for playback, and sample separately
for scrubbing — needs two implementations of every easing curve and every interpolation rule. They
would agree until they didn't, and the disagreement would surface in an exported file, after the
author had already sent it to someone.

The evaluator samples rather than schedules: `sampleTimeline(timeline, timeMs)` returns the values
at an instant. Playback is then just "advance a number and re-sample", which is also exactly what
scrubbing is, and what frame-accurate video export will be.

Because the file must parse both as an ES module and as a classic script, it carries an explicit
`/* NEXDECK_RUNTIME_MODULE_BOUNDARY */` marker where the exporter cuts. A marker rather than a regex
over `export`: the cut point is a decision recorded in the file, not a guess made by the tool
reading it.

## What you see is what exports

The canvas and the HTML exporter share three things, and that is the whole mechanism:

1. `nodeToCss` — how a node's box and paint become CSS.
2. `describeNodeContent` — a renderer-agnostic descriptor of what goes _inside_ a node. The editor
   materialises it with React; the exporter renders it to strings. Neither owns the structure.
3. The derivation order — expand components, then compute layout.

One deliberate difference remains. The layout engine runs without a DOM during export, so `hug`
text cannot be measured; the exporter emits `height: auto` / `width: max-content` for those nodes
and lets the browser do the same job the editor's DOM measurer does. Baking in the editor's measured
pixels would have been worse: it would freeze a headline at whatever size it happened to have when
it was typed.

The editor's Content-Security-Policy applies to the _editor_. An exported deck is an ordinary web
page — the smoke test loads it in a separate session partition for exactly that reason, because
running it under the editor's CSP would be testing a environment no reader will ever be in.

## Value resolution order

A rendered property is resolved in this order, and each stage is inspectable:

```
Base property → Layout result → Component variant → Interaction state → Animation output → Script override
```

The authored `transform.width` is never overwritten by a computed layout size. Layout results live
beside the document, not inside it. That separation is what keeps the debugger honest and what lets
`hug`/`fill` sizing coexist with a stable authored fallback.

## Saving

- **Atomic.** Every write goes to a temp file and is moved into place. An interrupted save leaves
  the previous file intact, never a truncated one.
- **Incremental.** The accumulated `ChangeSet` decides which files are rewritten. Editing one slide
  in a 100-slide deck rewrites one file.
- **Ordered.** Slide files are renamed to match the presentation order, and stale files are removed
  only after their replacements exist.

### Autosave is a snapshot, not a save

Autosave writes to `recovery/`, never over the user's files. The user chose when to save; the app's
job is to make sure a crash cannot cost them work, not to overwrite their decision. On open, a
snapshot newer than `project.json` triggers a restore offer. Restoring loads it into memory marked
_dirty_ — the files are only touched if the user then saves.

### Migration exists from day one

Every file carries `schemaVersion`. `migrateRecord` walks registered migrations forward. A file from
a _newer_ build is a hard error rather than a best-effort read: opening a v3 project in a v1 app and
saving it would silently destroy every field v1 does not understand.

## Electron security posture

The renderer is treated as untrusted from the start, because it will eventually run project content,
user CSS, user scripts and third-party plugins.

- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, no `webviewTag`.
- The preload exposes a fixed set of methods and nothing else — no `require`, no `ipcRenderer`, no
  `process`. The smoke test asserts this.
- The IPC contract is split so the preload bundle carries **no** runtime dependencies. Validation
  schemas live in `schemas.ts`, imported only by main. (The first smoke run caught this: a Zod import
  in the contract made the preload unloadable in the sandbox.)
- Every request is parsed against a `.strict()` schema in main before a handler runs.
- `PathGuard` allow-lists filesystem access to roots the user picked in a native dialog. Everything
  else is refused with a message that says what to do instead.
- External links must be `http(s)`. `file:` and custom protocols are refused.
- A strict CSP; `unsafe-inline` is granted to styles (the editor writes computed styles) and never
  to scripts.
- Project assets are served over a custom `nexdeck-asset://` scheme rather than by widening the CSP
  to `file:`, which would expose the whole disk to anything running in the page. The URL carries an
  opaque token, not a path, and the handler resolves it only inside the assets folder of a project
  the user opened. It is allowed in `img-src`/`media-src`/`font-src` and deliberately **not** in
  `connect-src`: the app loads assets, it does not fetch them.
- All permission requests are denied.

## Testing strategy

- **Unit and integration** (`pnpm test`, Vitest): the document model, tree mutations, every command
  including undo _and_ redo, the history stack's merge semantics, and the full save/load/recover
  cycle against an in-memory filesystem.
- **Smoke** (`pnpm test:smoke`): launches the real built app and drives it through `window.nexDeck`
  from inside the renderer — create, edit, save, reopen, snapshot — and asserts that the security
  guards refuse what they should. A green unit suite says nothing about whether the app boots; this
  does.

## Known gaps

Listed honestly in [roadmap.md](roadmap.md). UI affordances for unimplemented features are disabled
with a tooltip explaining why, rather than present and inert.
