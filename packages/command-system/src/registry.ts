import { fail, ok, type Result } from '@nexdeck/shared';
import { z } from 'zod';
import type { CommandHandler } from './types';

/**
 * The command registry.
 *
 * Every mutation path in the product — toolbar, shortcut, menu, AI, CLI, MCP,
 * plugin — resolves the handler for a command type here. That single lookup is
 * what makes the guarantee "nothing changes the document except through a
 * command" enforceable rather than aspirational: there is no other entry point.
 */
export class CommandRegistry {
  readonly #handlers = new Map<string, CommandHandler<never>>();

  register<P>(handler: CommandHandler<P>): this {
    if (this.#handlers.has(handler.type)) {
      throw new Error(`Command "${handler.type}" is already registered.`);
    }
    this.#handlers.set(handler.type, handler as unknown as CommandHandler<never>);
    return this;
  }

  registerAll(handlers: readonly CommandHandler<never>[]): this {
    for (const handler of handlers) this.register(handler);
    return this;
  }

  /** Replaces a handler. Used by plugin hot reload, never by normal code. */
  replace<P>(handler: CommandHandler<P>): this {
    this.#handlers.set(handler.type, handler as unknown as CommandHandler<never>);
    return this;
  }

  unregister(type: string): boolean {
    return this.#handlers.delete(type);
  }

  has(type: string): boolean {
    return this.#handlers.has(type);
  }

  get(type: string): Result<CommandHandler<never>> {
    const handler = this.#handlers.get(type);
    if (!handler) {
      return fail('COMMAND_UNKNOWN', `Unknown command type "${type}".`, {
        details: { type, known: [...this.#handlers.keys()] },
      });
    }
    return ok(handler);
  }

  types(): string[] {
    return [...this.#handlers.keys()].sort();
  }

  list(): CommandHandler<never>[] {
    return [...this.#handlers.values()];
  }

  /** JSON Schemas for every command, used to drive AI tool calling and the CLI. */
  toJsonSchemas(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [type, handler] of this.#handlers) {
      out[type] = z.toJSONSchema(handler.schema as z.ZodType<unknown>, { io: 'input' });
    }
    return out;
  }
}

/** Small helper that keeps payload types inferred from the schema. */
export function defineCommand<S extends z.ZodType>(
  handler: Omit<CommandHandler<z.infer<S>>, 'schema'> & { schema: S },
): CommandHandler<z.infer<S>> {
  return handler as CommandHandler<z.infer<S>>;
}
