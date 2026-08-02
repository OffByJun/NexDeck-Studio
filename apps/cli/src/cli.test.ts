import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyCommand,
  commandsCommand,
  createCommand,
  exportCommand,
  getSlideCommand,
  inspectCommand,
  listSlidesCommand,
  resolveSlideRef,
  validateCommand,
} from './commands';
import { parseArgs } from './main';

let workDir: string;
let projectPath: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), 'nexdeck-cli-'));
  const created = await createCommand(workDir, 'CLI deck');
  projectPath = created.path;
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

const context = { json: true, force: false, dryRun: false };

describe('parseArgs', () => {
  it('separates positionals from flags', () => {
    const args = parseArgs(['inspect', './deck', '--json']);
    expect(args.command).toBe('inspect');
    expect(args.positional).toEqual(['./deck']);
    expect(args.flags.json).toBe(true);
  });

  it('reads a flag value', () => {
    expect(parseArgs(['export', 'd', '--output', './out']).flags.output).toBe('./out');
  });

  it('treats a flag followed by another flag as a boolean', () => {
    const args = parseArgs(['apply', 'd', '--dry-run', '--json']);
    expect(args.flags['dry-run']).toBe(true);
    expect(args.flags.json).toBe(true);
  });
});

describe('create and inspect', () => {
  it('creates a project that opens again', async () => {
    const summary = (await inspectCommand(projectPath)) as { name: string; slideCount: number };
    expect(summary.name).toBe('CLI deck');
    expect(summary.slideCount).toBe(1);
  });

  it('refuses to overwrite an existing project', async () => {
    await expect(createCommand(workDir, 'CLI deck')).rejects.toThrow(/already exists/);
  });

  it('validates a fresh project', async () => {
    const result = await validateCommand(projectPath);
    expect(result.valid).toBe(true);
  });
});

describe('reading', () => {
  it('lists slides in presentation order', async () => {
    const slides = (await listSlidesCommand(projectPath)) as { index: number }[];
    expect(slides).toHaveLength(1);
    expect(slides[0]?.index).toBe(0);
  });

  it('accepts a slide number as well as an id', async () => {
    const byNumber = (await getSlideCommand(projectPath, '1')) as { slide: { id: string } };
    const byId = (await getSlideCommand(projectPath, byNumber.slide.id)) as {
      slide: { id: string };
    };
    expect(byId.slide.id).toBe(byNumber.slide.id);
  });

  it('rejects a slide reference that is neither', async () => {
    await expect(getSlideCommand(projectPath, 'nope')).rejects.toThrow(/neither a slide id/);
  });

  it('resolveSlideRef handles both forms', () => {
    expect(resolveSlideRef(['a', 'b'], 'b')).toBe('b');
    expect(resolveSlideRef(['a', 'b'], '2')).toBe('b');
    expect(() => resolveSlideRef(['a'], '5')).toThrow();
  });
});

describe('apply', () => {
  async function commandsFile(commands: unknown): Promise<string> {
    const file = path.join(workDir, 'commands.json');
    await writeFile(file, JSON.stringify(commands), 'utf8');
    return file;
  }

  it('applies a batch and writes it to disk', async () => {
    const slides = (await listSlidesCommand(projectPath)) as { id: string }[];
    const slideId = slides[0]!.id;
    const slide = (await getSlideCommand(projectPath, slideId)) as { nodes: unknown[] };
    expect(slide.nodes).toHaveLength(0);

    const file = await commandsFile({
      commands: [
        { type: 'slide.create', payload: { name: 'From the CLI' } },
        { type: 'slide.update', payload: { slideId, name: 'Renamed' } },
      ],
    });

    const result = (await applyCommand(projectPath, file, context)) as { applied: boolean };
    expect(result.applied).toBe(true);

    // Reopened from disk, not from the in-memory session.
    const after = (await listSlidesCommand(projectPath)) as { name: string }[];
    expect(after).toHaveLength(2);
    expect(after[0]?.name).toBe('Renamed');
  });

  it('accepts a bare array as well as a { commands } object', async () => {
    const file = await commandsFile([{ type: 'slide.create', payload: { name: 'Bare' } }]);
    await applyCommand(projectPath, file, context);
    expect((await listSlidesCommand(projectPath)) as unknown[]).toHaveLength(2);
  });

  it('writes nothing on a dry run', async () => {
    const file = await commandsFile([{ type: 'slide.create', payload: { name: 'Ghost' } }]);
    const result = (await applyCommand(projectPath, file, { ...context, dryRun: true })) as {
      applied: boolean;
      summary: string;
    };

    expect(result.applied).toBe(false);
    expect(result.summary).toContain('slide');
    expect((await listSlidesCommand(projectPath)) as unknown[]).toHaveLength(1);
  });

  it('rejects the whole batch when one command is invalid', async () => {
    const file = await commandsFile([
      { type: 'slide.create', payload: { name: 'Good' } },
      { type: 'node.delete', payload: { slideId: 'nope', nodeIds: ['x'] } },
    ]);

    await expect(applyCommand(projectPath, file, context)).rejects.toThrow();
    // Atomic: the valid first command must not have landed either.
    expect((await listSlidesCommand(projectPath)) as unknown[]).toHaveLength(1);
  });

  it('rejects an unknown command type', async () => {
    const file = await commandsFile([{ type: 'slide.teleport', payload: {} }]);
    await expect(applyCommand(projectPath, file, context)).rejects.toThrow(/Unknown command/);
  });

  it('rejects malformed JSON with a message that says so', async () => {
    const file = path.join(workDir, 'bad.json');
    await writeFile(file, '{ not json', 'utf8');
    await expect(applyCommand(projectPath, file, context)).rejects.toThrow(/not valid JSON/);
  });

  it('refuses to write while the project is locked by the editor', async () => {
    await writeFile(
      path.join(projectPath, '.nexdeck-lock'),
      JSON.stringify({ pid: 1234, host: 'test', since: Date.now() }),
      'utf8',
    );
    const file = await commandsFile([{ type: 'slide.create', payload: { name: 'Blocked' } }]);

    await expect(applyCommand(projectPath, file, context)).rejects.toThrow(/open in NexDeck Studio/);
    // ...but --force gets through, because the user may know better.
    await applyCommand(projectPath, file, { ...context, force: true });
    expect((await listSlidesCommand(projectPath)) as unknown[]).toHaveLength(2);
  });
});

describe('export', () => {
  it('writes a self-contained file', async () => {
    const outDir = path.join(workDir, 'out');
    const result = await exportCommand(projectPath, outDir, { mode: 'single-file' });

    expect(result.files).toHaveLength(1);
    const html = await readFile(result.files[0] as string, 'utf8');
    expect(html.startsWith('<!doctype html>')).toBe(true);
  });

  it('writes a folder when asked', async () => {
    const outDir = path.join(workDir, 'site');
    const result = await exportCommand(projectPath, outDir, { mode: 'folder', assets: 'link' });
    expect(result.files.some((f) => f.endsWith('index.html'))).toBe(true);
  });
});

describe('commands schema', () => {
  it('publishes a JSON Schema for every registered command', () => {
    const schemas = commandsCommand() as Record<string, unknown>;
    // This is what an agent is handed to know what it may send, so the two
    // must come from the same registry.
    expect(Object.keys(schemas)).toContain('node.create');
    expect(Object.keys(schemas)).toContain('layout.align');
    expect(Object.keys(schemas).length).toBeGreaterThan(20);
  });
});
