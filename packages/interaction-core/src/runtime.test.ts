import type { InteractionData, VariableData } from '@nexdeck/document-schema';
import { describe, expect, it } from 'vitest';
import { defaultActionParams, findAction, findEvent } from './registry';
import {
  applyVariableIntent,
  createState,
  evaluateCondition,
  interpolateParam,
  isVariableIntent,
  matchInteractions,
  readPath,
  resolveIntents,
} from './runtime.js';

function variable(overrides: Partial<VariableData> = {}): VariableData {
  return {
    id: 'v1',
    name: 'score',
    scope: 'project',
    valueType: 'number',
    initialValue: 0,
    ...overrides,
  };
}

function interaction(overrides: Partial<InteractionData> = {}): InteractionData {
  return {
    id: 'i1',
    name: 'Click',
    enabled: true,
    targetNodeId: 'node-1',
    event: { type: 'click', config: {} },
    actions: [
      { id: 'a1', type: 'incrementVariable', params: { name: 'score', by: 1 }, delayMs: 0 },
    ],
    ...overrides,
  };
}

const context = {
  vars: { score: 3, name: 'Ada', ready: true },
  slide: { id: 's', index: 2, stepIndex: 1 },
};

describe('state', () => {
  it('seeds from declared initial values', () => {
    const state = createState([
      variable(),
      variable({ id: 'v2', name: 'seen', initialValue: false }),
    ]);
    expect(state.vars).toEqual({ score: 0, seen: false });
  });

  it('starts fresh every time, so a deck presents the same way twice', () => {
    const first = createState([variable({ initialValue: 0 })]);
    first.vars.score = 99;
    const second = createState([variable({ initialValue: 0 })]);
    expect(second.vars.score).toBe(0);
  });
});

describe('readPath', () => {
  it('reads nested values', () => {
    expect(readPath(context, 'vars.score')).toBe(3);
    expect(readPath(context, 'slide.index')).toBe(2);
  });

  it('returns undefined for a missing path instead of throwing', () => {
    expect(readPath(context, 'vars.renamedAway')).toBeUndefined();
    expect(readPath(context, 'nothing.at.all')).toBeUndefined();
  });
});

describe('evaluateCondition', () => {
  it('treats a missing condition as always true', () => {
    expect(evaluateCondition(undefined, context)).toBe(true);
  });

  it('compares numerically', () => {
    expect(
      evaluateCondition({ kind: 'compare', left: 'vars.score', operator: 'gt', right: 2 }, context),
    ).toBe(true);
    expect(
      evaluateCondition({ kind: 'compare', left: 'vars.score', operator: 'gt', right: 5 }, context),
    ).toBe(false);
  });

  it('matches a number against the string a text field produced', () => {
    // The UI stores condition values as text; a strict comparison here would
    // make every numeric condition silently false.
    expect(
      evaluateCondition(
        { kind: 'compare', left: 'vars.score', operator: 'eq', right: '3' },
        context,
      ),
    ).toBe(true);
  });

  it('supports contains and exists', () => {
    expect(
      evaluateCondition(
        { kind: 'compare', left: 'vars.name', operator: 'contains', right: 'd' },
        context,
      ),
    ).toBe(true);
    expect(
      evaluateCondition(
        { kind: 'compare', left: 'vars.missing', operator: 'exists', right: null },
        context,
      ),
    ).toBe(false);
  });

  it('combines with and / or / not', () => {
    const high = { kind: 'compare', left: 'vars.score', operator: 'gte', right: 3 } as const;
    const named = { kind: 'compare', left: 'vars.name', operator: 'eq', right: 'Ada' } as const;

    expect(evaluateCondition({ kind: 'and', children: [high, named] }, context)).toBe(true);
    expect(evaluateCondition({ kind: 'not', child: high }, context)).toBe(false);
    expect(
      evaluateCondition(
        {
          kind: 'or',
          children: [{ kind: 'compare', left: 'vars.score', operator: 'lt', right: 0 }, named],
        },
        context,
      ),
    ).toBe(true);
  });

  it('is false when a referenced variable no longer exists', () => {
    expect(
      evaluateCondition(
        { kind: 'compare', left: 'vars.gone', operator: 'eq', right: 'x' },
        context,
      ),
    ).toBe(false);
  });
});

