import { discardRecovery, restoreFromSnapshot } from '../app/project-actions';
import { useEditorStore } from '../app/store';

/**
 * Offers work that a previous session never saved.
 *
 * Shown when a recovery snapshot is newer than `project.json`. Restoring is
 * non-destructive: the snapshot is loaded into memory and marked dirty, so the
 * files on disk are only touched if the user then saves.
 */
export function RecoveryBanner(): React.JSX.Element | null {
  const offer = useEditorStore((s) => s.recoveryOffer);
  const busy = useEditorStore((s) => s.busy);
  if (!offer) return null;

  const when = new Date(offer.createdAt).toLocaleString();

  return (
    <div className="nd-banner" role="alert">
      <span className="nd-banner__text">
        Unsaved work from {when} was found. It was captured automatically and has not been written
        to the project files.
      </span>
      <button
        className="nd-button nd-button--primary"
        disabled={busy}
        onClick={() => void restoreFromSnapshot(offer.fileName)}
      >
        Restore it
      </button>
      <button className="nd-button" disabled={busy} onClick={() => void discardRecovery()}>
        Discard
      </button>
    </div>
  );
}
