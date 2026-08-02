/**
 * Types for the plain-JavaScript CSS mapping.
 *
 * The implementation is JavaScript so its source can be inlined into the
 * exported player alongside the evaluator; this gives the editor and the tests
 * the safety they would have had from a `.ts` file.
 */

export interface AnimationBase {
  /** The node's authored x, so `transform.x` can animate as an offset. */
  readonly x: number;
  readonly y: number;
  /** The node's exported transform string, which animation composes onto. */
  readonly transform: string;
}

export interface AnimatedCss {
  readonly declarations: Record<string, string>;
  /** Paths that need the node fully restyled rather than patched. */
  readonly unsupported: readonly string[];
}

export declare function animatedValuesToCss(
  values: Record<string, unknown>,
  base: AnimationBase,
): AnimatedCss;

export declare function needsFullRestyle(path: string): boolean;

export declare const TRANSFORM_PATHS: Readonly<Record<string, string>>;
export declare const DIRECT_PATHS: Readonly<
  Record<string, { property: string; unit: string; wrap?: string }>
>;

export declare const NexDeckAnimationCss: {
  TRANSFORM_PATHS: typeof TRANSFORM_PATHS;
  DIRECT_PATHS: typeof DIRECT_PATHS;
  animatedValuesToCss: typeof animatedValuesToCss;
  needsFullRestyle: typeof needsFullRestyle;
};
