import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { NexDeckError } from '@nexdeck/shared';
import { NexDeckMcpServer } from './server';
import { TOOLS, type ToolName } from './tools';

/**
 * The MCP transport layer.
 *
 * Deliberately thin: every operation lives in `server.ts`, so this file is only
 * about protocol shape. Resources are the read surface (an agent browsing a
 * deck) and tools are the write surface (an agent changing one) — separating
 * them means a client can show the project without any risk of editing it.
 */

function parseArgs(argv: readonly string[]): {
  projectRoot: string | undefined;
  force: boolean;
  readOnly: boolean;
} {
  let projectRoot: string | undefined;
  let force = false;
  let readOnly = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--force') force = true;
    else if (arg === '--read-only') readOnly = true;
    else if (arg === '--project') {
      projectRoot = argv[i + 1];
      i++;
    } else if (!arg.startsWith('-')) projectRoot = arg;
  }

  return { projectRoot, force, readOnly };
}

/** `nexdeck://…` URIs an agent can read without any chance of writing. */
const RESOURCES = [
  { uri: 'nexdeck://project', name: 'Project', description: 'Deck structure, theme and settings.' },
  { uri: 'nexdeck://slides', name: 'Slides', description: 'Every slide, in presentation order.' },
  { uri: 'nexdeck://theme', name: 'Theme', description: 'Design tokens.' },
  { uri: 'nexdeck://errors', name: 'Validation', description: 'Problems found in the project.' },
  {
    uri: 'nexdeck://commands',
    name: 'Command schemas',
    description: 'JSON Schema for every command that may be applied.',
  },
] as const;

export async function main(argv: readonly string[]): Promise<void> {
  const args = parseArgs(argv);
  if (!args.projectRoot) {
    process.stderr.write(
      'Usage: nexdeck-mcp <project.nexdeck> [--read-only] [--force]\n' +
        '\n' +
        'Exposes one NexDeck project over MCP. Every change goes through the\n' +
        'command system, so it is validated and undoable.\n',
    );
    process.exitCode = 2;
    return;
  }

  const nexdeck = new NexDeckMcpServer({
    projectRoot: args.projectRoot,
    force: args.force,
    readOnly: args.readOnly,
  });

  const server = new Server(
    { name: 'nexdeck', version: '0.1.0' },
    { capabilities: { resources: {}, tools: {} } },
  );

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: RESOURCES.map((resource) => ({
      uri: resource.uri,
      name: resource.name,
      description: resource.description,
      mimeType: 'application/json',
    })),
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;
    const payload = await readResource(nexdeck, uri);
    return {
      contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(payload, null, 2) }],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name as ToolName;
    const args_ = (request.params.arguments ?? {}) as Record<string, unknown>;

    try {
      const result = await callTool(nexdeck, name, args_);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
      };
    } catch (cause) {
      // Errors come back as tool results rather than protocol failures: an
      // agent can read and act on "that layer is not on this slide", where a
      // transport-level error would just end the call.
      const error = NexDeckError.from(cause);
      return {
        isError: true,
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({ error: error.code, message: error.message }, null, 2),
          },
        ],
      };
    }
  });

  await server.connect(new StdioServerTransport());
}

export async function readResource(server: NexDeckMcpServer, uri: string): Promise<unknown> {
  switch (uri) {
    case 'nexdeck://project':
      return server.getProject();
    case 'nexdeck://slides':
      return server.getSlides();
    case 'nexdeck://theme':
      return server.getTheme();
    case 'nexdeck://errors':
      return server.validate();
    case 'nexdeck://commands':
      return server.commandSchemas();
    default: {
      // `nexdeck://slides/{id}` and `nexdeck://nodes/{slide}/{node}`.
      const slideMatch = /^nexdeck:\/\/slides\/(.+)$/.exec(uri);
      if (slideMatch) return server.getSlide(decodeURIComponent(slideMatch[1] as string));

      const nodeMatch = /^nexdeck:\/\/nodes\/([^/]+)\/(.+)$/.exec(uri);
      if (nodeMatch) {
        return server.getNode(
          decodeURIComponent(nodeMatch[1] as string),
          decodeURIComponent(nodeMatch[2] as string),
        );
      }
      throw new NexDeckError('VALIDATION_FAILED', `Unknown resource "${uri}".`);
    }
  }
}

export async function callTool(
  server: NexDeckMcpServer,
  name: ToolName,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case 'get_project':
      return server.getProject();
    case 'get_slides':
      return server.getSlides();
    case 'get_slide':
      return server.getSlide(String(args.slide));
    case 'get_node':
      return server.getNode(String(args.slide), String(args.nodeId));
    case 'get_theme':
      return server.getTheme();
    case 'validate_project':
      return server.validate();
    case 'get_command_schemas':
      return server.commandSchemas();
    case 'preview_commands':
      return server.previewCommands(asCommands(args.commands));
    case 'apply_commands':
      return server.applyCommands(
        asCommands(args.commands),
        typeof args.label === 'string' ? args.label : undefined,
      );
    case 'undo':
      return server.undo();
    case 'redo':
      return server.redo();
    case 'export_html':
      return server.exportHtml({
        outputDir: String(args.outputDir),
        ...(args.mode === 'folder' ? { mode: 'folder' as const } : {}),
        ...(typeof args.minify === 'boolean' ? { minify: args.minify } : {}),
      });
    default:
      throw new NexDeckError('VALIDATION_FAILED', `Unknown tool "${String(name)}".`);
  }
}

function asCommands(value: unknown): { type: string; payload: unknown }[] {
  if (!Array.isArray(value)) {
    throw new NexDeckError(
      'COMMAND_INVALID_PAYLOAD',
      'Expected "commands" to be an array of { type, payload }.',
    );
  }
  return value.map((entry, index) => {
    if (typeof entry !== 'object' || entry === null) {
      throw new NexDeckError('COMMAND_INVALID_PAYLOAD', `Command ${index} is not an object.`);
    }
    const type = (entry as { type?: unknown }).type;
    if (typeof type !== 'string') {
      throw new NexDeckError('COMMAND_INVALID_PAYLOAD', `Command ${index} has no "type".`);
    }
    return { type, payload: (entry as { payload?: unknown }).payload ?? {} };
  });
}
