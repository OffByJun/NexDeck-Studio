interface ConfirmDialogProps {
  readonly title: string;
  readonly text: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  /** Optional third choice, e.g. "close without saving". */
  readonly neutralLabel?: string;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly onNeutral?: () => void;
}

/**
 * A blocking choice.
 *
 * Used sparingly and only where the alternative is losing work — the editor's
 * rule is that ordinary edits happen inline, not in modals.
 */
export function ConfirmDialog({
  title,
  text,
  confirmLabel,
  cancelLabel,
  neutralLabel,
  onConfirm,
  onCancel,
  onNeutral,
}: ConfirmDialogProps): React.JSX.Element {
  return (
    <div
      className="nd-dialog__backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="nd-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <h2 className="nd-dialog__title">{title}</h2>
        <p className="nd-dialog__text">{text}</p>
        <div className="nd-dialog__actions">
          <button className="nd-button" onClick={onCancel}>
            {cancelLabel}
          </button>
          {neutralLabel && onNeutral && (
            <button className="nd-button nd-button--danger" onClick={onNeutral}>
              {neutralLabel}
            </button>
          )}
          <button className="nd-button nd-button--primary" onClick={onConfirm} autoFocus>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
