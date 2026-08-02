import { CommandRegistry } from '../registry';
import { animationHandlers } from './animation';
import { arrangeHandlers } from './arrange';
import { assetHandlers } from './asset';
import { componentHandlers } from './component';
import { dataHandlers } from './data';
import { editorHandlers } from './editor';
import { interactionHandlers } from './interaction';
import { nodeHandlers } from './node';
import { projectHandlers } from './project';
import { slideHandlers } from './slide';

export * from './animation';
export * from './arrange';
export * from './asset';
export * from './component';
export * from './data';
export * from './editor';
export * from './interaction';
export * from './helpers';
export * from './node';
export * from './project';
export * from './slide';

/** Every command the editor ships with. Plugins register additional ones. */
export function createDefaultCommandRegistry(): CommandRegistry {
  return new CommandRegistry()
    .registerAll(editorHandlers)
    .registerAll(projectHandlers)
    .registerAll(slideHandlers)
    .registerAll(nodeHandlers)
    .registerAll(arrangeHandlers)
    .registerAll(componentHandlers)
    .registerAll(assetHandlers)
    .registerAll(animationHandlers)
    .registerAll(interactionHandlers)
    .registerAll(dataHandlers);
}
