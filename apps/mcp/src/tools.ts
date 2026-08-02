/**
 * The MCP tool surface.
 *
 * Descriptions are written for the agent that reads them, not for a changelog:
 * each says what the tool is *for* and, where it matters, what it will refuse.
 * An agent that knows `apply_commands` is atomic will batch a change rather
 * than dribbling it out one command at a time and leaving a half-edited deck
 * when one of them fails.
 */

const COMMANDS_ARRAY = {
  type: 'array',
  description:
    'Commands to run, in order. Get their schemas from get_command_schemas. The batch is atomic: if any command fails, none are applied.',
  items: {
    type: 'object',
    required: ['type'],
    properties: {
      type: { type: 'string', description: 'Command type, e.g. "node.create".' },
      payload: { type: 'object', description: 'Command payload, per its schema.' },
    },
  },
} as const;

export const TOOLS = [
  {
    name: 'get_project',
    description:
      'The deck as a whole: slides, theme tokens, components, variables, data sources and any validation problems. Start here.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_slides',
    description: 'Every slide in presentation order, with its id, root layer id and counts.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_slide',
    description:
      'One slide with every layer and its resolved position on screen — after auto layout, components and repeaters, so the geometry is what a viewer actually sees rather than what was typed.',
    inputSchema: {
      type: 'object',
      required: ['slide'],
      properties: {
        slide: { type: 'string', description: 'Slide id, or its 1-based number.' },
      },
    },
  },
  {
    name: 'get_node',
    description: 'One layer in full: style, layout, props and resolved bounds.',
    inputSchema: {
      type: 'object',
      required: ['slide', 'nodeId'],
      properties: {
        slide: { type: 'string', description: 'Slide id, or its 1-based number.' },
        nodeId: { type: 'string' },
      },
    },
  },
  {
    name: 'get_theme',
    description: 'The design tokens. Change these to restyle the whole deck at once.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'validate_project',
    description: 'Checks the project for structural problems and reports them.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_command_schemas',
    description:
      'JSON Schema for every command that can be applied. Read this before composing a batch; a command not listed here does not exist.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'preview_commands',
    description:
      'Runs a batch against a copy and reports the diff without changing anything. Use this to check a change before applying it, especially a wide one.',
    inputSchema: {
      type: 'object',
      required: ['commands'],
      properties: { commands: COMMANDS_ARRAY },
    },
  },
  {
    name: 'apply_commands',
    description:
      'Applies a batch and saves the project. Atomic and undoable as one step. Refuses batches that would touch an implausible number of layers, or that would leave the project invalid.',
    inputSchema: {
      type: 'object',
      required: ['commands'],
      properties: {
        commands: COMMANDS_ARRAY,
        label: {
          type: 'string',
          description: 'Label for the undo entry. Describe the intent, not the mechanics.',
        },
      },
    },
  },
  {
    name: 'undo',
    description: 'Undoes the last batch this server applied, and saves.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'redo',
    description: 'Redoes the last undone batch, and saves.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'export_html',
    description:
      'Exports the deck as standalone HTML that runs in any browser with no server. Returns the files written.',
    inputSchema: {
      type: 'object',
      required: ['outputDir'],
      properties: {
        outputDir: { type: 'string' },
        mode: { type: 'string', enum: ['single-file', 'folder'] },
        minify: { type: 'boolean' },
      },
    },
  },
] as const;

export type ToolName = (typeof TOOLS)[number]['name'];
