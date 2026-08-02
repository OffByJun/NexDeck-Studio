import cssSource from '@nexdeck/animation-core/css-properties.js?raw';
import dataSource from '@nexdeck/data-core/runtime.js?raw';
import interactionSource from '@nexdeck/interaction-core/runtime.js?raw';
import runtimeSource from '@nexdeck/animation-core/runtime.js?raw';

/**
 * The animation evaluator, as source text for the exported player.
 *
 * This is the same file the editor imports and executes. Inlining its *source*
 * rather than reimplementing it is the whole reason the evaluator is written in
 * plain JavaScript: the exported deck and the editor cannot disagree about what
 * a spring looks like at 137ms, because there is only one implementation.
 *
 * The file ends with ES module syntax, which a classic `<script>` cannot parse.
 * It carries an explicit marker for where to cut; the functions are reachable
 * afterwards through the `NexDeckAnimation` global the file assigns.
 */
const MODULE_BOUNDARY = '/* NEXDECK_RUNTIME_MODULE_BOUNDARY */';

function toClassicScript(source: string, name: string): string {
  const index = source.indexOf(MODULE_BOUNDARY);
  if (index < 0) {
    // A hard failure rather than shipping a broken player: if the marker were
    // removed, the export would silently produce a deck whose animation never
    // runs, and nothing would surface that until someone opened the file.
    throw new Error(
      `The ${name} runtime is missing its module boundary marker; the exported player cannot be built.`,
    );
  }
  return source.slice(0, index).trim();
}

export function animationRuntimeScript(): string {
  return [
    toClassicScript(runtimeSource, 'animation'),
    toClassicScript(cssSource, 'animation CSS'),
    toClassicScript(interactionSource, 'interaction'),
    toClassicScript(dataSource, 'data'),
  ].join('\n\n');
}
