import path from 'node:path';
import {
  applyCommands,
  proposeCommands,
  summarizeNodeById,
  summarizeProject,
  summarizeSlide,
} from '@nexdeck/ai-tools';
import { createDefaultCommandRegistry } from '@nexdeck/command-system';
import { validateDocument } from '@nexdeck/document-schema';
import { exportHtml } from '@nexdeck/exporter-core';
import { NexDeckError } from '@nexdeck/shared';
import {
  assertWritable,
  hasChangedExternally,
  openWorkspace,
  resolveSlideRef,
  type Workspace,
} from '@nexdeck/node-workspace';

/**
 * The NexDeck MCP server's operations.
 *
 * Separated from the transport so the whole surface is testable without a
 * stdio pipe — the protocol wiring in `main.ts` is then thin enough to read in
 * one sitting.
 *
 * Every mutation goes through `ai-tools`, which goes through the command
 * system. There is no path here that touches a document directly, which is why
 * an agent cannot corrupt a project through this server: the worst it can do is
 * propose a batch that fails validation and is rejected whole.
 */

export interface ServerOptions {
  /** The project the server operates on, fixed at launch. */
  readonly projectRoot: string;
  /**
   * Write even when the editor holds the project.
   *
   * Off by default: two writers each saving a full document is how a person
   * loses work they never knew was at risk.
   */
  readonly force?: boolean;
  /** Refuse every mutating tool. Useful for a read-only agent session. */
  readonly readOnly?: boolean;
}

export class NexDeckMcpServer {
  readonly #options: ServerOptions;
  #workspace: Workspace | undefined;

  constructor(options: ServerOptions) {
    this.#options = options;
  }

  /**
   * The current session, reopened only if the files changed underneath.
   *
   * Reopening on *every* call would be simpler and is what this did first —
   * but it silently made undo impossible, because any read between an edit and
   * an undo discarded the history the undo needed. Reopening only on an
   * external change keeps history while still noticing the editor saving over
   * us, which is the case that actually matters.
   */
  async workspace(): Promise<Workspace> {
    if (!this.#workspace) {
      this.#workspace = await openWorkspace(this.#options.projectRoot);
      return this.#workspace;
    }
    if (await hasChangedExternally(this.#workspace)) {
      this.#workspace = await openWorkspace(this.#options.projectRoot);
    }
    return this.#workspace;
  }

  /** Forces a reopen, discarding this session's history. */
  async reload(): Promise<Workspace> {
    this.#workspace = await openWorkspace(this.#options.projectRoot);
    return this.#workspace;
  }

  #assertWritable(): void {
    if (this.#options.readOnly) {
      throw new NexDeckError(
        'COMMAND_FAILED',
        'This MCP server is running read-only. Restart it without --read-only to make changes.',
      );
    }
  }

  /* ---------------- reads ---------------- */

  async getProject(): Promise<unknown> {
    const workspace = await this.workspace();
    return {
      path: workspace.root,
      ...summarizeProject(workspace.session.document),
      loadIssues: workspace.issues,
    };
  }

  async getSlides(): Promise<unknown> {
    const workspace = await this.workspace();
    return summarizeProject(workspace.session.document).slides;
  }

  async getSlide(slideRef: string): Promise<unknown> {
    const workspace = await this.workspace();
    const document = workspace.session.document;
    const slideId = resolveSlideRef(document.project.slideOrder, slideRef);
    const summary = summarizeSlide(document, slideId);
    if (!summary) throw new NexDeckError('SLIDE_NOT_FOUND', `No slide matching "${slideRef}".`);
    return summary;
  }

  async getNode(slideRef: string, nodeId: string): Promise<unknown> {
    const workspace = await this.workspace();
    const document = workspace.session.document;
    const slideId = resolveSlideRef(document.project.slideOrder, slideRef);
    const summary = summarizeNodeById(document, slideId, nodeId);
    if (!summary) throw new NexDeckError('NODE_NOT_FOUND', `No layer "${nodeId}" on that slide.`);
    return summary;
  }

