import type { DataSourceData, RepeaterData, SceneNode } from '@nexdeck/document-schema';

/** Types for the plain-JavaScript data evaluator. */

export declare function readDataPath(payload: unknown, path: string): unknown;
export declare function parseCsv(text: string): Record<string, string>[];
export declare function resolveSource(source: DataSourceData): unknown;
export declare function resolveSources(sources: readonly DataSourceData[]): Record<string, unknown>;
export declare function resolveNodeBindings(
  node: Pick<SceneNode, 'dataBindings'>,
  resolvedSources: Record<string, unknown>,
  row?: unknown,
): Record<string, unknown>;
export declare function resolveRepeaterRows(
  repeater: RepeaterData | undefined,
  resolvedSources: Record<string, unknown>,
): unknown[];

export declare const NexDeckData: {
  readDataPath: typeof readDataPath;
  parseCsv: typeof parseCsv;
  resolveSource: typeof resolveSource;
  resolveSources: typeof resolveSources;
  resolveNodeBindings: typeof resolveNodeBindings;
  resolveRepeaterRows: typeof resolveRepeaterRows;
};
