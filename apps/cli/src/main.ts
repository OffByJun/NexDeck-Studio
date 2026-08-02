import { NexDeckError } from '@nexdeck/shared';
import {
  applyCommand,
  commandsCommand,
  createCommand,
  exportCommand,
  getNodeCommand,
  getSlideCommand,
  inspectCommand,
  listSlidesCommand,
  validateCommand,
  type CliContext,
} from './commands';

/**
 * The `nexdeck` command line.
 *
 * Two audiences with one implementation: a person reading prose, and an agent
 * parsing `--json`. Every verb returns data and the printing happens here, so
 * the two can never diverge in behaviour — only in presentation.
 *
 * Exit codes matter for the agent case: 0 succeeded, 1 the operation failed,
 * 2 the invocation was wrong.
 */

const USAGE = `
nexdeck — NexDeck Studio command line

Usage:
  nexdeck create <directory> --name "My deck"
  nexdeck inspect <project>
  nexdeck validate <project>
  nexdeck list-slides <project>
  nexdeck get-slide <project> <slide-id-or-number>
  nexdeck get-node <project> <slide-id-or-number> <node-id>
  nexdeck apply <project> [commands.json]      (reads stdin when no file)
  nexdeck export <project> --output <dir> [--folder] [--minify] [--base-url <url>]
  nexdeck commands                              (JSON Schema for every command)

Options:
  --json          Machine-readable output
  --dry-run       For apply: report the diff without writing anything
  --force         Write even if the project is open in the editor
  -h, --help      This message
`.trim();

interface ParsedArgs {
  readonly command: string;
  readonly positional: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (!arg.startsWith('--') && !(arg === '-h')) {
      positional.push(arg);
      continue;
    }
    const key = arg === '-h' ? 'help' : arg.slice(2);
    const next = argv[i + 1];
    // A flag followed by another flag is a boolean; only a bare word is a value.
    if (next !== undefined && !next.startsWith('-')) {
      flags[key] = next;
      i++;
    } else {
      flags[key] = true;
    }
  }

  return { command: positional[0] ?? '', positional: positional.slice(1), flags };
}

function requireArg(args: ParsedArgs, index: number, name: string): string {
  const value = args.positional[index];
  if (value === undefined) {
    throw new NexDeckError('VALIDATION_FAILED', `Missing <${name}>.`);
  }
  return value;
}

function print(value: unknown, context: CliContext): void {
  if (context.json) {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${renderHuman(value)}\n`);
}

/** Renders a result as prose. Falls back to JSON for shapes with no prose form. */
function renderHuman(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.formatted === 'string') {
      const prefix = record.applied === false ? 'Would apply:\n' : 'Applied:\n';
      return prefix + record.formatted;
    }
    if (Array.isArray(record.issues)) {
      const issues = record.issues as { severity: string; message: string }[];
      if (issues.length === 0) return 'No problems found.';
      return issues.map((issue) => `${issue.severity}: ${issue.message}`).join('\n');
    }
  }
  return JSON.stringify(value, null, 2);
}

export async function run(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  const context: CliContext = {
    json: args.flags.json === true,
    force: args.flags.force === true,
    dryRun: args.flags['dry-run'] === true,
  };

  if (args.flags.help === true || args.command === '' || args.command === 'help') {
    process.stdout.write(`${USAGE}\n`);
    return args.command === '' && args.flags.help !== true ? 2 : 0;
  }

  try {
    switch (args.command) {
      case 'create': {
        const directory = requireArg(args, 0, 'directory');
        const name = typeof args.flags.name === 'string' ? args.flags.name : 'Untitled presentation';
        print(await createCommand(directory, name), context);
        return 0;
      }
      case 'inspect':
        print(await inspectCommand(requireArg(args, 0, 'project')), context);
        return 0;
      case 'validate': {
        const result = await validateCommand(requireArg(args, 0, 'project'));
        print(result, context);
        // A failed validation is a failed command: a script checking a deck in
        // CI needs the exit code, not prose it has to parse.
        return result.valid ? 0 : 1;
      }
      case 'list-slides':
        print(await listSlidesCommand(requireArg(args, 0, 'project')), context);
        return 0;
      case 'get-slide':
        print(
          await getSlideCommand(requireArg(args, 0, 'project'), requireArg(args, 1, 'slide')),
          context,
        );
        return 0;
      case 'get-node':
        print(
          await getNodeCommand(
            requireArg(args, 0, 'project'),
            requireArg(args, 1, 'slide'),
            requireArg(args, 2, 'node-id'),
          ),
          context,
        );
        return 0;
      case 'apply':
        print(
          await applyCommand(requireArg(args, 0, 'project'), args.positional[1], context),
          context,
        );
        return 0;
      case 'export': {
        const output = typeof args.flags.output === 'string' ? args.flags.output : undefined;
        if (!output) throw new NexDeckError('VALIDATION_FAILED', 'Missing --output <dir>.');
        print(
          await exportCommand(requireArg(args, 0, 'project'), output, {
            mode: args.flags.folder === true ? 'folder' : 'single-file',
            ...(typeof args.flags.assets === 'string'
              ? { assets: args.flags.assets as 'embed' | 'link' | 'auto' }
              : {}),
            minify: args.flags.minify === true,
            ...(typeof args.flags['base-url'] === 'string'
              ? { baseUrl: args.flags['base-url'] }
              : {}),
          }),
          context,
        );
        return 0;
      }
      case 'commands':
        print(commandsCommand(), { ...context, json: true });
        return 0;
      default:
        process.stderr.write(`Unknown command "${args.command}".\n\n${USAGE}\n`);
        return 2;
    }
  } catch (cause) {
    const error = NexDeckError.from(cause);
    if (context.json) {
      process.stderr.write(`${JSON.stringify(error.toJSON(), null, 2)}\n`);
    } else {
      process.stderr.write(`${error.message}\n`);
    }
    return error.code === 'VALIDATION_FAILED' ? 2 : 1;
  }
}
