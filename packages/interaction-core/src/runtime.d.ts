import type { ConditionNode, InteractionData, VariableData } from '@nexdeck/document-schema';

/**
 * Types for the plain-JavaScript interaction evaluator.
 *
 * The implementation is JavaScript so its source can be inlined into the
 * exported player; this declaration gives the editor and the tests the same
 * safety a `.ts` file would.
 */

export interface InteractionState {
  vars: Record<string, unknown>;
}

/** What the evaluator reads: variables plus whatever context the host supplies. */
export interface InteractionContext {
  readonly vars: Record<string, unknown>;
  readonly slide?: { index: number; id: string; stepIndex: number };
  readonly node?: Record<string, unknown>;
  readonly data?: Record<string, unknown>;
  readonly event?: Record<string, unknown>;
}

/** A decision, not an effect. The host performs these. */
export interface ActionIntent {
  readonly actionId: string;
  readonly type: string;
  readonly params: Record<string, unknown>;
  readonly delayMs: number;
}

export declare function createState(variables: readonly VariableData[]): InteractionState;
export declare function readPath(context: unknown, path: string): unknown;
export declare function evaluateCondition(
  condition: ConditionNode | undefined,
  context: InteractionContext,
): boolean;
export declare function resolveIntents(
  interaction: InteractionData,
  context: InteractionContext,
): ActionIntent[];
export declare function matchInteractions(
  interactions: readonly InteractionData[],
  eventType: string,
  nodeId: string | null,
): InteractionData[];
export declare function applyVariableIntent(
  state: InteractionState,
  intent: Pick<ActionIntent, 'type' | 'params'>,
): boolean;
export declare function isVariableIntent(type: string): boolean;
export declare function interpolateParam(value: unknown, context: InteractionContext): unknown;

export declare const NexDeckInteraction: {
  createState: typeof createState;
  readPath: typeof readPath;
  evaluateCondition: typeof evaluateCondition;
  resolveIntents: typeof resolveIntents;
  matchInteractions: typeof matchInteractions;
  applyVariableIntent: typeof applyVariableIntent;
  isVariableIntent: typeof isVariableIntent;
  interpolateParam: typeof interpolateParam;
};