describe('resolveIntents', () => {
  it('returns the actions when the condition passes', () => {
    const intents = resolveIntents(interaction(), context);
    expect(intents).toHaveLength(1);
    expect(intents[0]?.type).toBe('incrementVariable');
  });

  it('returns nothing when the interaction is disabled', () => {
    expect(resolveIntents(interaction({ enabled: false }), context)).toEqual([]);
  });

  it('returns nothing when the condition fails', () => {
    const gated = interaction({
      condition: { kind: 'compare', left: 'vars.score', operator: 'gt', right: 100 },
    });
    expect(resolveIntents(gated, context)).toEqual([]);
  });

  it('interpolates parameter references', () => {
    const templated = interaction({
      actions: [
        {
          id: 'a1',
          type: 'setVariable',
          params: { name: 'label', value: 'Score: {{ vars.score }}' },
          delayMs: 0,
        },
      ],
    });
    expect(resolveIntents(templated, context)[0]?.params.value).toBe('Score: 3');
  });

  it('leaves non-string parameters alone', () => {
    expect(interpolateParam(42, context)).toBe(42);
    expect(interpolateParam(true, context)).toBe(true);
  });

  it('renders a missing reference as empty rather than as the raw braces', () => {
    expect(interpolateParam('x={{ vars.nope }}', context)).toBe('x=');
  });
});

describe('matchInteractions', () => {
  const list = [
    interaction({ id: 'node-click', targetNodeId: 'node-1' }),
    interaction({ id: 'slide-click', targetNodeId: null }),
    interaction({ id: 'hover', event: { type: 'pointerEnter', config: {} } }),
    interaction({ id: 'off', enabled: false }),
  ];

  it('matches on event type and target together', () => {
    expect(matchInteractions(list, 'click', 'node-1').map((i) => i.id)).toEqual(['node-click']);
  });

  it('keeps slide-level interactions separate from node ones', () => {
    expect(matchInteractions(list, 'click', null).map((i) => i.id)).toEqual(['slide-click']);
  });

  it('skips disabled interactions', () => {
    expect(matchInteractions(list, 'click', 'node-1').some((i) => i.id === 'off')).toBe(false);
  });
});

describe('variable intents', () => {
  it('sets, increments and toggles', () => {
    const state = createState([
      variable(),
      variable({ id: 'v2', name: 'seen', initialValue: false }),
    ]);

    applyVariableIntent(state, { type: 'setVariable', params: { name: 'score', value: 10 } });
    expect(state.vars.score).toBe(10);

    applyVariableIntent(state, { type: 'incrementVariable', params: { name: 'score', by: 5 } });
    expect(state.vars.score).toBe(15);

    applyVariableIntent(state, { type: 'toggleVariable', params: { name: 'seen' } });
    expect(state.vars.seen).toBe(true);
  });

  it('adds numerically even when the value arrived as text', () => {
    const state = { vars: { score: '7' } };
    applyVariableIntent(state, { type: 'incrementVariable', params: { name: 'score', by: '3' } });
    expect(state.vars.score).toBe(10);
  });

  it('knows which intents it owns', () => {
    expect(isVariableIntent('setVariable')).toBe(true);
    expect(isVariableIntent('goToSlide')).toBe(false);
  });

  it('ignores an intent with no variable name', () => {
    const state = { vars: {} };
    expect(applyVariableIntent(state, { type: 'setVariable', params: {} })).toBe(false);
  });
});

describe('registry', () => {
  it('describes every event and action the UI offers', () => {
    expect(findEvent('click')?.label).toBe('Click');
    expect(findAction('goToSlide')?.group).toBe('navigation');
    expect(findEvent('does-not-exist')).toBeUndefined();
  });

  it('gives a new action valid defaults', () => {
    expect(defaultActionParams('incrementVariable')).toEqual({ by: 1 });
    expect(defaultActionParams('openUrl')).toEqual({ newTab: true });
  });
});
