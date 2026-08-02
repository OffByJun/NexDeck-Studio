import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProject } from '@nexdeck/document-schema';
import { NodeFs } from '@nexdeck/node-workspace';
import { saveProject } from '@nexdeck/project-io';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { callTool, readResource } from './main';
import { NexDeckMcpServer } from './server';

let workDir: string;
let projectPath: string;

beforeEach(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), 'nexdeck-mcp-'));
  projectPath = path.join(workDir, 'deck.nexdeck');
  const saved = await saveProject(new NodeFs(), projectPath, createProject({ name: 'MCP deck' }), {
    appVersion: 'test',
  });
  if (!saved.ok) throw saved.error;
});

afterEach(async () => {
  await rm(workDir, { recursive: true, force: true });
});

function server(options: { readOnly?: boolean; force?: boolean } = {}): NexDeckMcpServer {
  return new NexDeckMcpServer({ projectRoot: projectPath, ...options });
}

async function firstSlide(s: NexDeckMcpServer): Promise<{ id: string; rootId: string }> {
  const slides = (await s.getSlides()) as { id: string; rootId: string }[];
  return slides[0] as { id: string; rootId: string };
}

describe('resources', () => {
  it('serves the project', async () => {
    const project = (await readResource(server(), 'nexdeck://project')) as { name: string };
    expect(project.name).toBe('MCP deck');
  });

  it('serves slides, theme, errors and command schemas', async () => {
    const s = server();
    expect((await readResource(s, 'nexdeck://slides')) as unknown[]).toHaveLength(1);
    expect((await readResource(s, 'nexdeck://theme')) as { id: string }).toHaveProperty('id');
    expect((await readResource(s, 'nexdeck://errors')) as { valid: boolean }).toMatchObject({
      valid: true,
    });
    expect(Object.keys((await readResource(s, 'nexdeck://commands')) as object).length).toBeGreaterThan(
      20,
    );
  });

  it('serves one slide by id', async () => {
    const s = server();
    const slide = await firstSlide(s);
    const resource = (await readResource(s, `nexdeck://slides/${slide.id}`)) as {
      slide: { id: string };
    };
    expect(resource.slide.id).toBe(slide.id);
  });

  it('rejects an unknown resource with a message rather than silence', async () => {
    await expect(readResource(server(), 'nexdeck://nonsense')).rejects.toThrow(/Unknown resource/);
  });
});

describe('reading tools', () => {
  it('reports resolved geometry and the slide root', async () => {
    const s = server();
    const slide = await firstSlide(s);
    expect(slide.rootId).toBeTruthy();

    const detail = (await callTool(s, 'get_slide', { slide: slide.id })) as {
      slide: { rootId: string };
      nodes: unknown[];
    };
    expect(detail.slide.rootId).toBe(slide.rootId);
    expect(detail.nodes).toEqual([]);
  });

  it('accepts a slide number as well as an id', async () => {
    const s = server();
    const byNumber = (await callTool(s, 'get_slide', { slide: '1' })) as { slide: { id: string } };
    expect(byNumber.slide.id).toBe((await firstSlide(s)).id);
  });
});

