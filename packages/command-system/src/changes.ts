/**
 * What a command touched.
 *
 * Two consumers depend on this being accurate rather than conservative:
 * incremental save (only the listed slide files get rewritten) and the
 * renderer's selective subscriptions (only the listed nodes re-render). A
 * change set that under-reports causes stale UI and lost edits, so handlers
 * record every record they replace, even when the value happens to be equal.
 */
export interface ChangeSet {
  readonly project: boolean;
  readonly theme: boolean;
  readonly assets: boolean;
  readonly slides: readonly string[];
  readonly components: readonly string[];
  /** Node ids, keyed by the slide they belong to. */
  readonly nodes: Readonly<Record<string, readonly string[]>>;
}

export const EMPTY_CHANGES: ChangeSet = Object.freeze({
  project: false,
  theme: false,
  assets: false,
  slides: Object.freeze([]) as readonly string[],
  components: Object.freeze([]) as readonly string[],
  nodes: Object.freeze({}) as Readonly<Record<string, readonly string[]>>,
});

/** Accumulates changes while a handler (or a transaction) runs. */
export class ChangeRecorder {
  #project = false;
  #theme = false;
  #assets = false;
  readonly #slides = new Set<string>();
  readonly #components = new Set<string>();
  readonly #nodes = new Map<string, Set<string>>();

  project(): this {
    this.#project = true;
    return this;
  }

  theme(): this {
    this.#theme = true;
    return this;
  }

  assets(): this {
    this.#assets = true;
    return this;
  }

  slide(...slideIds: string[]): this {
    for (const id of slideIds) this.#slides.add(id);
    return this;
  }

  component(...componentIds: string[]): this {
    for (const id of componentIds) this.#components.add(id);
    return this;
  }

  /** Recording a node also marks its slide dirty; a node change is a file change. */
  node(slideId: string, ...nodeIds: string[]): this {
    this.#slides.add(slideId);
    let set = this.#nodes.get(slideId);
    if (!set) {
      set = new Set<string>();
      this.#nodes.set(slideId, set);
    }
    for (const id of nodeIds) set.add(id);
    return this;
  }

  merge(other: ChangeSet): this {
    if (other.project) this.#project = true;
    if (other.theme) this.#theme = true;
    if (other.assets) this.#assets = true;
    this.slide(...other.slides);
    this.component(...other.components);
    for (const [slideId, nodeIds] of Object.entries(other.nodes)) {
      this.node(slideId, ...nodeIds);
    }
    return this;
  }

  build(): ChangeSet {
    const nodes: Record<string, readonly string[]> = {};
    for (const [slideId, ids] of this.#nodes) nodes[slideId] = [...ids];
    return {
      project: this.#project,
      theme: this.#theme,
      assets: this.#assets,
      slides: [...this.#slides],
      components: [...this.#components],
      nodes,
    };
  }
}

export function mergeChangeSets(sets: readonly ChangeSet[]): ChangeSet {
  const recorder = new ChangeRecorder();
  for (const set of sets) recorder.merge(set);
  return recorder.build();
}

export function isEmptyChangeSet(set: ChangeSet): boolean {
  return (
    !set.project &&
    !set.theme &&
    !set.assets &&
    set.slides.length === 0 &&
    set.components.length === 0 &&
    Object.keys(set.nodes).length === 0
  );
}
