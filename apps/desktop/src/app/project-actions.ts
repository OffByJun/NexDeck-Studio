import type { ChangeSet } from '@nexdeck/command-system';
import type { NexDeckDocument } from '@nexdeck/document-schema';
import { NexDeckError } from '@nexdeck/shared';
import { useEditorStore } from './store';

/**
 * Project lifecycle actions.
 *
 * Every one of these is a thin wrapper over an IPC call plus a store update.
 * They live outside React so the autosave timer, the menu handler and the
 * buttons all call the same function.
 */

function unwrapIpc<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (result.ok) return result.value;
  throw NexDeckError.from(result.error);
}

export async function createProject(name: string): Promise<boolean> {
  const store = useEditorStore.getState();
  store.setBusy(true);
  try {
    const response = unwrapIpc(await window.nexDeck.project.create({ name }));
    store.adoptDocument(response.document, response.handle);
    store.pushToast({ kind: 'success', message: `Created "${response.handle.name}".` });
    return true;
  } catch (error) {
    if (NexDeckError.from(error).code !== 'CANCELLED') {
      store.reportError(error, 'The project could not be created');
    }
    return false;
  } finally {
    store.setBusy(false);
  }
}

export async function openProject(path?: string): Promise<boolean> {
  const store = useEditorStore.getState();
  store.setBusy(true);
  try {
    const response = unwrapIpc(await window.nexDeck.project.open(path ? { path } : {}));
    if (!response) return false; // the user cancelled the dialog

    store.adoptDocument(response.document, response.handle);

    if (response.migrated) {
      store.pushToast({
        kind: 'info',
        message: `This project used an older format and was updated (${response.migrationSteps.length} step(s)). Save to keep the change.`,
      });
    }
    const errors = response.issues.filter((i) => i.severity === 'error');
    if (errors.length > 0) {
      store.pushToast({
        kind: 'warning',
        message: `The project opened with ${errors.length} problem(s).`,
        detail: errors.map((i) => i.message).join('\n'),
      });
    }
    if (response.recoverable) {
      store.setRecoveryOffer(response.recoverable);
    }
    return true;
  } catch (error) {
    store.reportError(error, 'The project could not be opened');
    return false;
  } finally {
    store.setBusy(false);
  }
}

/**
 * Writes the document to disk.
 *
 * Passes the accumulated change set so only touched files are rewritten; a
 * `full` save is used after "save a copy" and after a migration, where every
 * file has to land in the new location or the new format.
 */
export async function saveProject(options: { full?: boolean } = {}): Promise<boolean> {
  const store = useEditorStore.getState();
  const { document, handle, pendingChanges } = store;
  if (!document || !handle) return false;

  store.setSaveState('saving');
  try {
    const changes: ChangeSet | undefined = options.full ? undefined : (pendingChanges ?? undefined);
    const response = unwrapIpc(
      await window.nexDeck.project.save({
        path: handle.path,
        document: document as unknown,
        ...(changes !== undefined ? { changes: changes as unknown } : {}),
      }),
    );
    store.markSaved(response.savedAt);
    return true;
  } catch (error) {
    store.setSaveState('error');
    store.reportError(error, 'The project could not be saved');
    return false;
  }
}

export async function saveProjectAs(): Promise<boolean> {
  const store = useEditorStore.getState();
  const { document } = store;
  if (!document) return false;

  store.setBusy(true);
  try {
    const response = unwrapIpc(
      await window.nexDeck.project.saveAs({
        document: document as unknown,
        suggestedName: `${document.project.name} copy`,
      }),
    );
    if (!response) return false;
    store.adoptDocument(
      { ...document, project: { ...document.project, name: response.handle.name } },
      response.handle,
    );
    store.pushToast({ kind: 'success', message: `Saved a copy to ${response.handle.path}.` });
    return true;
  } catch (error) {
    store.reportError(error, 'The copy could not be saved');
    return false;
  } finally {
    store.setBusy(false);
  }
}

/**
 * Writes a crash-recovery snapshot.
 *
 * Deliberately separate from saving: the user may not want their file written
 * yet, but they always want their work to survive a crash. Failures here are
 * logged rather than shown, because a snapshot failure is not something the
 * user can act on mid-edit and a toast every 30 seconds would be noise.
 */
export async function writeSnapshot(
  reason: 'autosave' | 'manual' | 'crash-guard' = 'autosave',
): Promise<void> {
  const { document, handle } = useEditorStore.getState();
  if (!document || !handle) return;
  try {
    await window.nexDeck.recovery.snapshot({
      path: handle.path,
      document: document as unknown,
      reason,
    });
  } catch (error) {
    console.warn('[nexdeck] A recovery snapshot could not be written.', error);
  }
}

export async function restoreFromSnapshot(fileName: string): Promise<boolean> {
  const store = useEditorStore.getState();
  const handle = store.handle;
  if (!handle) return false;

  store.setBusy(true);
  try {
    const response = unwrapIpc(
      await window.nexDeck.recovery.restore({ path: handle.path, fileName }),
    );
    // Adopted as dirty: the restored state is newer than the files on disk, and
    // pretending otherwise would let the user close without saving it.
    store.adoptDocument(response.document as NexDeckDocument, handle, { dirty: true });
    store.pushToast({
      kind: 'success',
      message: 'Unsaved work was restored. Save to write it to disk.',
    });
    return true;
  } catch (error) {
    store.reportError(error, 'The recovered work could not be restored');
    return false;
  } finally {
    store.setBusy(false);
  }
}

export async function discardRecovery(): Promise<void> {
  const store = useEditorStore.getState();
  const handle = store.handle;
  store.setRecoveryOffer(null);
  if (!handle) return;
  try {
    await window.nexDeck.recovery.discard({ path: handle.path });
  } catch (error) {
    console.warn('[nexdeck] Recovery snapshots could not be discarded.', error);
  }
}
