import type { InteractionData, SlideData } from '@nexdeck/document-schema';
import {
  applyVariableIntent,
  isVariableIntent,
  matchInteractions,
  resolveIntents,
  type ActionIntent,
  type InteractionState,
} from '@nexdeck/interaction-core';
import { useEditorStore } from './store';

/**
 * Interaction preview in the editor.
 *
 * Runs the *same* evaluator the exported deck runs — this module only performs
 * the intents, and it performs them against editor state rather than against
 * the DOM. Nothing here decides whether an interaction fires; that is why a
 * preview that works is genuine evidence the export will.
 *
 * Preview state is separate from the document: a click that sets a variable or
 * hides a layer must not dirty the project, exactly as scrubbing the playhead
 * does not.
 */
export interface PreviewOverrides {
  /** Node ids the preview has hidden or shown, overriding the document. */
  readonly hidden: ReadonlySet<string>;
}

export const EMPTY_PREVIEW_OVERRIDES: PreviewOverrides = { hidden: new Set() };

export interface PreviewResult {
  readonly handled: boolean;
  readonly overrides: PreviewOverrides;
  readonly state: InteractionState;
  /** Actions the preview deliberately does not perform, so the UI can say so. */
  readonly skipped: readonly string[];
}

/**
 * Performs one intent against preview state.
 *
 * Navigation is honoured (it is useful to test a branch), but `openUrl` is not:
 * previewing a deck should never open a browser or reach the network without
 * the user asking for it.
 */
function performIntent(
  intent: ActionIntent,
  state: InteractionState,
  hidden: Set<string>,
  slide: SlideData,
  skipped: string[],
): void {
  if (isVariableIntent(intent.type)) {
    applyVariableIntent(state, intent);
    return;
  }

  const store = useEditorStore.getState();
  const params = intent.params;

  switch (intent.type) {
    case 'showNode':
      hidden.delete(String(params.nodeId));
      return;
    case 'hideNode':
      hidden.add(String(params.nodeId));
      return;
    case 'toggleNode': {
      const id = String(params.nodeId);
      if (hidden.has(id)) hidden.delete(id);
      else hidden.add(id);
      return;
    }
    case 'goToSlide':
      store.run(
        { type: 'editor.setActiveSlide', payload: { slideId: String(params.slideId) } } as never,
        { silent: true },
      );
      return;
    case 'goToStep': {
      const index = Number(params.stepIndex) || 0;
      store.setStepIndex(index);
      store.setPlayhead(slide.steps[index]?.time ?? 0);
      return;
    }
    case 'playAnimation':
      store.setPlayhead(Number(params.fromMs) || 0);
      store.setPlaying(true);
      return;
    case 'seekAnimation':
      store.setPlaying(false);
      store.setPlayhead(Number(params.timeMs) || 0);
      return;
    case 'nextSlide':
    case 'previousSlide':
      skipped.push(intent.type);
      return;
    case 'openUrl':
      // Previewing must not reach the network or open a browser window.
      skipped.push('openUrl');
      return;
    default:
      skipped.push(intent.type);
  }
}

/**
 * Fires an event against a slide's interactions and returns the new state.
 *
 * Returns `handled: false` when nothing matched, so the caller can fall back to
 * its normal behaviour — the canvas uses that to decide whether a click was an
 * interaction or an ordinary selection.
 */
export function firePreview(options: {
  slide: SlideData;
  eventType: string;
  nodeId: string | null;
  state: InteractionState;
  overrides: PreviewOverrides;
  stepIndex: number;
  slideIndex: number;
}): PreviewResult {
  const matched: InteractionData[] = matchInteractions(
    options.slide.interactions,
    options.eventType,
    options.nodeId,
  );
  if (matched.length === 0) {
    return {
      handled: false,
      overrides: options.overrides,
      state: options.state,
      skipped: [],
    };
  }

  const hidden = new Set(options.overrides.hidden);
  const state: InteractionState = { vars: { ...options.state.vars } };
  const skipped: string[] = [];

  const context = {
    vars: state.vars,
    slide: {
      id: options.slide.id,
      index: options.slideIndex,
      stepIndex: options.stepIndex,
    },
  };

  for (const interaction of matched) {
    for (const intent of resolveIntents(interaction, context)) {
      // Delays are collapsed in preview: waiting three seconds to find out
      // whether an interaction works is not a preview, it is a wait.
      performIntent(intent, state, hidden, options.slide, skipped);
    }
  }

  return { handled: true, overrides: { hidden }, state, skipped };
}
