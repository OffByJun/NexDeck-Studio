# NexDeck Studio

A local desktop IDE for building web presentations. Not a PowerPoint clone — there is no `.pptx`
import or export, and there never will be. The deliverable is a self-contained web presentation,
authored visually, extensible in code, and editable by an AI agent through the same command system
the UI uses.

## Status

Phase 1 (foundation) is complete and verified end to end. Phases 2 (basic editor) and 3 (styling and
components) are largely in place. See [docs/roadmap.md](docs/roadmap.md) for exactly what works,
what is stubbed, and what has not been started.

What runs today:

- Create, save, close and reopen a project; edits survive the round trip.
- Slides: create, duplicate, reorder, delete — all undoable.
- Layers: text, shapes, lines. Select, move, resize, rotate, group, align, distribute, duplicate.
- Auto layout: flex and grid containers, hug/fill sizing, min/max, aspect ratio.
- Components: promote a layer to a master, place instances, variants, properties, per-instance
  overrides that survive a master edit, and detach.
- A theme of design tokens; editing one restyles every slide that uses it.
- An asset browser: images, video, audio and fonts are copied into the project folder, deduplicated
  by content hash, and served to the canvas over a path-guarded custom protocol.
- Timeline animation: keyframes, easing including springs, presets with stagger, scrubbing and
  playback — and the exported deck runs the identical evaluator.
- Interactions: Event -> Condition -> Action, with deck variables — authored in the inspector,
  previewable on the canvas, and running in the exported deck through the same evaluator.
- Data binding: JSON, CSV and REST sources with offline snapshots; bind any property, or repeat
  a layer once per row.
- Export a standalone HTML presentation — one file or a hosted folder — that runs in any browser
  with no server, no install and no external requests.
- Undo/redo with gesture merging, incremental save, crash-recovery snapshots.
- A secured Electron shell: sandboxed renderer, validated IPC, path allow-listing, strict CSP.

## Requirements

- Node.js 22 or newer
- pnpm 11 or newer
- Windows (the packaging target; the codebase itself is platform-neutral)

## Getting started

```bash
pnpm install
```

The first install downloads the Electron binary (~120 MB). If it is skipped, run:

```bash
node node_modules/electron/install.js
```

Then start the app in development mode:

```bash
pnpm dev
```

## Commands

| Command           | What it does                                                       |
| ----------------- | ------------------------------------------------------------------ |
| `pnpm dev`        | Runs the app with hot reload for main, preload and renderer        |
| `pnpm build`      | Builds all three bundles into `apps/desktop/out`                   |
| `pnpm package`    | Builds and produces an unpacked Windows app in `release/`          |
| `pnpm typecheck`  | Type-checks every package and the app                              |
| `pnpm test`       | Runs the unit and integration suite                                |
| `pnpm test:smoke` | Builds, launches the real app, and drives it through the IPC API   |
| `pnpm lint`       | ESLint over the whole repo                                         |
| `pnpm format`     | Prettier, in place                                                 |
| `pnpm verify`     | Format check, lint, typecheck and tests — run this before a commit |

## Project format

A project is a folder, not a file:

```
MyPresentation.nexdeck/
├─ project.json      slide order, viewport, settings
├─ theme.json        design tokens
├─ manifest.json     asset index
├─ slides/           one readable JSON file per slide
├─ components/       master components
├─ assets/           imported files
└─ recovery/         crash-recovery snapshots
```

Every file is pretty-printed JSON with a `schemaVersion`. That is deliberate: it makes autosave
incremental (editing one slide rewrites one file), diffs reviewable in git, and a damaged file
recoverable without losing the rest of the deck.

## Architecture

The rule the whole design hangs on: **nothing changes a document except a command.** The UI, the
menu, keyboard shortcuts, the CLI, MCP, plugins and AI agents all go through the same registry, so
every change is validated, undoable, diffable and auditable by construction.

See [docs/architecture.md](docs/architecture.md) for the layering, the dependency rules, and the
reasoning behind the significant decisions.

## Repository layout

```
apps/desktop/          Electron app: main, preload, renderer
packages/shared/       ids, Result, geometry, property paths
packages/document-schema/  the document model and its validation
packages/document-core/    pure tree operations, matrices, hit testing
packages/command-system/   command registry, session, undo/redo
packages/history/          the generic undo stack
packages/layout-engine/    computes boxes: flex, grid, hug, fill, constraints
packages/component-engine/ master/instance expansion, variants, overrides
packages/project-io/       save, load, migrate, recover
packages/renderer-core/    document -> CSS and content descriptors, shared by editor and exporters
packages/animation-core/   the keyframe evaluator, shared by editor and exported deck
packages/interaction-core/ the interaction evaluator and the event/action registry
packages/data-core/        data sources, bindings and repeater expansion
packages/exporter-core/    standalone HTML export and the embedded player
scripts/                   build helpers and the smoke test
```

## A note on this checkout

The repo lives on an exFAT volume, which cannot create symlinks, so pnpm runs with
`nodeLinker: hoisted` and internal `@nexdeck/*` packages are wired through
[`scripts/aliases.mjs`](scripts/aliases.mjs) instead of `workspace:*` dependencies. Moving the repo
to an NTFS volume would let us switch back to normal workspace links; nothing else depends on the
arrangement.
