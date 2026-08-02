import { useEditorStore } from '../app/store';

/**
 * Transient messages.
 *
 * Errors carry a plain sentence plus an optional detail line; the stack trace
 * stays in the console. Error toasts do not auto-dismiss, because an error the
 * user did not read is an error they will hit again.
 */
export function Toasts(): React.JSX.Element | null {
  const toasts = useEditorStore((s) => s.toasts);
  const dismiss = useEditorStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="nd-toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`nd-toast nd-toast--${toast.kind}`}>
          <div className="nd-toast__body">
            {toast.message}
            {toast.detail && <div className="nd-toast__detail">{toast.detail}</div>}
          </div>
          <button className="nd-button" onClick={() => dismiss(toast.id)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
