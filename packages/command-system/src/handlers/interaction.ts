import { withSlide } from '@nexdeck/document-core';
import type { InteractionData, VariableData } from '@nexdeck/document-schema';
import { interactionSchema, projectSchema, variableSchema } from '@nexdeck/document-schema';
import { findAction, findEvent } from '@nexdeck/interaction-core';
import { createId, deepEqual, fail, ok, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import { ChangeRecorder } from '../changes';
import { defineCommand } from '../registry';
import type { CommandHandler, CommandOutput } from '../types';
import { requireSlide } from './helpers';

/**
 * Interaction and variable commands.
 *
 * Interactions live on the slide, variables on the project. That placement is
 * not arbitrary: an interaction is about *this* slide's content and travels
 * with it when the slide is duplicated, while a variable is deck-wide state
 * that several slides read — putting variables on the slide would make a
 * counter reset every time the presenter moved.
 */

/* ------------------------------------------------------------------ *
 * Interactions
 * ------------------------------------------------------------------ */

const setInteractionsPayload = z
  .object({
    slideId: z.string().min(1),
    /** The complete new list for the slide. */
    interactions: z.array(interactionSchema),
  })
  .strict();

/**
 * Replaces a slide's interaction list.
 *
 * One command with the whole list, used as its own inverse — the same choice
 * the animation commands make, and for the same reason: a list this small does
 * not justify a bespoke inverse per operation, and per-operation inverses are
 * where one case eventually gets missed.
 */
export const interactionSetAll = defineCommand({
  type: 'interaction.setAll',
  schema: setInteractionsPayload,
  describe: () => 'Edit interactions',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    for (const interaction of payload.interactions) {
      const event = findEvent(interaction.event.type);
      if (!event) {
        return fail(
          'COMMAND_INVALID_PAYLOAD',
          `There is no interaction trigger called "${interaction.event.type}".`,
        );
      }
      if (interaction.targetNodeId && !slide.nodes[interaction.targetNodeId]) {
        return fail('NODE_NOT_FOUND', `An interaction targets a layer that is not on this slide.`);
      }
      if (event.scope === 'node' && !interaction.targetNodeId) {
        return fail('COMMAND_INVALID_PAYLOAD', `"${event.label}" has to be attached to a layer.`);
      }
      for (const action of interaction.actions) {
        if (!findAction(action.type)) {
          return fail(
            'COMMAND_INVALID_PAYLOAD',
            `There is no interaction action called "${action.type}".`,
          );
        }
      }
    }

    if (deepEqual(payload.interactions, slide.interactions)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, { ...slide, interactions: payload.interactions }),
      inverse: [
        {
          type: 'interaction.setAll',
          payload: { slideId: slide.id, interactions: slide.interactions },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

const createInteractionPayload = z
  .object({
    slideId: z.string().min(1),
    targetNodeId: z.string().min(1).nullable().default(null),
    eventType: z.string().min(1).default('click'),
    interactionId: z.string().min(1).optional(),
    name: z.string().optional(),
  })
  .strict();

export const interactionCreate = defineCommand({
  type: 'interaction.create',
  schema: createInteractionPayload,
  describe: () => 'Add interaction',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const event = findEvent(payload.eventType);
    if (!event) {
      return fail('COMMAND_INVALID_PAYLOAD', `There is no trigger called "${payload.eventType}".`);
    }
    if (payload.targetNodeId && !slide.nodes[payload.targetNodeId]) {
      return fail('NODE_NOT_FOUND', 'That layer is not on this slide.');
    }
    if (event.scope === 'node' && !payload.targetNodeId) {
      return fail('COMMAND_INVALID_PAYLOAD', `"${event.label}" has to be attached to a layer.`);
    }

    const config: Record<string, unknown> = {};
    for (const field of event.params ?? []) {
      if (field.defaultValue !== undefined) config[field.key] = field.defaultValue;
    }

    const interaction: InteractionData = interactionSchema.parse({
      id: payload.interactionId ?? createId(),
      name: payload.name ?? event.label,
      enabled: true,
      targetNodeId: payload.targetNodeId,
      event: { type: payload.eventType, config },
      actions: [],
    });

    return ok({
      document: withSlide(ctx.document, {
        ...slide,
        interactions: [...slide.interactions, interaction],
      }),
      inverse: [
        {
          type: 'interaction.setAll',
          payload: { slideId: slide.id, interactions: slide.interactions },
        },
      ],
      // The generated id must survive redo, or the editor's selection and any
      // later edit to this interaction would point at nothing.
      forward: [
        {
          type: 'interaction.create',
          payload: { ...payload, interactionId: interaction.id },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

const deleteInteractionPayload = z
  .object({ slideId: z.string().min(1), interactionIds: z.array(z.string().min(1)).min(1) })
  .strict();

export const interactionDelete = defineCommand({
  type: 'interaction.delete',
  schema: deleteInteractionPayload,
  describe: () => 'Remove interaction',
  apply: (ctx, payload): Result<CommandOutput> => {
    const slideResult = requireSlide(ctx.document, payload.slideId);
    if (!slideResult.ok) return slideResult;
    const slide = slideResult.value;

    const remaining = slide.interactions.filter((i) => !payload.interactionIds.includes(i.id));
    if (remaining.length === slide.interactions.length) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    return ok({
      document: withSlide(ctx.document, { ...slide, interactions: remaining }),
      inverse: [
        {
          type: 'interaction.setAll',
          payload: { slideId: slide.id, interactions: slide.interactions },
        },
      ],
      changes: new ChangeRecorder().slide(slide.id).build(),
    });
  },
});

/* ------------------------------------------------------------------ *
 * Variables
 * ------------------------------------------------------------------ */

const setVariablesPayload = z.object({ variables: z.array(variableSchema) }).strict();

export const variableSetAll = defineCommand({
  type: 'variable.setAll',
  schema: setVariablesPayload,
  describe: () => 'Edit variables',
  apply: (ctx, payload): Result<CommandOutput> => {
    const names = new Set<string>();
    for (const variable of payload.variables) {
      if (names.has(variable.name)) {
        return fail(
          'COMMAND_INVALID_PAYLOAD',
          `Two variables are both called "${variable.name}". Conditions address variables by name, so names have to be unique.`,
        );
      }
      names.add(variable.name);
    }

    if (deepEqual(payload.variables, ctx.document.project.variables)) {
      return ok({ document: ctx.document, inverse: [], changes: new ChangeRecorder().build() });
    }

    const parsed = projectSchema.safeParse({
      ...ctx.document.project,
      variables: payload.variables,
    });
    if (!parsed.success) {
      return fail(
        'COMMAND_INVALID_PAYLOAD',
        `The variables are not valid: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }

    return ok({
      document: { ...ctx.document, project: parsed.data },
      inverse: [
        { type: 'variable.setAll', payload: { variables: ctx.document.project.variables } },
      ],
      changes: new ChangeRecorder().project().build(),
    });
  },
});

const createVariablePayload = z
  .object({
    name: z.string().min(1),
    valueType: z.enum(['string', 'number', 'boolean', 'json']).default('string'),
    initialValue: z.unknown().optional(),
    variableId: z.string().min(1).optional(),
  })
  .strict();

export const variableCreate = defineCommand({
  type: 'variable.create',
  schema: createVariablePayload,
  describe: (p) => `Add variable "${p.name}"`,
  apply: (ctx, payload): Result<CommandOutput> => {
    if (ctx.document.project.variables.some((v) => v.name === payload.name)) {
      return fail('COMMAND_INVALID_PAYLOAD', `A variable called "${payload.name}" already exists.`);
    }

    const defaults: Record<string, unknown> = {
      string: '',
      number: 0,
      boolean: false,
      json: null,
    };
    const variable: VariableData = variableSchema.parse({
      id: payload.variableId ?? createId(),
      name: payload.name,
      scope: 'project',
      valueType: payload.valueType,
      initialValue:
        payload.initialValue !== undefined ? payload.initialValue : defaults[payload.valueType],
    });

    return ok({
      document: {
        ...ctx.document,
        project: {
          ...ctx.document.project,
          variables: [...ctx.document.project.variables, variable],
        },
      },
      inverse: [
        { type: 'variable.setAll', payload: { variables: ctx.document.project.variables } },
      ],
      forward: [{ type: 'variable.create', payload: { ...payload, variableId: variable.id } }],
      changes: new ChangeRecorder().project().build(),
    });
  },
});

export const interactionHandlers = [
  interactionSetAll,
  interactionCreate,
  interactionDelete,
  variableSetAll,
  variableCreate,
] as unknown as CommandHandler<never>[];