  async getTheme(): Promise<unknown> {
    const workspace = await this.workspace();
    return workspace.session.document.theme;
  }

  async validate(): Promise<unknown> {
    const workspace = await this.workspace();
    const report = validateDocument(workspace.session.document);
    return {
      valid: report.valid,
      issues: report.issues.map((issue) => ({
        severity: issue.severity,
        code: issue.code,
        message: issue.message,
        ...(issue.slideId ? { slideId: issue.slideId } : {}),
        ...(issue.nodeId ? { nodeId: issue.nodeId } : {}),
      })),
    };
  }

  /**
   * The JSON Schema for every command an agent may send.
   *
   * Generated from the same registry that executes them, so a command the
   * schema describes always exists and one it omits always fails.
   */
  commandSchemas(): unknown {
    return createDefaultCommandRegistry().toJsonSchemas();
  }

  /* ---------------- writes ---------------- */

  async previewCommands(commands: readonly { type: string; payload: unknown }[]): Promise<unknown> {
    const workspace = await this.workspace();
    const proposal = proposeCommands(workspace.session, commands);
    if (!proposal.ok) throw proposal.error;

    return {
      applied: false,
      summary: proposal.value.diff.summary,
      formatted: proposal.value.formatted,
      diff: proposal.value.diff,
      warnings: proposal.value.warnings,
    };
  }

  async applyCommands(
    commands: readonly { type: string; payload: unknown }[],
    label?: string,
  ): Promise<unknown> {
    this.#assertWritable();
    const workspace = await this.workspace();
    await assertWritable(workspace.fs, workspace.root, this.#options.force === true);

    const result = applyCommands(workspace.session, commands, {
      ...(label !== undefined ? { label } : {}),
    });
    if (!result.ok) throw result.error;

    await workspace.save();

    return {
      applied: true,
      summary: result.value.diff.summary,
      formatted: result.value.formatted,
      commandCount: result.value.commandCount,
    };
  }

  async undo(): Promise<unknown> {
    this.#assertWritable();
    // Undo needs the session that ran the commands, so this deliberately does
    // *not* reload: reopening would discard the history an undo depends on.
    const workspace = await this.workspace();
    const result = workspace.session.undo();
    if (!result.ok) throw result.error;
    if (!result.value) return { undone: false, reason: 'Nothing to undo in this session.' };

    await workspace.save();
    return { undone: true, label: result.value.label };
  }

  async redo(): Promise<unknown> {
    this.#assertWritable();
    const workspace = await this.workspace();
    const result = workspace.session.redo();
    if (!result.ok) throw result.error;
    if (!result.value) return { redone: false, reason: 'Nothing to redo in this session.' };

    await workspace.save();
    return { redone: true, label: result.value.label };
  }

  async exportHtml(options: {
    outputDir: string;
    mode?: 'single-file' | 'folder';
    minify?: boolean;
  }): Promise<unknown> {
    const workspace = await this.workspace();

    const result = await exportHtml({
      document: workspace.session.document,
      options: {
        mode: options.mode ?? 'single-file',
        ...(options.minify !== undefined ? { minify: options.minify } : {}),
      },
      readAsset: async (record) => {
        try {
          return await workspace.fs.readFile(path.join(workspace.root, record.path));
        } catch {
          return undefined;
        }
      },
    });
    if (!result.ok) throw result.error;

    const target = path.resolve(options.outputDir);
    const written: string[] = [];
    for (const file of result.value.files) {
      const filePath = path.join(target, ...file.path.split('/'));
      await workspace.fs.writeFile(filePath, file.contents);
      written.push(filePath);
    }

    return {
      files: written,
      bytes: result.value.bytes,
      missingAssets: result.value.missingAssets,
    };
  }
}
