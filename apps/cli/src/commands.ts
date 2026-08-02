import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  applyCommands,
  formatDiff,
  parseCommandBatch,
  proposeCommands,
  summarizeNodeById,
  summarizeProject,
  summarizeSlide,
} from '@nexdeck/ai-tools';
import { createDefaultCommandRegistry } from '@nexdeck/command-system';
import { createProject, validateDocument } from '@nexdeck/document-schema';
import { exportHtml } from '@nexdeck/exporter-core';
import { saveProject } from '@nexdeck/project-io';
import { NexDeckError, slugify } from '@nexdeck/shared';
import { assertWritable, NodeFs, openWorkspace, resolveSlideRef } from '@nexdeck/node-workspace';

/**
 * The CLI's verbs.
 *
 * Each returns a value; printing is the caller's job, so `--json` is a
 * formatting decision rather than a second code path. That matters because the
 * CLI is one of the surfaces an agent drives, and an agent wants JSON while a
 * person wants prose from the identical operation.
 */

export interface CliContext {
  readonly json: boolean;
  readonly force: boolean;
  readonly dryRun: boolean;
}

export async function createCommand(
  directory: string,
  name: string,
): Promise<{ path: string; name: string }> {
  const fs = new NodeFs();
  const root = path.join(path.resolve(directory), `${slugify(name, 'presentation')}.nexdeck`);

  if (await fs.exists(path.join(root, 'project.json'))) {
    throw new NexDeckError('IO_FAILED', `A project already exists at ${root}.`);
  }

  const document = createProject({ name, appVersion: 'cli' });
  const saved = await saveProject(fs, root, document, { appVersion: 'cli' });
  if (!saved.ok) throw saved.error;

  return { path: root, name };
}

export async function inspectCommand(root: string): Promise<unknown> {
  const workspace = await openWorkspace(root);
  return {
    ...summarizeProject(workspace.session.document),
    loadIssues: workspace.issues,
  };
}

export async function listSlidesCommand(root: string): Promise<unknown> {
  const workspace = await openWorkspace(root);
  return summarizeProject(workspace.session.document).slides;
}

export async function getSlideCommand(root: string, slideRef: string): Promise<unknown> {
  const workspace = await openWorkspace(root);
  const document = workspace.session.document;

  // Accepting an index as well as an id is not sugar: a person reading the
  // slide list thinks "slide 3", and making them copy a UUID to act on it is
  // friction with no purpose.
  const slideId = resolveSlideRef(document.project.slideOrder, slideRef);
  const summary = summarizeSlide(document, slideId);
  if (!summary) throw new NexDeckError('SLIDE_NOT_FOUND', `No slide matching "${slideRef}".`);
  return summary;
}

export async function getNodeCommand(
  root: string,
  slideRef: string,
  nodeId: string,
): Promise<unknown> {
  const workspace = await openWorkspace(root);
  const document = workspace.session.document;
  const slideId = resolveSlideRef(document.project.slideOrder, slideRef);

  const summary = summarizeNodeById(document, slideId, nodeId);
  if (!summary) throw new NexDeckError('NODE_NOT_FOUND', `No layer "${nodeId}" on that slide.`);
  return summary;
}

export async function validateCommand(root: string): Promise<{
  valid: boolean;
  issues: readonly { severity: string; code: string; message: string }[];
}> {
  const workspace = await openWorkspace(root);
  const report = validateDocument(workspace.session.document);
  return {
    valid: report.valid,
    issues: report.issues.map((issue) => ({
      severity: issue.severity,
      code: issue.code,
      message: issue.message,
    })),
  };
}

export async function applyCommand(
  root: string,
  commandsFile: string | undefined,
  context: CliContext,
): Promise<unknown> {
  const workspace = await openWorkspace(root);

  const raw = commandsFile
    ? await readFile(path.resolve(commandsFile), 'utf8')
    : await readStdin();
  let json: unknown;
  try {
    json = JSON.parse(raw) as unknown;
  } catch (cause) {
    throw new NexDeckError('COMMAND_INVALID_PAYLOAD', 'The command batch is not valid JSON.', {
      cause,
    });
  }

  const parsed = parseCommandBatch(json);
  if (!parsed.ok) throw parsed.error;

  if (context.dryRun) {
    const proposal = proposeCommands(workspace.session, parsed.value);
    if (!proposal.ok) throw proposal.error;
    return {
      applied: false,
      summary: proposal.value.diff.summary,
      diff: proposal.value.diff,
      formatted: proposal.value.formatted,
      warnings: proposal.value.warnings,
    };
  }

  await assertWritable(workspace.fs, workspace.root, context.force);

  const result = applyCommands(workspace.session, parsed.value, { label: 'CLI batch' });
  if (!result.ok) throw result.error;

  await workspace.save();

  return {
    applied: true,
    summary: result.value.diff.summary,
    diff: result.value.diff,
    formatted: result.value.formatted,
    commandCount: result.value.commandCount,
  };
}

export async function exportCommand(
  root: string,
  outputDir: string,
  options: { mode?: 'single-file' | 'folder'; assets?: 'embed' | 'link' | 'auto'; minify?: boolean; baseUrl?: string },
): Promise<{ files: string[]; bytes: number; missingAssets: readonly string[] }> {
  const workspace = await openWorkspace(root);
  const fs = workspace.fs;

  const result = await exportHtml({
    document: workspace.session.document,
    options: {
      mode: options.mode ?? 'single-file',
      ...(options.assets !== undefined ? { assets: options.assets } : {}),
      ...(options.minify !== undefined ? { minify: options.minify } : {}),
      ...(options.baseUrl !== undefined ? { baseUrl: options.baseUrl } : {}),
    },
    readAsset: async (record) => {
      try {
        return await fs.readFile(path.join(workspace.root, record.path));
      } catch {
        return undefined;
      }
    },
  });
  if (!result.ok) throw result.error;

  const target = path.resolve(outputDir);
  const written: string[] = [];
  for (const file of result.value.files) {
    const filePath = path.join(target, ...file.path.split('/'));
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, file.contents);
    written.push(filePath);
  }

  return { files: written, bytes: result.value.bytes, missingAssets: result.value.missingAssets };
}

export function commandsCommand(): unknown {
  // The registry is the source of truth for what an agent may send, so it is
  // also the source of truth for the schema an agent is handed.
  return createDefaultCommandRegistry().toJsonSchemas();
}

/* ------------------------------------------------------------------ *
 * Helpers
 * ------------------------------------------------------------------ */

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  if (chunks.length === 0) {
    throw new NexDeckError(
      'COMMAND_INVALID_PAYLOAD',
      'No commands were supplied. Pass a file, or pipe JSON on stdin.',
    );
  }
  return Buffer.concat(chunks).toString('utf8');
}

export { formatDiff, resolveSlideRef };