describe('writing tools', () => {
  const addHeadline = async (s: NexDeckMcpServer) => {
    const slide = await firstSlide(s);
    return [
      {
        type: 'node.create',
        payload: {
          slideId: slide.id,
          parentId: slide.rootId,
          type: 'text',
          name: 'Headline',
          props: { text: 'From the agent' },
          transform: { x: 100, y: 100, width: 600, height: 120 },
        },
      },
    ];
  };

  it('previews without changing anything', async () => {
    const s = server();
    const result = (await callTool(s, 'preview_commands', {
      commands: await addHeadline(s),
    })) as { applied: boolean; summary: string };

    expect(result.applied).toBe(false);
    expect(result.summary).toContain('added');

    const slides = (await s.getSlides()) as { nodeCount: number }[];
    expect(slides[0]?.nodeCount).toBe(0);
  });

  it('applies a batch and writes it to disk', async () => {
    const s = server();
    const result = (await callTool(s, 'apply_commands', {
      commands: await addHeadline(s),
      label: 'Add a headline',
    })) as { applied: boolean };
    expect(result.applied).toBe(true);

    // Read from the files, not the in-memory session.
    const fresh = server();
    const slides = (await fresh.getSlides()) as { nodeCount: number }[];
    expect(slides[0]?.nodeCount).toBe(1);
  });

  it('rejects the whole batch when one command fails', async () => {
    const s = server();
    const commands = [
      ...(await addHeadline(s)),
      { type: 'node.delete', payload: { slideId: 'nope', nodeIds: ['x'] } },
    ];

    await expect(callTool(s, 'apply_commands', { commands })).rejects.toThrow();
    const slides = (await server().getSlides()) as { nodeCount: number }[];
    expect(slides[0]?.nodeCount).toBe(0);
  });

  it('undoes an applied batch', async () => {
    const s = server();
    await callTool(s, 'apply_commands', { commands: await addHeadline(s) });

    const undone = (await callTool(s, 'undo', {})) as { undone: boolean };
    expect(undone.undone).toBe(true);

    const slides = (await server().getSlides()) as { nodeCount: number }[];
    expect(slides[0]?.nodeCount).toBe(0);
  });

  it('says so plainly when there is nothing to undo', async () => {
    const result = (await callTool(server(), 'undo', {})) as { undone: boolean; reason: string };
    expect(result.undone).toBe(false);
    expect(result.reason).toContain('Nothing to undo');
  });

  it('refuses every write in read-only mode', async () => {
    const s = server({ readOnly: true });
    await expect(
      callTool(s, 'apply_commands', { commands: await addHeadline(s) }),
    ).rejects.toThrow(/read-only/);
    // Reads still work, which is the point of the mode.
    expect((await callTool(s, 'get_project', {})) as { name: string }).toHaveProperty('name');
  });

  it('refuses to write while the editor holds the project', async () => {
    await writeFile(
      path.join(projectPath, '.nexdeck-lock'),
      JSON.stringify({ pid: 999, host: 'test', since: Date.now() }),
      'utf8',
    );
    const s = server();
    await expect(
      callTool(s, 'apply_commands', { commands: await addHeadline(s) }),
    ).rejects.toThrow(/open in NexDeck Studio/);

    const forced = server({ force: true });
    const result = (await callTool(forced, 'apply_commands', {
      commands: await addHeadline(forced),
    })) as { applied: boolean };
    expect(result.applied).toBe(true);
  });

  it('rejects a malformed command list with a usable message', async () => {
    await expect(callTool(server(), 'apply_commands', { commands: 'not an array' })).rejects.toThrow(
      /array of \{ type, payload \}/,
    );
    await expect(callTool(server(), 'apply_commands', { commands: [{}] })).rejects.toThrow(
      /has no "type"/,
    );
  });

  it('refuses an implausibly wide change', async () => {
    const s = server();
    const slide = await firstSlide(s);
    // 60 deletions is past the limit; the guard exists so a misread instruction
    // cannot quietly gut a deck.
    const commands = Array.from({ length: 60 }, (_, i) => ({
      type: 'node.create',
      payload: { slideId: slide.id, parentId: slide.rootId, type: 'shape', nodeId: `n${i}` },
    }));
    await callTool(s, 'apply_commands', { commands });

    const fresh = server();
    const freshSlide = await firstSlide(fresh);
    const deletions = Array.from({ length: 60 }, (_, i) => ({
      type: 'node.delete',
      payload: { slideId: freshSlide.id, nodeIds: [`n${i}`] },
    }));
    await expect(callTool(fresh, 'apply_commands', { commands: deletions })).rejects.toThrow(
      /deletes 60 layers/,
    );
  });

  it('exports HTML', async () => {
    const s = server();
    const outDir = path.join(workDir, 'out');
    const result = (await callTool(s, 'export_html', { outputDir: outDir })) as {
      files: string[];
    };
    expect(result.files).toHaveLength(1);
    const html = await readFile(result.files[0] as string, 'utf8');
    expect(html.startsWith('<!doctype html>')).toBe(true);
  });

  it('rejects an unknown tool', async () => {
    await expect(
      callTool(server(), 'teleport' as never, {}),
    ).rejects.toThrow(/Unknown tool/);
  });
});
