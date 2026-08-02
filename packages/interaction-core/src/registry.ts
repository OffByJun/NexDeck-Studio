/**
 * What events and actions exist.
 *
 * A registry rather than a union type, for the same reason node types are one:
 * a plugin must be able to contribute a trigger or an action without a schema
 * migration. The UI builds its pickers from this, so a registered action is
 * authorable the moment it is registered.
 */

export interface ParamField {
  readonly key: string;
  readonly label: string;
  readonly type: 'text' | 'number' | 'boolean' | 'node' | 'slide' | 'variable' | 'url';
  readonly placeholder?: string;
  readonly defaultValue?: unknown;
  /** Explains what the field does when the label alone is not enough. */
  readonly hint?: string;
}

export interface EventDefinition {
  readonly type: string;
  readonly label: string;
  /** Whether the event needs a node to attach to, or fires on the slide. */
  readonly scope: 'node' | 'slide' | 'both';
  readonly params?: readonly ParamField[];
  readonly description: string;
}

export interface ActionDefinition {
  readonly type: string;
  readonly label: string;
  readonly group: 'navigation' | 'state' | 'visibility' | 'animation' | 'external';
  readonly params: readonly ParamField[];
  readonly description: string;
}

export const INTERACTION_EVENTS: readonly EventDefinition[] = [
  {
    type: 'click',
    label: 'Click',
    scope: 'both',
    description: 'The viewer clicks or taps this layer.',
  },
  {
    type: 'doubleClick',
    label: 'Double click',
    scope: 'node',
    description: 'Two clicks in quick succession.',
  },
  {
    type: 'pointerEnter',
    label: 'Hover in',
    scope: 'node',
    description: 'The pointer moves onto this layer.',
  },
  {
    type: 'pointerLeave',
    label: 'Hover out',
    scope: 'node',
    description: 'The pointer moves off this layer.',
  },
  {
    type: 'key',
    label: 'Key press',
    scope: 'slide',
    params: [
      { key: 'key', label: 'Key', type: 'text', placeholder: 'ArrowRight', defaultValue: '' },
    ],
    description: 'A specific key is pressed while this slide is showing.',
  },
  {
    type: 'slideEnter',
    label: 'Slide enter',
    scope: 'slide',
    description: 'This slide becomes the current one.',
  },
  {
    type: 'stepEnter',
    label: 'Step enter',
    scope: 'slide',
    params: [{ key: 'stepIndex', label: 'Step number', type: 'number', defaultValue: 0 }],
    description: 'The presenter reaches a particular step of this slide.',
  },
  {
    type: 'timer',
    label: 'Timer',
    scope: 'slide',
    params: [
      { key: 'delayMs', label: 'After (ms)', type: 'number', defaultValue: 1000 },
      {
        key: 'repeat',
        label: 'Repeat',
        type: 'boolean',
        defaultValue: false,
        hint: 'Fires again every interval instead of once.',
      },
    ],
    description: 'A delay after the slide is entered.',
  },
];

export const INTERACTION_ACTIONS: readonly ActionDefinition[] = [
  {
    type: 'goToSlide',
    label: 'Go to slide',
    group: 'navigation',
    params: [{ key: 'slideId', label: 'Slide', type: 'slide' }],
    description: 'Jumps to another slide.',
  },
  {
    type: 'goToStep',
    label: 'Go to step',
    group: 'navigation',
    params: [{ key: 'stepIndex', label: 'Step number', type: 'number', defaultValue: 0 }],
    description: 'Moves to a step of the current slide.',
  },
  {
    type: 'nextSlide',
    label: 'Next slide',
    group: 'navigation',
    params: [],
    description: 'Advances as if the viewer clicked.',
  },
  {
    type: 'previousSlide',
    label: 'Previous slide',
    group: 'navigation',
    params: [],
    description: 'Goes back one slide.',
  },
  {
    type: 'setVariable',
    label: 'Set variable',
    group: 'state',
    params: [
      { key: 'name', label: 'Variable', type: 'variable' },
      { key: 'value', label: 'Value', type: 'text', hint: 'Supports {{ vars.other }} references.' },
    ],
    description: 'Stores a value that conditions can read.',
  },
  {
    type: 'incrementVariable',
    label: 'Add to variable',
    group: 'state',
    params: [
      { key: 'name', label: 'Variable', type: 'variable' },
      { key: 'by', label: 'By', type: 'number', defaultValue: 1 },
    ],
    description: 'Adds a number to a variable.',
  },
  {
    type: 'toggleVariable',
    label: 'Toggle variable',
    group: 'state',
    params: [{ key: 'name', label: 'Variable', type: 'variable' }],
    description: 'Flips a true/false variable.',
  },
  {
    type: 'showNode',
    label: 'Show layer',
    group: 'visibility',
    params: [{ key: 'nodeId', label: 'Layer', type: 'node' }],
    description: 'Makes a layer visible.',
  },
  {
    type: 'hideNode',
    label: 'Hide layer',
    group: 'visibility',
    params: [{ key: 'nodeId', label: 'Layer', type: 'node' }],
    description: 'Hides a layer.',
  },
  {
    type: 'toggleNode',
    label: 'Toggle layer',
    group: 'visibility',
    params: [{ key: 'nodeId', label: 'Layer', type: 'node' }],
    description: 'Shows a hidden layer, hides a visible one.',
  },
  {
    type: 'playAnimation',
    label: 'Play animation',
    group: 'animation',
    params: [
      { key: 'fromMs', label: 'From (ms)', type: 'number', defaultValue: 0 },
      {
        key: 'toMs',
        label: 'To (ms)',
        type: 'number',
        defaultValue: 0,
        hint: '0 plays to the end.',
      },
    ],
    description: 'Runs this slide’s timeline over a range.',
  },
  {
    type: 'seekAnimation',
    label: 'Jump animation to',
    group: 'animation',
    params: [{ key: 'timeMs', label: 'Time (ms)', type: 'number', defaultValue: 0 }],
    description: 'Sets the timeline to an instant without playing.',
  },
  {
    type: 'openUrl',
    label: 'Open link',
    group: 'external',
    params: [
      { key: 'url', label: 'URL', type: 'url', placeholder: 'https://example.com' },
      { key: 'newTab', label: 'New tab', type: 'boolean', defaultValue: true },
    ],
    description: 'Opens a web page. Only http and https links are allowed.',
  },
];

export function findEvent(type: string): EventDefinition | undefined {
  return INTERACTION_EVENTS.find((event) => event.type === type);
}

export function findAction(type: string): ActionDefinition | undefined {
  return INTERACTION_ACTIONS.find((action) => action.type === type);
}

/** Default params for a newly added action, so it is valid immediately. */
export function defaultActionParams(type: string): Record<string, unknown> {
  const definition = findAction(type);
  if (!definition) return {};
  const params: Record<string, unknown> = {};
  for (const field of definition.params) {
    if (field.defaultValue !== undefined) params[field.key] = field.defaultValue;
  }
  return params;
}
